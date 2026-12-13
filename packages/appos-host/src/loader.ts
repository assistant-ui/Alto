// @assistant-ui/appos-host/loader: runs a signed appOS app in an iframe, in appOS's sandbox, on the origin made for
// this page (its copy of the app), and nothing more. A page that is the app's shell (embedApp below it, or a shell of
// its own such as nomOS) answers the app's requests itself, through `onMessage`. The loader does the rest, as appOS's
// shell does:
//
// - the bundle: read by range from its https URL when it can be (one streamed GET of its head and startup files, each
//   checked against its signed file list), else whole; the sandbox reads the rest from the same URL
// - a direct open of the app's page (no boot page) when this page saw its sandbox store this build before
// - the boot page started beside the bundle read when the DID is known, and its DID read (`appos:prepare`)
// - the build pin (`hash`, `bundleHash`): the sandbox opens no other build
// - the trust this page keeps for its copy (TrustStore), sent with every open, and kept from an answer only as this
//   page's own read of the DID confirms it (confirmTrust, AUI-888); the DID read again while the app runs (watchKeys)
// - the boot page's messages taken only from the boot page (sandbox-frame.ts BOOT_STATES)
// - the frame shown at the page's first paint, once its appos.delayShow() holds are released
//
// Wire (workers/sandbox/src/boot.ts has the boot side, workers/dashboard/src/lib/sandbox.ts appOS's):
//   host -> frame a direct open of the app's page (directOpenUrl), when this page holds the bundle's hash and start
//                 path from an earlier visit and the identity needs no fresh read; the service worker serves it
//   frame -> host appos:empty   the direct open found nothing stored: the boot page below, from the source
//   boot -> host  appos:ready
//   host -> boot  appos:prepare { did }   a first visit's early boot page, while the bundle still streams: the DID read starts
//   host -> boot  appos:remote { url, start }   an app from a URL (`bundle: { remote }`)
//   host -> boot  appos:load-range { url, did, hash, seed, trust, recheck?, takeover?, path? }   a signed bundle at a URL, read by range
//                 on appos:error with no code (the sandbox couldn't read the URL): appos:open, then the whole bundle, as below
//   host -> boot  appos:open { hash, bundleHash, trust, recheck?, path? }   the origin may hold it already (that build)
//   boot -> host  appos:need-bundle
//   host -> boot  appos:load { bundle, trust, path? }   (unsigned: appos:load-url { bundle, url })
//   boot -> host  appos:loaded { identity, trust }   `trust` (a signed app's): what the copy is checked against next,
//                 kept in this page (TrustStore), never on the app's origin, and sent with every open. `recheck` once
//                 this page found the app's DID no longer lists its keys (checkKeys): the boot page reads it and refuses
//   boot -> host  appos:error { code: "keys-changed" }   `onKeysChanged` may answer yes: the same load again with
//                 `takeover`, which erases this page's copy first
//   host -> boot  appos:loaded:reply         the boot page waits for it (up to a second), then navigates to the app
//   app  -> host  appos:painted, appos:hold { hold }, appos:release { hold }   FCP and appos.delayShow() holds before onPainted
//   app  -> host  appos:location { path }, appos:restart (it opens again where it was)
//   app  -> host  anything else: onMessage
import { asTrust, bundleUrlId, canOpenCached, PUBLISHER_REQUIRED, parseDid, type Trust } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
import { normalizeAppUrl } from "../../../workers/dashboard/src/lib/remote.ts";
import { browserTrustStore, checkSalt, copyOf, eraseCopy, keepTrust, preconnectSandbox, readTrust, EmbedError, type TrustStore } from "./copies.ts";
import { innerBundle, isSigned, isWebBundle, parseSignedBundle, verifySignatures } from "../../../workers/dashboard/src/lib/swbn/integrity.ts";
import { verifyHead, type KeptPart } from "../../../workers/dashboard/src/lib/swbn/range.ts";
import { sha256Hex, sha512Hex } from "../../../workers/dashboard/src/lib/swbn/digest.ts";
import { checkUpdateUrl } from "../../../workers/dashboard/src/lib/swbn/updates.ts";
import { BUNDLES_ORIGIN } from "../../../workers/dashboard/src/lib/bundle-url.ts";
import { readBundleAt, type BundleAt, type CachedBundleMeta } from "../../../workers/dashboard/src/lib/read-hosted.ts";
import { type Release } from "../../../workers/dashboard/src/lib/swbn/release.ts";
import { readBundleMeta } from "../../../workers/dashboard/src/lib/bundle-meta.ts";
import { BASE_FRAME_ALLOW, frameAllow, readManifest, type FramePermission } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";
import { type ColorSchemePreference } from "../../../workers/dashboard/src/lib/color-scheme.ts";
import { checkHostedHead, watchKeys, createSandboxFrame, confirmTrust, directOpenUrl } from "../../../workers/dashboard/src/lib/sandbox-frame.ts";

export { EmbedError, type TrustStore } from "./copies.ts";

/** The app as the page knows it once the bundle's signatures check out. */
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

/**
 * A signed bundle at a URL. `did`: only a bundle signed as this DID runs (else "wrong-app"), and a cold open starts the
 * sandbox's boot page at once, beside the bundle read. `hash`: the build (SHA-512 of its .wbn, hex), for a URL that
 * serves one build only (by hash): only that build runs (else "wrong-build"), and a later open of the same DID at another
 * build's URL never opens this one.
 */
export interface BundleUrl {
  url: string | URL;
  did?: string;
  hash?: string;
}

/** The app to load: a bundle at a URL, a bundle's bytes, or an app from a URL. */
export type AppSource = BundleUrl | { bytes: ArrayBuffer | Uint8Array; did?: string } | RemoteSrc;

type Post = (msg: unknown, transfer?: Transferable[]) => void;

export interface LoadOptions {
  bundle: AppSource;
  /** The page's route to land on. Default: the app's own start page. */
  path?: string;
  /**
   * Where this page keeps what the sandbox checks its copy of a signed app against (TrustStore): the keys it pinned,
   * and when the app's DID was last read. Default: localStorage.
   */
  trustStore?: TrustStore;
  /** The sandbox origin template, with `{key}` for the app's label (EmbedOptions.sandbox). */
  sandbox?: string;
  /** This page's salt (keepSalt): the app runs on its salted origin. Not for an app from a URL. */
  salt?: string;
  /** Light or dark for the app's page (the frame's CSS color-scheme). Default "system". */
  colorScheme?: ColorSchemePreference;
  /**
   * The frame's `allow` for the features the app's manifest declares (appos.permissions). Default: the frame's own
   * allow, appOS's base features (copying, the wake lock), and the declared ones that ask nobody.
   */
  allow?: string | ((permissions: FramePermission[] | undefined) => string);
  /** What reads the bundle (its URL is public: no cookies). Default: fetch. */
  fetcher?: typeof fetch;
  /** How long the boot page (or a direct open) has to answer, in time this page is in view. Default 15 s. */
  bootTimeoutMs?: number;
  /** How often the boot page is loaded before it counts as not answering. Default 1. */
  bootTries?: number;
  /**
   * The app's requests: everything but the boot's messages and the loader's own (appos:painted, appos:hold,
   * appos:release, appos:location, appos:restart). `post` answers the app's origin only.
   */
  onMessage?: (type: string, data: Record<string, unknown>, event: MessageEvent, post: Post) => void;
  /** The bundle checked out; the frame is booting it. Once per app and origin. */
  onReady?: (app: EmbeddedApp) => void;
  /** The app's page is ready to show: painted, with its appos.delayShow() holds released. */
  onPainted?: (app: EmbeddedApp) => void;
  onError?: (error: EmbedError) => void;
  /**
   * The app's DID now lists keys that never signed this page's copy. Yes runs the new one and erases this page's copy of
   * the old one first; no (or none) fails with "keys-changed".
   */
  onKeysChanged?: (app: EmbeddedApp) => boolean | Promise<boolean>;
  /** The app's page moved (its appos:location). */
  onLocation?: (path: string) => void;
  /**
   * The app's page went: the loader pointed the frame elsewhere (booted it again, cleared it). What this page held for
   * it (its ports) can end.
   */
  onUnload?: () => void;
  /**
   * Opens a link the app asks for (appos.openExternal): true when it opened. Default: an https page off this page's
   * origin, as a new top-level page.
   */
  openExternal?: (url: unknown) => boolean;
}

export interface LoadedApp {
  /** The origin the frame talks to ("" until the app's copy is named). */
  readonly origin: string;
  /** The app, once its bundle checked out. */
  readonly app: EmbeddedApp | undefined;
  /** Posts to the app's origin. */
  post: Post;
  /** Moves the app's page (appos:navigate). */
  navigate(path: string): void;
  /** Loads the app again, at `path` (default: where it is). */
  reboot(path?: string): void;
  setColorScheme(next: ColorSchemePreference): void;
  /** Erases this page's copy of the app (its data and the sandbox's stored bundle); the frame goes blank first. */
  erase(): Promise<void>;
  /** Stops listening and blanks the frame. */
  destroy(): void;
}

export interface LoadedBundle {
  bytes: ArrayBuffer;
  /** SHA-256 of the bytes, hex: what the sandbox stores it under. */
  hash: string;
  /** SHA-512, hex, of its .wbn (a signed bundle's inner one): the build the sandbox's stored copy must be to open. */
  build: string;
  /** The DID (signed) or the URL (unsigned). */
  id: string;
  signed: boolean;
  name: string;
  icon?: string;
  /** The release its signed manifest names (appos.version, appos.build): what a copy that runs it ran (Trust.highest). */
  release?: Release;
  /** The manifest's appos.permissions: what the frame is delegated. */
  permissions?: FramePermission[];
}

/**
 * Fetches a bundle and checks it as far as the host can. Signed: a valid
 * integrity block, every signature valid, a DID the sandbox runs; the
 * sandbox checks it again, fully (keys for did:web/did:plc, the label,
 * downgrades), before it runs. Unsigned: a .wbn from this page's own
 * origin, whose URL becomes its identity; the sandbox checks that too.
 */
export async function loadBundle(src: string | URL | ArrayBuffer | Uint8Array, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<LoadedBundle> {
  let bytes: ArrayBuffer;
  let url: string | undefined;
  if (typeof src === "string" || src instanceof URL) {
    url = new URL(src, location.href).href;
    const res = await fetcher(url, { signal, credentials: "omit" });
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
    return { bytes, hash, build: await sha512Hex(view), id, signed: false, ...nameOf(view) };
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
  return { bytes, hash, build: await sha512Hex(innerBundle(view)), id: signed.webBundleId, signed: true, ...nameOf(signed.bundle) };
}

const isRemote = (src: AppSource): src is RemoteSrc => "remote" in src;
const isUrl = (src: AppSource): src is BundleUrl => "url" in src;

/** An app from a URL (`bundle: { remote }`): what appos:remote sends. */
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
  /** SHA-256 of the bytes, hex, for a bundle this page sent whole: the sandbox stores it under it (appos:open). */
  stored?: string;
}

/**
 * Where this page keeps what it read of a bundle at a URL: by the URL, or for a URL of one build (`hash` given) by its
 * DID, so each new build's URL takes the last one's place instead of adding one.
 */
const cacheKeyOf = (url: string, src: BundleUrl) => EMBED_CACHE_PREFIX + (src.hash && src.did ? `did:${src.did}@${new URL(url).origin}` : url);

function readEmbedCache(key: string): EmbedCacheEntry | undefined {
  try {
    const raw = localStorage.getItem(key);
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
      stored: typeof c.stored === "string" && /^[0-9a-f]{64}$/.test(c.stored) ? c.stored : undefined,
    };
  } catch {
    return undefined;
  }
}

function writeEmbedCache(key: string, read: BundleAt, primaryPath?: string) {
  try {
    const icon = read.icon && read.icon.length <= 32 * 1024 ? read.icon : undefined;
    localStorage.setItem(
      key,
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

/** What this page keeps of a bundle it read whole from a URL of one build, once the sandbox stored it. */
function writeWholeCache(key: string, b: LoadedBundle, primaryPath: string) {
  try {
    const manifest = { ...(b.permissions && { permissions: b.permissions }), ...(b.release && { version: b.release.version, ...(b.release.build !== undefined && { build: b.release.build }) }) };
    const icon = b.icon && b.icon.length <= 32 * 1024 ? b.icon : undefined;
    localStorage.setItem(key, JSON.stringify({ did: b.id, hash: b.build, manifest, name: b.name, icon, primaryPath, stored: b.hash } satisfies EmbedCacheEntry));
  } catch {
    // Storage blocked or full.
  }
}

function setEmbedPrimaryPath(key: string, primaryPath: string | undefined) {
  const existing = readEmbedCache(key);
  if (!existing) return;
  try {
    localStorage.setItem(key, JSON.stringify({ ...existing, primaryPath: primaryPath?.startsWith("/") ? primaryPath : undefined } satisfies EmbedCacheEntry));
  } catch {
    // Storage blocked or full.
  }
}

/**
 * Hosts whose bundles the sandbox couldn't read while this page could (an appos:error with no code, online, and this
 * page's own read of the same URL then whole and the same build), as this page saw it: read whole for a week, not by
 * range first. Chrome keeps a public site's frames, the sandbox's, from a host on a private address, and a range read
 * there costs the head's stream and then the whole bundle. A range read that works clears it; it never stands in the
 * way of the copy the sandbox already holds (an offline open).
 */
const UNREAD_KEY = "appos:embed:v1:unread:";
const UNREAD_MS = 7 * 24 * 60 * 60 * 1000;
function sandboxCantRead(origin: string): boolean {
  try {
    const at = Number(localStorage.getItem(UNREAD_KEY + origin));
    const age = Date.now() - at;
    return at > 0 && age >= 0 && age < UNREAD_MS;
  } catch {
    return false;
  }
}
function markUnread(origin: string, unread: boolean) {
  try {
    if (unread) localStorage.setItem(UNREAD_KEY + origin, String(Date.now()));
    else localStorage.removeItem(UNREAD_KEY + origin);
  } catch {
    // Storage blocked: tried by range again next time.
  }
}

/**
 * The bundle at `src`, read by range when it can be (a signed bundle at a public https URL, with a file list), else
 * whole (loadBundle), which also says what is wrong with a bad one. A host without Range support answers each range
 * with the whole file: it is still never stored whole, and the sandbox reads it once per service worker run.
 */
async function openBundle(
  src: AppSource,
  signal: AbortSignal,
  fetcher: typeof fetch,
  onHead?: (did: string) => void,
  cached?: EmbedCacheEntry,
  cacheKey?: string,
): Promise<LoadedBundle | RangedBundle | RemoteApp> {
  if (isRemote(src)) return remoteApp(src);
  if (!isUrl(src)) return loadBundle(src.bytes, signal, fetcher);
  // The sandbox reads only https URLs on public hosts (workers/sandbox/src/range.ts): others go whole.
  const url = checkUpdateUrl(new URL(src.url, location.href).href);
  if (typeof url === "string") return loadBundle(src.url, signal, fetcher);
  /** The copy the sandbox verified and stored, opened as it is: the host can't be reached. */
  const offline = (): RangedBundle | LoadedBundle | undefined => {
    if (!cached || signal.aborted || (src.hash && cached.hash !== src.hash)) return undefined;
    const app = {
      build: cached.hash,
      id: cached.did,
      signed: true,
      name: cached.name ?? "This app",
      icon: cached.icon,
      permissions: cached.manifest.permissions,
      release: releaseOf(cached.manifest),
    };
    // Sent whole: opened by the hash the sandbox stored it under (appos:open), pinned to its build. No bytes to send if
    // it no longer holds it.
    return cached.stored ? { ...app, bytes: new ArrayBuffer(0), hash: cached.stored } : { ...app, url: url.href, seed: [] };
  };
  if (sandboxCantRead(url.origin)) {
    // Whole, as the sandbox couldn't read it; unreachable, the stored copy all the same.
    try {
      return await loadBundle(src.url, signal, fetcher);
    } catch (e) {
      const kept = offline();
      if (kept) return kept;
      throw e;
    }
  }
  {
    // Warm the frame once the head checks out, while the same GET is still streaming the files.
    const read = await readBundleAt(url.href, {
      fetcher: (input, init) => fetcher(input, { ...init, signal }),
      cached,
      onHead(head) {
        if (!cached && onHead) void verifyHead(head).then(() => onHead(head.signed.webBundleId)).catch(() => {});
      },
    }).catch(() => undefined);
    if (read) {
      const bundle = await ranged(read);
      if (cacheKey) writeEmbedCache(cacheKey, read, cached?.did === read.did && cached.hash === read.hash ? cached.primaryPath : undefined);
      return bundle;
    }
    // Offline or unreachable host: let the sandbox open its already-verified copy pinned to cached.hash.
    const kept = offline();
    if (kept) return kept;
  }
  return loadBundle(src.url, signal, fetcher);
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
    name: read.name ?? "This app",
    icon: read.icon,
    permissions: read.manifest.permissions,
    release: releaseOf(read.manifest),
  };
}

/** A manifest's release, as Trust.highest keeps it. */
const releaseOf = (m: { version?: string; build?: number }): Release => ({ version: m.version ?? "0", ...(m.build !== undefined ? { build: m.build } : {}) });

function nameOf(wbn: Uint8Array): { name: string; icon?: string; permissions?: FramePermission[]; release?: Release } {
  try {
    const meta = readBundleMeta(wbn);
    const manifest = readManifest(wbn);
    return { name: meta.name ?? "This app", icon: meta.icon, permissions: manifest.permissions, release: releaseOf(manifest) };
  } catch {
    // The sandbox refuses a bundle it can't read; the name is cosmetic.
    return { name: "This app" };
  }
}

/** How long the boot page has to say it is ready. */
const READY_TIMEOUT_MS = 15_000;
/** After its page's load, how long the frame waits for the page's first paint (appos:painted) before showing anyway. */
const PAINT_WAIT_MS = 1_500;
/** After its page's load, how long appos.delayShow() holds keep the frame hidden at most. */
const HOLD_MAX_MS = 5_000;

/**
 * Runs the app `options.bundle` in `iframe`. Returns at once; progress and errors come through the callbacks, and the
 * app's requests through `onMessage`.
 */
export function loadApp(iframe: HTMLIFrameElement, options: LoadOptions): LoadedApp {
  const src = options.bundle;
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  const abort = new AbortController();
  let destroyed = false;
  /** The frame's allow as the page set it: the app's features go on top, and come off on destroy(). */
  const ownAllow = iframe.allow;
  /** This page's copy of the app, once its bundle checked out: what erase() erases. */
  let copy: { id: string; salt?: string } | undefined;
  const pinned = isUrl(src) ? src : undefined;
  const wantDid = "did" in src ? src.did : undefined;
  let cacheKey: string | undefined;
  let checkedSalt: string | undefined;

  let silent: ReturnType<typeof setTimeout> | undefined;
  let shown = false;
  let appLoaded = false;
  let painted = false;
  let held = false;
  const holds = new Set<string>();
  let paintWait: ReturnType<typeof setTimeout> | undefined;
  const resetReveal = () => {
    shown = appLoaded = painted = held = false;
    holds.clear();
    clearTimeout(paintWait);
  };
  const reveal = () => {
    if (shown || destroyed || !app) return;
    shown = true;
    clearTimeout(silent);
    clearTimeout(paintWait);
    options.onPainted?.(app);
  };
  const settle = () => {
    if (!holds.size && (painted || (appLoaded && held))) reveal();
  };
  const fail = (error: unknown) => {
    clearTimeout(silent);
    clearTimeout(paintWait);
    if (destroyed) return;
    const e = error instanceof EmbedError ? error : new EmbedError("error", error instanceof Error ? error.message : String(error));
    options.onError?.(e);
  };
  /** The frame is pointed elsewhere: the page it had is gone. */
  const unload = () => {
    if (!destroyed) options.onUnload?.();
  };

  const allowFor = (permissions?: FramePermission[]) => {
    if (typeof options.allow === "string") return options.allow;
    if (options.allow) return options.allow(permissions);
    const extra = frameAllow(permissions, () => false);
    return [...new Set([...ownAllow.split(";").map((f) => f.trim()).filter(Boolean), ...BASE_FRAME_ALLOW, ...extra])].join("; ");
  };

  // Current app & boot state shared across direct-open, appos:empty fallback, and boot.html opens.
  let bundle: LoadedBundle | RangedBundle | RemoteApp | undefined;
  let app: EmbeddedApp | undefined;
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
  // Where the app's page is (appos:location) and where a boot lands: the page's start path, then where a restart was.
  let at: unknown = options.path;
  let landAt: unknown = options.path;
  const landing = () => (typeof landAt === "string" ? { path: landAt } : {});
  // Set once onKeysChanged said yes: every load from then on replaces the copy's keys, as the visitor chose.
  let takeover = false;
  let bootingSource = false;

  // The boot page (or a direct open) has bootTimeoutMs of this page's time in view to answer, and is loaded again
  // (bootTries in all) before it counts as not answering: a phone's page stops in the background, its frames with it.
  const timeoutMs = options.bootTimeoutMs ?? READY_TIMEOUT_MS;
  const bootTries = Math.max(1, options.bootTries ?? 1);
  let tries = 1;
  let shownAt = -Infinity;
  const onVisible = () => {
    if (document.visibilityState === "visible") shownAt = Date.now();
  };
  document.addEventListener("visibilitychange", onVisible);
  let bootOpen = false;
  const armSilent = (origin: string) => {
    clearTimeout(silent);
    // A sandbox that refuses to be framed (frame-ancestors) or is down never says so.
    silent = setTimeout(() => {
      if (destroyed) return;
      if (document.visibilityState === "hidden" || Date.now() - shownAt < timeoutMs) return armSilent(origin);
      if (bootOpen && tries < bootTries && bootUrl) {
        tries++;
        unload();
        frame.openBoot(bootUrl, { allow: allowFor(bundle?.permissions ?? bootPermissions) });
        return armSilent(origin);
      }
      fail(new EmbedError("no-sandbox", `The sandbox at ${origin} did not answer${tries > 1 ? ` (${tries} tries)` : ""}. Check that it is reachable and lets ${location.origin} frame it.`));
    }, timeoutMs);
  };
  const openBoot = (url: string, permissions?: FramePermission[]) => {
    bootOpen = true;
    frame.openBoot(url, { allow: allowFor(permissions) });
  };
  const openDirect = (url: string, permissions?: FramePermission[]) => {
    bootOpen = false;
    frame.openDirect(url, { allow: allowFor(permissions) });
  };

  const setApp = (next: EmbeddedApp, permissions?: FramePermission[]) => {
    app = next;
    bootPermissions = permissions;
    if (next.signed) void trustFor(next.origin);
    const key = `${next.id}@${next.origin}`;
    if (verifiedKey !== key) {
      verifiedKey = key;
      options.onReady?.(next);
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
      resetReveal();
      frame.clear("about:blank");
      unload();
      if (cacheKey) setEmbedPrimaryPath(cacheKey, undefined);
      if (bundle) openBoot(bootUrl, bundle.permissions);
      else void bootFromSource().catch((e) => !abort.signal.aborted && fail(e));
    });
  };
  /** Waits for the record of the copy the frame talks to, for a signed app. */
  const trustReady = () => (bundle?.signed && frame.origin ? trustFor(frame.origin) : Promise.resolve());
  const sendBundle = () => void trustReady().then(sendBundleNow);
  const sendBundleNow = () => {
    if (!bundle || !("bytes" in bundle)) return;
    const bytes = bundle.bytes.slice(0);
    if (bundle.signed) frame.post({ type: "appos:load", bundle: bytes, trust, ...(takeover && { takeover }), ...landing() }, [bytes]);
    else frame.post({ type: "appos:load-url", bundle: bytes, url: bundle.id, ...landing() }, [bytes]);
  };

  const openInBoot = () => void trustReady().then(openInBootNow);
  const openInBootNow = () => {
    if (!bundle) return;
    if ("remote" in bundle) {
      frame.post({ type: "appos:remote", url: bundle.id, start: bundle.start, ...landing() });
      return;
    }
    if ("bytes" in bundle) {
      if (takeover) sendBundleNow();
      // `bundleHash` pins the build: `hash` is only the label the copy keeps it under, which the app's code can write.
      else frame.post({ type: "appos:open", hash: bundle.hash, bundleHash: bundle.build, ...trusted(), ...rechecked(), ...landing() });
      return;
    }
    // As appOS opens an app its host serves (workers/dashboard/src/lib/sandbox.ts): pinned to the build this page read, from the bytes it read.
    const seed = bundle.seed.map((p) => ({ start: p.start, bytes: p.bytes.slice().buffer as ArrayBuffer }));
    frame.post(
      { type: "appos:load-range", url: bundle.url, did: bundle.id, hash: bundle.build, seed, trust, ...rechecked(), ...(takeover && { takeover }), ...landing() },
      seed.map((p) => p.bytes),
    );
  };

  const frame = createSandboxFrame(iframe, {
    colorScheme: options.colorScheme ?? "system",
    openExternal: options.openExternal,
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
      landAt = undefined;
      recheckKeys = false;
      const answered = bundle?.signed ? asTrust(data.trust) : undefined;
      if (answered && trustOrigin && bundle) {
        // The boot page's origin is the app's, whose code can answer in its place: only what this page's own read of
        // the DID confirms is kept (confirmTrust).
        // The release it runs is this page's own read of the bundle it sent (stageApp's not-newer check reads it).
        const keepAt = trustOrigin;
        const release = "release" in bundle ? bundle.release : undefined;
        void confirmTrust(bundle.id, trust, answered, takeover).then((confirmed) => {
          const next = confirmed && release ? { ...confirmed, highest: release } : confirmed;
          if (!next || next === trust || destroyed) return;
          trust = next;
          void keepTrust(trustStore, keepAt, next);
          observe();
        });
      }
      if (cacheKey && data.primaryPath && bundle && !("remote" in bundle)) {
        // A whole bundle opens directly next time only from a URL of one build: its hash is what the URL serves.
        if (!("bytes" in bundle)) {
          setEmbedPrimaryPath(cacheKey, data.primaryPath);
          // Read by range: the sandbox can read this host.
          markUnread(new URL(bundle.url).origin, false);
        }
        else if (bundle.signed && pinned?.hash === bundle.build) writeWholeCache(cacheKey, bundle, data.primaryPath);
      }
    },
    onBootError: (d) => {
      clearTimeout(silent);
      if (bundle && !("bytes" in bundle) && !("remote" in bundle) && d.code === undefined) {
        // The sandbox couldn't read the bundle's URL (its host's CORS doesn't let the sandbox's origin read it, or
        // it is gone offline with nothing kept): this page sends it whole, as for a host without Range.
        const from = bundle;
        const online = navigator.onLine !== false;
        void loadBundle(from.url, abort.signal, fetcher)
          .then((whole) => {
            // A boot that began since (a restart, a revoke) has its own bundle.
            if (destroyed || bundle !== from) return;
            if (whole.id !== from.id) throw new EmbedError("bad-identity", `${from.url} is no longer ${from.id}.`);
            if (whole.build !== from.build) throw new EmbedError("wrong-build", `${from.url} is no longer the build it was.`);
            // This page read it and the sandbox couldn't, online: the host is one the sandbox can't read.
            if (online && navigator.onLine !== false) markUnread(new URL(from.url).origin, true);
            bundle = whole;
            // appos:open first: the copy the sandbox verified and stored on an earlier visit opens as it is.
            openInBoot();
          })
          .catch((e) => {
            if (!abort.signal.aborted) fail(e);
          });
        return;
      }
      if (d.code === "keys-changed" && !takeover && options.onKeysChanged && bundle && !("remote" in bundle) && app) {
        const current = app;
        void Promise.resolve(options.onKeysChanged(current)).then(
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
      resetReveal();
      directTarget = undefined;
      if (cacheKey) setEmbedPrimaryPath(cacheKey, undefined);
      if (!bootingSource) {
        void bootFromSource().catch((e) => {
          if (!abort.signal.aborted) fail(e);
        });
      }
    },
    onAppLoad: () => {
      clearTimeout(silent);
      appLoaded = true;
      settle();
      if (shown) return;
      const loadedAt = performance.now();
      clearTimeout(paintWait);
      paintWait = setTimeout(() => {
        if (!holds.size) return reveal();
        paintWait = setTimeout(reveal, HOLD_MAX_MS - (performance.now() - loadedAt));
      }, PAINT_WAIT_MS);
    },
    onMessage: (type, data, event, post) => {
      if (!app) return;
      switch (type) {
        case "appos:painted":
          clearTimeout(silent);
          painted = true;
          settle();
          return;
        case "appos:hold":
          if (!shown && typeof data.hold === "string") {
            holds.add(data.hold);
            held = true;
          }
          return;
        case "appos:release":
          if (typeof data.hold === "string" && holds.delete(data.hold)) settle();
          return;
        case "appos:location":
          at = data.path;
          if (typeof data.path === "string" && data.path.startsWith("/")) options.onLocation?.(data.path);
          return;
        case "appos:restart":
          // No reply: the frame goes, and loads again where it was.
          reboot();
          return;
      }
      options.onMessage?.(type, data, event, post);
    },
  });

  /** Loads the app again: from the boot page, or directly where this page holds its copy's build. */
  const reboot = (path?: string) => {
    if (destroyed) return;
    resetReveal();
    landAt = path ?? at;
    tries = 1;
    unload();
    if (bundle) {
      if (frame.origin) armSilent(frame.origin);
      openBoot(bootUrl, bundle.permissions);
    } else if (directTarget && frame.origin && app) {
      if (!canOpenCached(app.id, trust.identity)) {
        void bootFromSource().catch((e) => !abort.signal.aborted && fail(e));
        return;
      }
      const to = typeof landAt === "string" && landAt.startsWith("/") ? landAt : directTarget.primaryPath;
      armSilent(frame.origin);
      openDirect(directOpenUrl(frame.origin, directTarget.bundleHash, to, trust.identity?.keys), bootPermissions);
    }
  };

  const matchesDid = (did: string) => !wantDid || did === wantDid;

  /** Counts bootFromSource runs: a run that a later one (a restart, a revoke, an empty direct open) began after stops at its next await. */
  let boots = 0;
  async function bootFromSource() {
    const run = ++boots;
    const stale = () => destroyed || run !== boots;
    resetReveal();
    bootingSource = true;
    try {
      const cached = cacheKey ? readEmbedCache(cacheKey) : undefined;
      let reading = true;
      earlyState = undefined;
      const startEarly = async (did: string, permissions?: FramePermission[]) => {
        if (!reading || stale() || !matchesDid(did) || !parseDid(did) || earlyState?.did === did) return;
        const early = await copyOf(did, options.sandbox, checkedSalt).catch(() => undefined);
        if (!reading || stale() || !early || earlyState?.did === did) return;
        earlyState = { origin: early.origin, did, permissions, ready: false };
        frame.setOrigin(early.origin);
        openBoot(early.boot, permissions);
      };
      if (cached && matchesDid(cached.did)) {
        void startEarly(cached.did, cached.manifest.permissions);
      } else if (wantDid && parseDid(wantDid)) {
        void startEarly(wantDid);
      } else if (!isRemote(src)) {
        preconnectSandbox(options.sandbox);
      }
      if (stale()) return;
      // A late appos:ready opens whatever is in bundle. Keep the candidate private until its DID and origin are checked.
      const candidate = await openBundle(src, abort.signal, fetcher, startEarly, cached, cacheKey).finally(() => {
        reading = false;
      });
      if (stale()) return;
      if (!matchesDid(candidate.id)) throw new EmbedError("wrong-app", `This bundle is ${candidate.id}, not ${wantDid}.`);
      if (pinned?.hash && "build" in candidate && candidate.build !== pinned.hash) throw new EmbedError("wrong-build", `This bundle is another build than ${pinned.hash.slice(0, 12)}….`);
      // An app from a URL takes no salt: it runs on labelIn(its URL, this page), which its boot page checks.
      const salt = "remote" in candidate ? undefined : checkedSalt;
      const { origin, boot } = await copyOf(candidate.id, options.sandbox, salt);
      if (stale()) return;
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
        // The same allow, not the same declared list: a load that gains no feature reuses the early boot page.
        allowFor(early.permissions) === allowFor(bundle.permissions);
      if (reusedEarly) {
        if (early.ready) {
          clearTimeout(silent);
          openInBoot();
        }
      } else {
        openBoot(boot, bundle.permissions);
      }
    } catch (e) {
      // A boot a later one superseded says nothing: the later one answers for the embed.
      if (stale()) return;
      throw e;
    } finally {
      if (run === boots) {
        earlyState = undefined;
        bootingSource = false;
      }
    }
  }

  void (async () => {
    checkedSalt = isRemote(src) ? undefined : checkSalt(options.salt);
    const srcUrl = pinned ? checkUpdateUrl(new URL(pinned.url, location.href).href) : undefined;
    const cachedUrl = typeof srcUrl === "object" ? srcUrl.href : undefined;
    cacheKey = cachedUrl && pinned ? cacheKeyOf(cachedUrl, pinned) : undefined;
    const cached = cacheKey ? readEmbedCache(cacheKey) : undefined;
    // A URL of one build opens directly only if that build is the one the sandbox stored.
    if (cachedUrl && cached?.primaryPath && matchesDid(cached.did) && (!pinned?.hash || pinned.hash === cached.hash)) {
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
      const to = typeof landAt === "string" && landAt.startsWith("/") ? landAt : cached.primaryPath;
      openDirect(directOpenUrl(origin, cached.hash, to, trust.identity?.keys), cached.manifest.permissions);
      observe();
      // A URL of one build never changes: nothing to check.
      if (!pinned?.hash) {
        const key = cacheKey!;
        void checkHostedHead(url, { did: cached.did, hash: cached.hash }, { signal: abort.signal }).then((res) => {
          if (!destroyed && res.status === "changed") setEmbedPrimaryPath(key, undefined);
        });
      }
      return;
    }
    await bootFromSource();
  })().catch((e) => {
    if (!abort.signal.aborted) fail(e);
  });

  return {
    get origin() {
      return frame.origin;
    },
    get app() {
      return app;
    },
    post: (msg, transfer) => frame.post(msg, transfer),
    navigate(path) {
      at = path;
      frame.post({ type: "appos:navigate", path });
    },
    reboot,
    setColorScheme: (next) => frame.setColorScheme(next),
    async erase() {
      if (!copy) throw new EmbedError("not-ready", "The app hasn't checked out yet: there is no copy to erase.");
      if (cacheKey) setEmbedPrimaryPath(cacheKey, undefined);
      // The app is gone: what it held ends, and a later key change opens nothing in the blank frame.
      stopChecking?.();
      resetReveal();
      unload();
      frame.clear(null);
      await eraseCopy(copy.id, options.sandbox, copy.salt);
    },
    destroy() {
      destroyed = true;
      stopChecking?.();
      clearTimeout(silent);
      clearTimeout(paintWait);
      document.removeEventListener("visibilitychange", onVisible);
      abort.abort();
      frame.clear(null);
      frame.dispose();
      iframe.allow = ownAllow;
    },
  };
}
