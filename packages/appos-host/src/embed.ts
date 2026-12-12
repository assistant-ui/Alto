// Runs a signed appOS app in an iframe on the host's page, with the host as
// its shell. The same sandbox appOS uses: the app runs on an origin made for
// this page, labelIn(its id, this page's origin) (`{key}`), or
// labelInSalted(id, origin, salt) with `salt` (the salt never leaves this page), whose boot page checks every
// signature and the identity before it serves a byte. That origin is this
// page's copy of the app: no other page, same-site ones included, opens it. The host then answers the app's
// capability calls (appos:ai, appos:permission) with its own services and
// default permissions.
//
// A signed bundle at an https URL loads as appOS loads the apps their host
// serves (workers/dashboard/src/lib/read-hosted.ts): this page reads its head and small files
// from one stream, seeking by Range when needed. The sandbox reads the rest
// from the same URL, file by file, each checked against its signed file list.
// A bundle given as bytes, an unsigned one, one
// signed before file lists, or one whose host doesn't let the sandbox read
// it (CORS) goes whole, as before. A host without Range answers the whole
// file to each read: it works, slowly, and nothing is stored whole.
//
// A host page that is itself framed (an appOS app's page, or a site inside
// another) runs the app the same way (workers/sandbox/src/frame-policy.ts and
// frame-policy.md), and answers none of its asks: appos:ai and appos:permission go up to this page's
// own parent as this page's, so appOS asks the person and meters the spend.
//
// Wire (workers/sandbox/src/boot.ts has the boot side, workers/dashboard/src/lib/sandbox.ts appOS's):
//   boot -> host  appos:ready
//   host -> boot  appos:remote { url, start, ack }   an app from a URL (`src: { remote }`)
//   host -> boot  appos:load-range { url, hash, seed, ack, trust }   a signed bundle at a URL, read by range
//                 on appos:error with no code (the sandbox couldn't read the URL): appos:open, then the whole bundle, as below
//   host -> boot  appos:open { hash, ack, trust, recheck? }   the origin may hold it already
//   boot -> host  appos:need-bundle
//   host -> boot  appos:load { bundle, hash, ack, trust }   (unsigned: appos:load-url { bundle, url, hash, ack })
//   boot -> host  appos:loaded { identity, trust }   `trust` (a signed app's): what the copy is checked against next,
//                 kept in this page (TrustStore), never on the app's origin, and sent with every open. `recheck` once
//                 this page found the app's DID no longer lists its keys (checkKeys): the boot page reads it and refuses
//   boot -> host  appos:error { code: "keys-changed" }   `onKeysChanged` may answer yes: the same load again with
//                 `takeover`, which erases this page's copy first
//   host -> boot  appos:loaded:reply         `ack`: the boot page waits for it, then navigates to the app
//   app  -> host  appos:ai [port], appos:permission { id, cap, request? }, appos:log …
//   app  -> host  appos:error-report { report }   filed to `forwardErrors`, when set (workers/dashboard/src/lib/error-reports.ts)
//   host -> frame appos:pinch-in { x, y, deltaY, deltaMode }  a trackpad pinch
//                 Chrome gave this page instead of the app (workers/dashboard/src/lib/frame-pinch.ts)
import { asTrust, bundleUrlId, canOpenCached, PUBLISHER_REQUIRED, labelForId, labelForUrl, parseDid, type Trust } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
import { normalizeAppUrl } from "../../../workers/dashboard/src/lib/remote.ts";
import { browserTrustStore, checkSalt, copyOf, eraseCopy, keepTrust, ownSandbox, preconnectSandbox, readTrust, stageBundle, EmbedError, type StageOptions, type TrustStore } from "./copies.ts";
import { isSigned, isWebBundle, parseSignedBundle, verifySignatures } from "../../../workers/dashboard/src/lib/swbn/integrity.ts";
import { verifyHead, type KeptPart } from "../../../workers/dashboard/src/lib/swbn/range.ts";
import { checkUpdateUrl } from "../../../workers/dashboard/src/lib/swbn/updates.ts";
import { BUNDLES_ORIGIN } from "../../../workers/dashboard/src/lib/bundle-url.ts";
import { readBundleAt, type BundleAt, type CachedBundleMeta } from "../../../workers/dashboard/src/lib/read-hosted.ts";
import { readBundleMeta } from "../../../workers/dashboard/src/lib/bundle-meta.ts";
import { frameAllow, readManifest, type FramePermission } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";
import { type ColorSchemePreference } from "../../../workers/dashboard/src/lib/color-scheme.ts";
import { checkHostedHead, watchKeys, createSandboxFrame, confirmTrust, directOpenUrl } from "../../../workers/dashboard/src/lib/sandbox-frame.ts";
import { aiBudget, browserSpendStore, serveAiPort, type AiService, type SpendStore } from "./ai.ts";
import { DEFAULT_LIMIT, parseLimit, type SpendLimit } from "../../../workers/dashboard/src/lib/ai-spend.ts";
import { errorFiler, type ErrorDest, type ErrorReport } from "../../../workers/dashboard/src/lib/error-reports.ts";
import { withKeepalive } from "../../../workers/dashboard/src/lib/keepalive.ts";

export { DEFAULT_SANDBOX, EmbedError, keepSalt, ownSandbox, sandboxOrigin, SANDBOX_FLAGS, type KeepSaltOptions, type StageOptions, type TrustStore } from "./copies.ts";

/**
 * What a host can let an app do: "ai", served by `services.ai`, and "clipboard", reading the clipboard, for an app
 * that declares clipboard-read (appos.permissions) and asks for it (appos.permissions.request("clipboard")); the
 * frame may read once the app restarts (appos.restart()). The browser asks the visitor too, keyed on this page's origin.
 */
export type Capability = "ai" | "clipboard";
export type PermissionState = "granted" | "denied" | "prompt";
/** Default answers. Missing means "prompt". */
export type Permissions = Partial<Record<Capability, PermissionState>>;

/** What the host provides. A capability with no service is unavailable to the app. */
export interface Services {
  ai?: AiService;
}

/** The app as the host knows it once the bundle's signatures check out. */
export interface EmbeddedApp {
  /** The app's identity: the signed bundle's DID, or an unsigned bundle's URL. */
  id: string;
  /** Signed (.swbn): its keys decide what runs. Unsigned (.wbn): its URL does. */
  signed: boolean;
  name: string;
  /** data: URL, if the bundle has an icon. */
  icon?: string;
  /** The sandbox origin it runs on: this page's copy of the app. */
  origin: string;
}

/** An app served from a URL rather than a bundle (as appOS adds one by its address): the sandbox serves its server's paths. */
export interface RemoteSrc {
  /** The app's URL: https, no query; its path is the app's base. */
  remote: string | URL;
  /** The path to open first. Default: the URL's own. */
  start?: string;
}

export interface PermissionRequest {
  capability: Capability;
  app: EmbeddedApp;
}

export interface EmbedOptions {
  /**
   * The bundle: a signed .swbn (a URL or its bytes), or an unsigned .wbn at
   * a URL on this page's own origin, https or http on localhost, *.localhost or 127.0.0.1.
   */
  src: string | URL | ArrayBuffer | Uint8Array | RemoteSrc;
  /**
   * The signed bundle's DID, if you know it: only a bundle signed as this DID runs (one that isn't fails with
   * "wrong-app"), and a cold visit starts the sandbox boot page at once, beside the bundle read.
   */
  did?: string;
  /**
   * A secret of this page (keepSalt makes and keeps one): the app then runs on labelInSalted(its id, this page's
   * origin, salt), an origin that names neither the app nor this page to anyone without the salt, the app included,
   * as appOS's own salt does. Still this page's alone: the sandbox checks the page's origin too. Changing it gives the
   * page new, empty copies. Not for an app from a URL. Off by default.
   */
  salt?: string;
  services?: Services;
  permissions?: Permissions;
  /**
   * The app's daily AI spend limit in US dollars, per UTC day, as in appOS:
   * $5 (DEFAULT_LIMIT) when missing, null for none, at most $10,000. Metered in this page per
   * visitor (localStorage, per app), from each call's token usage and the
   * model's list price. It stops a runaway app; it doesn't protect your
   * gateway from callers that skip the page.
   */
  spendLimit?: SpendLimit;
  /** Where spend is kept. Default: localStorage. */
  spendStore?: SpendStore;
  /**
   * Where this page keeps what the sandbox checks its copy of a signed app against (TrustStore): the keys it pinned,
   * and when the app's DID was last read. Sent with every open and kept from each answer.
   * Default: localStorage.
   */
  trustStore?: TrustStore;
  /**
   * Light or dark for the app. "system" (the default) follows this page's
   * prefers-color-scheme. Pass your site's own theme to have the app follow
   * your toggle. Sets the iframe's CSS color-scheme, which the app's page
   * sees as its own prefers-color-scheme, from its first paint.
   */
  colorScheme?: ColorSchemePreference;
  /**
   * The sandbox origin template, with `{key}` for the app's label. Default
   * DEFAULT_SANDBOX, or, in an app's own page, the sandbox that page runs in
   * (ownSandbox). Any https page (or http on localhost or 127.0.0.1) may frame
   * it (workers/sandbox/src/frame-policy.ts).
   */
  sandbox?: string;
  /** Answers a "prompt" permission. Without it, "prompt" is a no. */
  onPermissionRequest?: (request: PermissionRequest) => boolean | Promise<boolean>;
  /**
   * The app's DID now lists keys that never signed this page's copy: it was handed to someone else, or its keys were
   * lost. Answering yes runs the new one and erases this page's copy of the old one first; no (or no answer) leaves the
   * copy as it is and fails with "keys-changed".
   */
  onKeysChanged?: (app: EmbeddedApp) => boolean | Promise<boolean>;
  /** The bundle verified; the frame is booting it. */
  onVerified?: (app: EmbeddedApp) => void;
  /** The app's own document has loaded. */
  onLoad?: (app: EmbeddedApp) => void;
  onError?: (error: EmbedError) => void;
  /** The app's console output and errors. */
  onLog?: (entry: { level: string; text: string; time: number }) => void;
  /**
   * A URL the app's error reports go to, as appOS's shell files them: this page POSTs
   * `{ app, reports: [{ code, message, route?, count }] }` (`app` the app's id), batched, each code and message once
   * and its repeats as a count, at most 20 reports and 32 KB a request. What is still held goes when the page hides or
   * closes, or the embed is destroyed, as keepalive requests that outlive the page while the page's 64 KiB of them,
   * shared with the page's own sendBeacon and keepalive fetches, has room; otherwise, or when one fails, as plain
   * requests, which a closing page may lose. A batch whose answer was lost after it arrived may arrive twice.
   * Missing: nothing is sent.
   * `readErrorReports` (@assistant-ui/appos-host/server) checks a body.
   */
  forwardErrors?: string | URL;
}

/** What embedApp's handle can change without reloading the app. */
export type LiveOptions = Omit<EmbedOptions, "src" | "did" | "sandbox" | "spendStore" | "trustStore" | "salt">;

export interface Embed {
  /** Swaps services, permissions or callbacks; the app keeps running. */
  update(options: LiveOptions): void;
  /** Stops listening, aborts open calls and blanks the frame. */
  destroy(): void;
  /**
   * Erases this page's copy of the app: what it stored and the sandbox's copy of its bundle. The frame goes blank
   * first; embed it again to start over. Rejects before the app's bundle has checked out (no copy to name yet).
   */
  erase(): Promise<void>;
}

export interface LoadedBundle {
  bytes: ArrayBuffer;
  /** SHA-256 of the bytes, hex: what the sandbox stores it under. */
  hash: string;
  /** The DID (signed) or the URL (unsigned). */
  id: string;
  signed: boolean;
  /** The origin label: hash of the DID or URL. */
  key: string;
  name: string;
  icon?: string;
  /** The manifest's appos.permissions: what the frame is delegated. */
  permissions?: FramePermission[];
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Fetches a bundle and checks it as far as the host can. Signed: a valid
 * integrity block, every signature valid, a DID the sandbox runs; the
 * sandbox checks it again, fully (keys for did:web/did:plc, the label,
 * downgrades), before it runs. Unsigned: a .wbn from this page's own
 * origin, whose URL becomes its identity; the sandbox checks that too.
 */
export async function loadBundle(src: string | URL | ArrayBuffer | Uint8Array, signal?: AbortSignal): Promise<LoadedBundle> {
  let bytes: ArrayBuffer;
  let url: string | undefined;
  if (typeof src === "string" || src instanceof URL) {
    url = new URL(src, location.href).href;
    const res = await fetch(url, { signal, credentials: "omit" });
    if (!res.ok) throw new EmbedError("fetch-failed", `Could not load ${url}: ${res.status} ${res.statusText}`);
    bytes = await res.arrayBuffer();
  } else {
    bytes = src instanceof Uint8Array ? (new Uint8Array(src).buffer as ArrayBuffer) : src.slice(0);
  }
  const view = new Uint8Array(bytes);
  const hash = await sha256Hex(bytes);
  if (!isSigned(view)) {
    if (!isWebBundle(view)) throw new EmbedError("not-a-bundle", "Not an app bundle (.wbn or .swbn).");
    const id = url ? bundleUrlId(url) : undefined;
    if (!url || !id) throw new EmbedError("unsigned", "An unsigned bundle (.wbn) needs an https URL (or http on localhost, *.localhost or 127.0.0.1).");
    if (new URL(id).origin !== location.origin) {
      throw new EmbedError("unsigned", `An unsigned bundle must come from this site (${location.origin}). Sign it (appos sign) to embed it from ${new URL(id).origin}.`);
    }
    return { bytes, hash, id, signed: false, key: await labelForUrl(id), ...nameOf(view) };
  }
  let signed;
  try {
    signed = parseSignedBundle(view);
    await verifySignatures(signed);
  } catch (e) {
    throw new EmbedError("bad-signature", `The bundle's signature does not check out: ${(e as Error).message}`);
  }
  if (!parseDid(signed.webBundleId)) {
    throw new EmbedError("bad-identity", `"${signed.webBundleId}" is not a DID appOS runs (did:key, did:web, did:plc).`);
  }
  return { bytes, hash, id: signed.webBundleId, signed: true, key: await labelForId(signed.webBundleId), ...nameOf(signed.bundle) };
}

const isRemote = (src: EmbedOptions["src"]): src is RemoteSrc => typeof src === "object" && src !== null && "remote" in src;

/** An app from a URL (`src: { remote }`): what appos:remote sends. */
interface RemoteApp {
  remote: true;
  /** Its normalized URL: its id, and what its origin's label hashes (workers/dashboard/src/lib/remote.ts). */
  id: string;
  start: string;
  signed: false;
  name: string;
  icon?: undefined;
  permissions?: undefined;
}

function remoteApp(src: RemoteSrc): RemoteApp {
  const base = normalizeAppUrl(new URL(src.remote, location.href).href);
  if (typeof base !== "string") throw new EmbedError("bad-url", base.error);
  const start = src.start ?? new URL(base).pathname;
  if (!start.startsWith("/")) throw new EmbedError("bad-url", "`start` is a path on the app's server, starting with /.");
  return { remote: true, id: base, start, signed: false, name: new URL(base).host };
}

/**
 * Checks an update for this page's copy of the app at `src` (a signed .swbn, its URL or bytes) while the app runs, as
 * appOS checks its updates: every install check (signatures, the DID's keys now, the origin), and a higher build than
 * the copy holds. With `apply`, the copy stores it, and the app runs it from its next open. Rejects with the
 * sandbox's reason otherwise.
 */
export async function stageApp(src: string | URL | ArrayBuffer | Uint8Array, options: StageOptions = {}): Promise<{ version: string; build?: number; applied: boolean }> {
  const bundle = await loadBundle(src);
  if (!bundle.signed) throw new EmbedError("unsigned", "Only a signed bundle (.swbn) is an update.");
  return stageBundle(bundle.id, bundle.bytes, options);
}

/** A signed bundle at a URL, read by range (readBundleAt): what the sandbox is sent instead of its bytes. */
interface RangedBundle extends Omit<LoadedBundle, "bytes" | "hash"> {
  url: string;
  /** SHA-512 of its .wbn, hex: the build the sandbox is pinned to. */
  build: string;
  /** What this page read past the head, for the sandbox to start from. */
  seed: KeptPart[];
}

const EMBED_CACHE_PREFIX = "appos:embed:v1:";

interface EmbedCacheEntry extends CachedBundleMeta {
  /** Primary document path once the sandbox has stored this build: lets repeat visits open directly and offline. */
  primaryPath?: string;
}

function readEmbedCache(url: string): EmbedCacheEntry | undefined {
  try {
    const raw = localStorage.getItem(EMBED_CACHE_PREFIX + url);
    if (!raw) return undefined;
    const c = JSON.parse(raw) as Partial<EmbedCacheEntry>;
    if (typeof c.did !== "string" || typeof c.hash !== "string" || !/^[0-9a-f]{128}$/.test(c.hash) || !parseDid(c.did)) return undefined;
    return {
      did: c.did,
      hash: c.hash,
      manifest: c.manifest && typeof c.manifest === "object" ? c.manifest : {},
      name: typeof c.name === "string" ? c.name : undefined,
      icon: typeof c.icon === "string" ? c.icon : undefined,
      primaryPath: typeof c.primaryPath === "string" && c.primaryPath.startsWith("/") ? c.primaryPath : undefined,
    };
  } catch {
    return undefined;
  }
}

function writeEmbedCache(url: string, read: BundleAt, primaryPath?: string) {
  try {
    const icon = read.icon && read.icon.length <= 32 * 1024 ? read.icon : undefined;
    localStorage.setItem(
      EMBED_CACHE_PREFIX + url,
      JSON.stringify({
        did: read.did,
        hash: read.hash,
        manifest: read.manifest,
        name: read.name,
        icon,
        ...(primaryPath && primaryPath.startsWith("/") ? { primaryPath } : {}),
      } satisfies EmbedCacheEntry),
    );
  } catch {
    // Storage blocked or full.
  }
}

function setEmbedPrimaryPath(url: string, primaryPath: string | undefined) {
  const existing = readEmbedCache(url);
  if (!existing) return;
  try {
    localStorage.setItem(
      EMBED_CACHE_PREFIX + url,
      JSON.stringify({
        did: existing.did,
        hash: existing.hash,
        manifest: existing.manifest,
        name: existing.name,
        icon: existing.icon,
        ...(primaryPath && primaryPath.startsWith("/") ? { primaryPath } : {}),
      } satisfies EmbedCacheEntry),
    );
  } catch {
    // Storage blocked or full.
  }
}

function samePermissions(a?: FramePermission[], b?: FramePermission[]): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/**
 * The bundle at `src`, read by range when it can be (a signed bundle at a public https URL, with a file list), else
 * whole (loadBundle), which also says what is wrong with a bad one. A host without Range support answers each range
 * with the whole file: it is still never stored whole, and the sandbox reads it once per service worker run.
 */
async function openBundle(
  src: EmbedOptions["src"],
  signal: AbortSignal,
  onHead?: (did: string) => void,
  cached?: EmbedCacheEntry,
): Promise<LoadedBundle | RangedBundle | RemoteApp> {
  if (isRemote(src)) return remoteApp(src);
  if (typeof src === "string" || src instanceof URL) {
    // The sandbox reads only https URLs on public hosts (workers/sandbox/src/range.ts): others go whole.
    const url = checkUpdateUrl(new URL(src, location.href).href);
    if (typeof url !== "string") {
      // Warm the frame once the head checks out, while the same GET is still streaming the files.
      const read = await readBundleAt(url.href, {
        fetcher: (input, init) => fetch(input, { ...init, signal }),
        cached,
        onHead(head) {
          if (!cached && onHead) void verifyHead(head).then(() => onHead(head.signed.webBundleId)).catch(() => {});
        },
      }).catch(() => undefined);
      if (read) {
        const bundle = await ranged(read);
        writeEmbedCache(url.href, read, cached?.did === read.did && cached.hash === read.hash ? cached.primaryPath : undefined);
        return bundle;
      }
      if (cached && !signal.aborted) {
        // Offline or unreachable host: let the sandbox open its already-verified copy pinned to cached.hash.
        return {
          url: url.href,
          build: cached.hash,
          seed: [],
          id: cached.did,
          signed: true,
          key: await labelForId(cached.did),
          name: cached.name ?? "This app",
          icon: cached.icon,
          permissions: cached.manifest.permissions,
        };
      }
    }
  }
  return loadBundle(src, signal);
}

async function ranged(read: BundleAt): Promise<RangedBundle> {
  try {
    await verifyHead(read.head);
  } catch (e) {
    throw new EmbedError("bad-signature", `The bundle's signature does not check out: ${(e as Error).message}`);
  }
  if (!parseDid(read.did)) throw new EmbedError("bad-identity", `"${read.did}" is not a DID appOS runs (did:key, did:web, did:plc).`);
  // For third-party hosts, leave the head out of the seed so the sandbox reads it itself and proves CORS before
  // committing to range reads. Our own public bundle CDN always allows cross-origin reads, so skip that extra RTT.
  const keepHead = new URL(read.url).origin === BUNDLES_ORIGIN;
  const headEnd = read.head.block.length;
  return {
    url: read.url,
    build: read.hash,
    seed: keepHead
      ? read.parts
      : read.parts.flatMap((p) =>
          p.start >= headEnd ? [p] : p.start + p.bytes.length > headEnd ? [{ start: headEnd, bytes: p.bytes.subarray(headEnd - p.start) }] : [],
        ),
    id: read.did,
    signed: true,
    key: await labelForId(read.did),
    name: read.name ?? "This app",
    icon: read.icon,
    permissions: read.manifest.permissions,
  };
}

function nameOf(wbn: Uint8Array): { name: string; icon?: string; permissions?: FramePermission[] } {
  try {
    const meta = readBundleMeta(wbn);
    return { name: meta.name ?? "This app", icon: meta.icon, permissions: readManifest(wbn).permissions };
  } catch {
    // The sandbox refuses a bundle it can't read; the name is cosmetic.
    return { name: "This app" };
  }
}

/** How long the boot page has to say it is ready. */
const READY_TIMEOUT_MS = 15_000;

/**
 * Runs the app at `src` in `iframe`. Returns at once; progress and errors
 * come through the callbacks.
 */
export function embedApp(iframe: HTMLIFrameElement, options: EmbedOptions): Embed {
  let live: LiveOptions = options;
  const abort = new AbortController();
  const cleanups: (() => void)[] = [];
  /** Answers given to prompts in this embed; a reload asks again. */
  const answered = new Map<Capability, boolean>();
  const asking = new Map<Capability, Promise<boolean>>();
  let destroyed = false;
  /** The frame's allow as the site set it: this app's features go on top, and come off on destroy(), so an app shown next in it starts from the site's. */
  const ownAllow = iframe.allow;
  /** This page's copy of the app, once its bundle checked out: what erase() erases. */
  let copy: { id: string; salt?: string } | undefined;
  // Nested: this page is an app's own, in a sandbox, so the page above is its shell (appOS, or a site that embeds it).
  // Any other page framed by a site keeps its calls: the site above it is nobody it trusts.
  const nested = window.parent !== window && ownSandbox() !== undefined;
  let cachedUrl: string | undefined;
  let checkedSalt: string | undefined;

  // The app's error reports, held and sent as appOS's shell sends its own (workers/dashboard/src/lib/error-filing.ts); `host` is the
  // URL each was filed for. The site's own sendBeacon and keepalive fetches share the page's keepalive budget, which
  // withKeepalive can't count, so a keepalive request that fails goes once more as a plain one. That may send a batch
  // twice: a request that reached the site's server but whose answer was lost fails too.
  const sendReports = (dest: ErrorDest, reports: ErrorReport[]) => {
    const body = JSON.stringify({ app: dest.app, reports });
    const post = (keepalive: boolean) =>
      fetch(dest.host, { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", keepalive });
    return withKeepalive(body, (keepalive) => (keepalive ? post(true).catch(() => post(false)) : post(false)));
  };
  const reports = errorFiler(sendReports);
  const onHidden = () => {
    if (document.visibilityState === "hidden") reports.flushNow();
  };
  window.addEventListener("pagehide", reports.flushNow);
  document.addEventListener("visibilitychange", onHidden);

  let silent: ReturnType<typeof setTimeout> | undefined;
  const fail = (error: unknown) => {
    clearTimeout(silent);
    if (destroyed) return;
    const e = error instanceof EmbedError ? error : new EmbedError("error", error instanceof Error ? error.message : String(error));
    live.onError?.(e);
  };

  const state = (cap: Capability): PermissionState => {
    const answer = answered.get(cap);
    if (answer !== undefined) return answer ? "granted" : "denied";
    return live.permissions?.[cap] ?? "prompt";
  };

  const allowed = (app: EmbeddedApp, cap: Capability): Promise<boolean> => {
    const now = state(cap);
    if (now !== "prompt") return Promise.resolve(now === "granted");
    let p = asking.get(cap);
    if (!p) {
      const ask = live.onPermissionRequest;
      p = Promise.resolve(ask ? ask({ capability: cap, app }) : false)
        .then((yes) => {
          answered.set(cap, yes === true);
          return yes === true;
        })
        .finally(() => asking.delete(cap));
      asking.set(cap, p);
    }
    return p;
  };

  /**
   * Nested: the app's ask for AI, sent up as this page's own. appOS (or the site on top) answers it, asking the person
   * there if it must; this page's permissions and onPermissionRequest never do.
   */
  const askUp = (request: boolean) =>
    new Promise<string>((resolve) => {
      const upId = `appos-host-${crypto.randomUUID()}`;
      const done = (state: string) => {
        window.removeEventListener("message", onReply);
        abort.signal.removeEventListener("abort", stop);
        resolve(state);
      };
      const onReply = (e: MessageEvent) => {
        const d = e.data as { type?: unknown; id?: unknown; state?: unknown } | null;
        if (e.source !== window.parent || d?.type !== "appos:permission:reply" || d.id !== upId) return;
        done(d.state === "granted" || d.state === "prompt" ? d.state : "denied");
      };
      const stop = () => done("denied");
      window.addEventListener("message", onReply);
      abort.signal.addEventListener("abort", stop);
      window.parent.postMessage({ type: "appos:permission", id: upId, cap: "ai", request }, "*");
    });

  // What the app declared (appos.permissions) goes in before the frame loads: allow is read at navigation. Reading the
  // clipboard is the "clipboard" capability: in once granted, never asked here.
  const allowFor = (permissions?: FramePermission[]) => {
    const extra = frameAllow(permissions, (cap) => cap === "clipboard" && !nested && state("clipboard") === "granted");
    return [...new Set([...ownAllow.split(";").map((f) => f.trim()).filter(Boolean), ...extra])].join("; ");
  };

  // Current app & boot state shared across direct-open, appos:empty fallback, and boot.html opens.
  let bundle: LoadedBundle | RangedBundle | RemoteApp | undefined;
  let app: EmbeddedApp | undefined;
  let budget: ReturnType<typeof aiBudget> | undefined;
  let bootUrl = "";
  let bootPermissions: FramePermission[] | undefined;
  let directTarget: { bundleHash: string; primaryPath: string } | undefined;
  type EarlyBootState = { origin: string; did: string; permissions?: FramePermission[]; ready: boolean };
  let earlyState: EarlyBootState | undefined;
  let verifiedKey: string | undefined;
  // What the sandbox checks this page's copy of a signed app against, kept here (TrustStore), never on the app's
  // origin: read as the copy is named, sent with every open, and the boot page's answer kept. None: a first install.
  const trustStore = options.trustStore ?? browserTrustStore();
  let trust: Trust = {};
  let trustOrigin = "";
  let trustRead: Promise<unknown> = Promise.resolve();
  const trusted = () => (bundle?.signed ? { trust } : {});
  // Set when the app's DID dropped its keys (checkKeys): the next boot has the sandbox read it again, and refuse it.
  let recheckKeys = false;
  const rechecked = () => (recheckKeys ? { recheck: true } : {});
  // Where the app's page is (appos:location) and, restarting, where it lands again; the boot page checks the path.
  let at: unknown;
  let restartAt: unknown;
  const landing = () => (typeof restartAt === "string" ? { path: restartAt } : {});
  // Set once onKeysChanged said yes: every load from then on replaces the copy's keys, as the visitor chose.
  let takeover = false;
  let bootingSource = false;

  const armSilent = (origin: string) => {
    clearTimeout(silent);
    // A sandbox that refuses to be framed (frame-ancestors) or is down never says so.
    silent = setTimeout(
      () => fail(new EmbedError("no-sandbox", `The sandbox at ${origin} did not answer. Check that it is reachable and lets ${location.origin} frame it.`)),
      READY_TIMEOUT_MS,
    );
  };

  const setApp = (next: EmbeddedApp, permissions?: FramePermission[]) => {
    app = next;
    bootPermissions = permissions;
    // Not a limit (missing, NaN, over MAX_LIMIT): the default, never none.
    const limit = () => parseLimit(live.spendLimit) ?? DEFAULT_LIMIT;
    budget = aiBudget(next.id, limit, options.spendStore ?? browserSpendStore());
    if (next.signed) void trustFor(next.origin);
    const key = `${next.id}@${next.origin}`;
    if (verifiedKey !== key) {
      verifiedKey = key;
      live.onVerified?.(next);
    }
  };

  /** Even direct opens wait for this page's local record, including asynchronous trust stores. */
  const trustFor = (origin: string): Promise<unknown> => {
    if (trustOrigin === origin) return trustRead;
    trustOrigin = origin;
    stopChecking?.();
    trustRead = readTrust(trustStore, origin).then((kept) => {
      if (trustOrigin === origin) trust = kept;
    });
    return trustRead;
  };
  let stopChecking: (() => void) | undefined;
  const observe = () => {
    stopChecking?.();
    stopChecking = watchKeys(trust, (next, revoked) => {
      void keepTrust(trustStore, trustOrigin, (trust = next));
      if (!revoked) return;
      recheckKeys = true;
      frame.clear("about:blank");
      for (const close of cleanups.splice(0)) close();
      if (cachedUrl) setEmbedPrimaryPath(cachedUrl, undefined);
      if (bundle) frame.openBoot(bootUrl, { allow: allowFor(bundle.permissions) });
      else void bootFromSource().catch((e) => !abort.signal.aborted && fail(e));
    });
  };
  /** Waits for the record of the copy the frame talks to, for a signed app. */
  const trustReady = () => (bundle?.signed && frame.origin ? trustFor(frame.origin) : Promise.resolve());
  const sendBundle = () => void trustReady().then(sendBundleNow);
  const sendBundleNow = () => {
    if (!bundle || !("bytes" in bundle)) return;
    const bytes = bundle.bytes.slice(0);
    if (bundle.signed) frame.post({ type: "appos:load", bundle: bytes, hash: bundle.hash, ack: true, trust, ...(takeover && { takeover }), ...landing() }, [bytes]);
    else frame.post({ type: "appos:load-url", bundle: bytes, url: bundle.id, hash: bundle.hash, ack: true, ...landing() }, [bytes]);
  };

  const openInBoot = () => void trustReady().then(openInBootNow);
  const openInBootNow = () => {
    if (!bundle) return;
    if ("remote" in bundle) {
      frame.post({ type: "appos:remote", url: bundle.id, start: bundle.start, ack: true, ...landing() });
      return;
    }
    if ("bytes" in bundle) {
      if (takeover) sendBundleNow();
      else frame.post({ type: "appos:open", hash: bundle.hash, ack: true, ...trusted(), ...rechecked(), ...landing() });
      return;
    }
    // As appOS opens an app its host serves (workers/dashboard/src/lib/sandbox.ts): pinned to the build this page read, from the bytes it read.
    const seed = bundle.seed.map((p) => ({ start: p.start, bytes: p.bytes.slice().buffer as ArrayBuffer }));
    frame.post(
      { type: "appos:load-range", url: bundle.url, did: bundle.id, hash: bundle.build, seed, ack: true, trust, ...rechecked(), ...(takeover && { takeover }), ...landing() },
      seed.map((p) => p.bytes),
    );
  };

  const frame = createSandboxFrame(iframe, {
    colorScheme: options.colorScheme ?? "system",
    restoreAllow: true,
    onBootReady: () => {
      clearTimeout(silent);
      if (bundle) openInBoot();
      else if (earlyState) {
        earlyState.ready = true;
        // Start the publisher DID lookup while openBundle finishes streaming (the worker registers on appos:open/load).
        frame.post({ type: "appos:prepare", did: earlyState.did });
      }
    },
    onNeedBundle: () => sendBundle(),
    onBootLoaded: (data) => {
      restartAt = undefined;
      recheckKeys = false;
      const answered = bundle?.signed ? asTrust(data.trust) : undefined;
      if (answered && trustOrigin && bundle) {
        // The boot page's origin is the app's, whose code can answer in its place: only what this page's own read of
        // the DID confirms is kept (confirmTrust).
        const keepAt = trustOrigin;
        void confirmTrust(bundle.id, trust, answered, takeover).then((next) => {
          if (!next || next === trust || destroyed) return;
          trust = next;
          void keepTrust(trustStore, keepAt, next);
          observe();
        });
      }
      if (cachedUrl && data.primaryPath && bundle && !("bytes" in bundle) && !("remote" in bundle)) {
        directTarget = { bundleHash: data.bundleHash ?? bundle.build, primaryPath: data.primaryPath };
        setEmbedPrimaryPath(cachedUrl, data.primaryPath);
      }
    },
    onBootError: (d) => {
      clearTimeout(silent);
      if (bundle && !("bytes" in bundle) && !("remote" in bundle) && d.code === undefined) {
        // The sandbox couldn't read the bundle's URL (its host's CORS doesn't let the sandbox's origin read it, or
        // it is gone offline with nothing kept): this page sends it whole, as for a host without Range.
        const from = bundle;
        void loadBundle(from.url, abort.signal)
          .then((whole) => {
            if (destroyed) return;
            if (whole.id !== from.id) throw new EmbedError("bad-identity", `${from.url} is no longer ${from.id}.`);
            bundle = whole;
            // appos:open first: the copy the sandbox verified and stored on an earlier visit opens as it is.
            openInBoot();
          })
          .catch((e) => {
            if (!abort.signal.aborted) fail(e);
          });
        return;
      }
      if (d.code === "keys-changed" && !takeover && live.onKeysChanged && bundle && !("remote" in bundle) && app) {
        const current = app;
        void Promise.resolve(live.onKeysChanged(current)).then(
          (yes) => {
            if (destroyed) return;
            if (yes !== true) return fail(new EmbedError("keys-changed", String(d.message ?? "The app's keys changed.")));
            takeover = true;
            openInBoot();
          },
          (e: unknown) => fail(e),
        );
        return;
      }
      fail(new EmbedError(typeof d.code === "string" ? d.code : "sandbox", String(d.message ?? "The sandbox refused the app.")));
    },
    onEmpty: () => {
      // Direct open found nothing stored (or Firefox lacks ancestorOrigins): clear cached primaryPath and boot normally.
      directTarget = undefined;
      if (cachedUrl) setEmbedPrimaryPath(cachedUrl, undefined);
      if (!bootingSource) {
        void bootFromSource().catch((e) => {
          if (!abort.signal.aborted) fail(e);
        });
      }
    },
    onAppLoad: () => {
      clearTimeout(silent);
      if (app) live.onLoad?.(app);
    },
    onMessage: (type, data, event, post) => {
      if (!app || !budget) return;
      const current = app;
      const currentBudget = budget;
      const id = typeof data.id === "string" ? data.id : "";
      const declaresClipboard = !!bootPermissions?.includes("clipboard-read");
      switch (type) {
        case "appos:location":
          at = data.path;
          return;
        case "appos:restart":
          // No reply: the frame goes, and loads again with what is granted now. Nested, this page can't relaunch it with more.
          restartAt = at;
          if (bundle) {
            frame.openBoot(bootUrl, { allow: allowFor(bundle.permissions) });
          } else if (directTarget && frame.origin) {
            if (!canOpenCached(current.id, trust.identity)) {
              void bootFromSource().catch((e) => !abort.signal.aborted && fail(e));
              return;
            }
            const path = typeof at === "string" && at.startsWith("/") ? at : directTarget.primaryPath;
            frame.openDirect(directOpenUrl(frame.origin, directTarget.bundleHash, path, trust.identity?.keys), { allow: allowFor(bootPermissions) });
          }
          return;
        case "appos:error-report": {
          const to = live.forwardErrors;
          if (to) reports.file({ host: new URL(to, location.href).href, app: current.id }, data.report);
          return;
        }
        case "appos:log":
          live.onLog?.({ level: String(data.level ?? "log"), text: String(data.text ?? ""), time: Number(data.time) || Date.now() });
          return;
        case "appos:ai": {
          const port = event.ports[0];
          if (!port) return;
          // Nested: the call goes up as this page's own, so appOS (or the site on top) asks and meters it.
          // To this page's parent, whichever origin it is: it holds this page's frame for as long as the page lives.
          if (nested) window.parent.postMessage({ type: "appos:ai" }, "*", [port]);
          else cleanups.push(serveAiPort(port, live.services?.ai, () => allowed(current, "ai"), currentBudget));
          return;
        }
        case "appos:permission": {
          const reply = (body: Record<string, unknown>) => post({ type: "appos:permission:reply", id, ...body });
          if (data.cap === "clipboard") {
            // Only for an app that declares it. Nested, no: the page above can't be asked to let this page's frame read.
            if (!declaresClipboard || nested) reply({ state: "denied" });
            else if (data.request) void allowed(current, "clipboard").then((yes) => reply({ state: yes ? "granted" : "denied" }));
            else reply({ state: state("clipboard") });
            return;
          }
          if (data.cap !== "ai") {
            reply({ state: "denied" });
            return;
          }
          if (nested) {
            void askUp(!!data.request).then((s) => reply({ state: s }));
            return;
          }
          if (!live.services?.ai) reply({ state: "denied" });
          else if (data.request) void allowed(current, "ai").then((yes) => reply({ state: yes ? "granted" : "denied" }));
          else reply({ state: state("ai") });
          return;
        }
        case "appos:open-settings":
          post({ type: "appos:open-settings:reply", id });
          return;
        case "appos:voice": {
          // Voice speaks in events (appos-client's transcribe).
          const port = event.ports[0];
          port?.postMessage({ event: "error", code: "unavailable", message: "This site doesn't offer voice to embedded apps." });
          port?.postMessage({ event: "end" });
          port?.close();
          return;
        }
      }
      // The cases above are what an embed serves. Anything else that waits
      // on an answer (a port, or an id: appos-client's requests) gets
      // "unavailable" at once, a request added to the SDK later too, so the
      // app never waits out its timeout.
      const port = event.ports[0];
      const message = "This site doesn't offer that to embedded apps.";
      if (port) {
        port.postMessage({ error: { code: "unavailable", message } });
        port.close();
      }
      if (type.startsWith("appos:") && id) post({ type: `${type}:reply`, id, error: "unavailable", message });
    },
  });

  const matchesDid = (did: string) => !options.did || did === options.did;

  async function bootFromSource() {
    bootingSource = true;
    try {
      const cached = cachedUrl ? readEmbedCache(cachedUrl) : undefined;
      let reading = true;
      earlyState = undefined;
      const startEarly = async (did: string, permissions?: FramePermission[]) => {
        if (!reading || destroyed || !matchesDid(did) || !parseDid(did) || earlyState?.did === did) return;
        const early = await copyOf(did, options.sandbox, checkedSalt).catch(() => undefined);
        if (!reading || destroyed || !early || earlyState?.did === did) return;
        earlyState = { origin: early.origin, did, permissions, ready: false };
        frame.setOrigin(early.origin);
        frame.openBoot(early.boot, { allow: allowFor(permissions) });
      };
      if (cached && matchesDid(cached.did)) {
        void startEarly(cached.did, cached.manifest.permissions);
      } else if (options.did && parseDid(options.did)) {
        void startEarly(options.did);
      } else if (!isRemote(options.src)) {
        preconnectSandbox(options.sandbox);
      }
      if (destroyed) return;
      // A late appos:ready opens whatever is in bundle. Keep the candidate private until its DID and origin are checked.
      const candidate = await openBundle(options.src, abort.signal, startEarly, cached).finally(() => {
        reading = false;
      });
      if (destroyed) return;
      if (!matchesDid(candidate.id)) throw new EmbedError("wrong-app", `This bundle is ${candidate.id}, not ${options.did}.`);
      // An app from a URL takes no salt: it runs on labelIn(its URL, this page), which its boot page checks.
      const salt = "remote" in candidate ? undefined : checkedSalt;
      const { origin, boot } = await copyOf(candidate.id, options.sandbox, salt);
      if (destroyed) return;
      bundle = candidate;
      bootUrl = boot;
      copy = { id: bundle.id, salt };
      frame.setOrigin(origin);
      setApp({ id: bundle.id, signed: bundle.signed, name: bundle.name, icon: bundle.icon, origin }, bundle.permissions);
      armSilent(origin);
      const early = earlyState as EarlyBootState | undefined;
      const reusedEarly =
        early !== undefined &&
        early.origin === origin &&
        early.did === bundle.id &&
        samePermissions(early.permissions, bundle.permissions);
      if (reusedEarly) {
        if (early.ready) {
          clearTimeout(silent);
          openInBoot();
        }
      } else {
        frame.openBoot(boot, { allow: allowFor(bundle.permissions) });
      }
    } finally {
      earlyState = undefined;
      bootingSource = false;
    }
  }

  void (async () => {
    checkedSalt = isRemote(options.src) ? undefined : checkSalt(options.salt);
    const srcUrl =
      typeof options.src === "string" || options.src instanceof URL
        ? checkUpdateUrl(new URL(options.src, location.href).href)
        : undefined;
    cachedUrl = typeof srcUrl === "object" ? srcUrl.href : undefined;
    const cached = cachedUrl ? readEmbedCache(cachedUrl) : undefined;
    if (cachedUrl && cached?.primaryPath && matchesDid(cached.did)) {
      const url = cachedUrl;
      // Offline-first direct open: launch immediately from the sandbox's verified local copy (0 network requests),
      // then check the bundle's 64 KiB head in the background so newer builds are picked up on the next open.
      const { origin, boot } = await copyOf(cached.did, options.sandbox, checkedSalt);
      if (destroyed) return;
      await trustFor(origin);
      if (destroyed) return;
      if (!canOpenCached(cached.did, trust.identity)) {
        if (!navigator.onLine && trust.identity) throw new EmbedError("publisher-unavailable", PUBLISHER_REQUIRED);
        return bootFromSource();
      }
      bootUrl = boot;
      directTarget = { bundleHash: cached.hash, primaryPath: cached.primaryPath };
      copy = { id: cached.did, salt: checkedSalt };
      frame.setOrigin(origin);
      setApp({ id: cached.did, signed: true, name: cached.name ?? "This app", icon: cached.icon, origin }, cached.manifest.permissions);
      armSilent(origin);
      frame.openDirect(directOpenUrl(origin, cached.hash, cached.primaryPath, trust.identity?.keys), { allow: allowFor(cached.manifest.permissions) });
      observe();
      void checkHostedHead(url, { did: cached.did, hash: cached.hash }, { signal: abort.signal }).then((res) => {
        if (!destroyed && res.status === "changed") setEmbedPrimaryPath(url, undefined);
      });
      return;
    }
    await bootFromSource();
  })().catch((e) => {
    if (!abort.signal.aborted) fail(e);
  });

  return {
    update(next) {
      live = next;
      frame.setColorScheme(next.colorScheme ?? "system");
    },
    async erase() {
      if (!copy) throw new EmbedError("not-ready", "The app hasn't checked out yet: there is no copy to erase.");
      if (cachedUrl) setEmbedPrimaryPath(cachedUrl, undefined);
      frame.clear(null);
      await eraseCopy(copy.id, options.sandbox, copy.salt);
    },
    destroy() {
      destroyed = true;
      stopChecking?.();
      clearTimeout(silent);
      // What the app reported and this page still holds goes now: the app is gone.
      reports.flushNow();
      window.removeEventListener("pagehide", reports.flushNow);
      document.removeEventListener("visibilitychange", onHidden);
      abort.abort();
      for (const c of cleanups.splice(0)) c();
      frame.clear(null);
      frame.dispose();
    },
  };
}
