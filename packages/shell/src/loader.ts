// @alto-os/shell/loader: runs a signed Alto app in an iframe, in Alto's sandbox, on the origin made for
// this page (its copy of the app), and nothing more. A page that is the app's shell (embedApp below it, or a shell of
// its own such as nomOS) answers the app's requests itself, through `onMessage`. The loader does the rest, as Alto's
// shell does:
//
// - the bundle: read by range from its https URL when it can be (one streamed GET of its head and startup files, each
//   checked against its signed head), else whole; the sandbox reads the rest from the same URL
// - a direct open of the app's page (no boot page) when this page saw its sandbox store this build before
// - the boot page started beside the bundle read when the DID is known, and its DID read (`alto:prepare`)
// - the build pin (`hash`, `bundleHash`): the sandbox opens no other build
// - the trust this page keeps for its copy (TrustStore), sent with every open, and kept from an answer only as this
//   page's own read of the DID confirms it (confirmTrust, AUI-888); the DID read again while the app runs (watchKeys)
// - the boot page's messages taken only from the boot page (BOOT_STATES)
// - the frame shown at the page's first paint, or in a frame out of sight once it has something to show or its load is
//   done (alto:unseen), and once its alto.delayShow() holds are released
//
// The addresses it contacts, for a page's Content-Security-Policy (docs/08-embedding/01-embed-options.md):
//   frame-src     the sandbox: https://*.apps.auiusercontent.com, or the page's own `sandbox`
//   connect-src   the bundle's URL, and any it redirects to
//                 a did:web app's DID document, on its domain; a did:plc app's, at https://plc.directory. Blocked, the
//                 app opens all the same while online, with no onError (only the browser's console tells): this page then
//                 keeps no identity for its copy, so it checks no keys while the app runs, every open goes through the
//                 boot page, and none works offline
//
// Wire (the sandbox's boot page has the boot side, Alto's shell has Alto's):
//   host -> frame a direct open of the app's page (directOpenUrl), when this page holds the bundle's hash and start
//                 path from an earlier visit and the identity needs no fresh read; the service worker serves it
//   frame -> host alto:empty   the direct open found nothing stored, or the browser came back to the boot page (in Chrome, where
//                 this page's history got a step while the app booted): the boot page below, from the source
//   boot -> host  alto:ready
//   host -> boot  alto:prepare { did }   a first visit's early boot page, while the bundle still streams: the DID read starts
//   host -> boot  alto:remote { url, start, path? }   an app from a URL (`bundle: { remote }`)
//   host -> boot  alto:load-range { url, did, hash, trust, recheck?, path? }   a signed bundle at a URL, read by range
//                 on alto:error with no code (the sandbox couldn't read the URL): alto:open, then the whole bundle, as below
//   host -> boot  alto:open { hash, bundleHash, trust, recheck?, path? }   the origin may hold it already (that build)
//   boot -> host  alto:need-bundle
//   host -> boot  alto:load { bundle, trust, path? }   (unsigned: alto:load-url { bundle, url })
//   boot -> host  alto:loaded { identity, trust }   `trust` (a signed app's): what the copy is checked against next,
//                 kept in this page (TrustStore), never on the app's origin, and sent with every open. `recheck` once
//                 this page found the app's DID no longer lists its keys (checkKeys): the boot page reads it and refuses
//   host -> boot  alto:loaded:reply         the boot page waits for it (up to a second), then navigates to the app
//   app  -> host  alto:painted, alto:hold { hold }, alto:release { hold }   FCP and alto.delayShow() holds before onPainted
//   app  -> host  alto:location { path }, alto:restart (it opens again where it was)
//   host -> app   alto:unseen { load }   the frame is out of sight till onPainted, where a browser may report no paint:
//                 the page says alto:painted once it has text or an image, and with `load` at its load, whatever it has
//   app  -> host  anything else: onMessage
import { asTrust, canOpenCached, PUBLISHER_REQUIRED, parseDid, type Trust } from "../../app-bundle/src/swbn/identity.ts";
import { browserTrustStore, checkPage, checkSalt, copyId, copyOf, eraseCopy, frameSource, keepTrust, preconnectSandbox, readTrust, EmbedError, type TrustStore } from "./copies.ts";
import { dropEmbedRecord, EMBED_CACHE_PREFIX, manifestKept, readEmbedCache, readEmbedKey, writeEmbedRecord, type EmbedCacheEntry } from "./embed-cache.ts";
import { bytesHash, isSigned, isWebBundle, parseSignedBundle, verifySignatures } from "../../app-bundle/src/swbn/integrity.ts";
import { checkAllFiles, truncated, verifyHead } from "../../app-bundle/src/swbn/range.ts";
import { sha256Hex, sha512Hex } from "../../app-bundle/src/swbn/digest.ts";
import { checkUpdateUrl } from "../../app-bundle/src/swbn/updates.ts";
import { readBundleAt, type BundleAt } from "./read-hosted.ts";
import { type Release } from "../../app-bundle/src/swbn/release.ts";
import { readBundleMeta } from "./bundle-meta.ts";
import { BASE_FRAME_ALLOW, frameAllow, readManifest, type FramePermission } from "../../app-bundle/src/swbn/manifest.ts";
import { type ColorSchemePreference } from "./color-scheme.ts";
import { checkHostedHead, watchKeys, createSandboxFrame, confirmTrust, directOpenUrl, READY_TIMEOUT_MS, watchBoot, type SandboxFrameOptions } from "./sandbox-frame.ts";
import { SEALED_FLAGS } from "../../../workers/sandbox/src/config.ts";
import { claimSealed, eraseSealed, expireWithdrawn, publisherOf, unlisted } from "./sealed.ts";

export { EmbedError, type TrustStore } from "./copies.ts";

/** The app as the page knows it once the bundle's signatures check out. */
export interface EmbeddedApp {
  /** The app's identity: the signed bundle's DID, or an unsigned bundle's URL. */
  id: string;
  /** Signed: its keys decide what runs. Unsigned: its URL does. */
  signed: boolean;
  name: string;
  /** data: URL, if the bundle has an icon. */
  icon?: string;
  /** The release that runs, as its manifest names it (alto.version, alto.build): what alto:hello answers with. None for an app from a URL. */
  release?: Release;
  /** The sandbox origin it runs on: this page's copy of the app. */
  origin: string;
}

/** An app served from a URL rather than a bundle (as Alto adds one by its address): the sandbox serves its server's paths. */
export interface RemoteSrc {
  /** The app's URL: https, no query; its path is the app's base. */
  remote: string | URL;
  /**
   * The start path, optionally with a query or fragment. Defaults to the normalized URL's pathname.
   * It must begin with `/` even when the top-level `path` overrides it.
   */
  start?: string;
}

/**
 * A signed bundle at a URL. `did`: only a bundle signed as this DID runs (else "wrong-app"), and a cold open starts the
 * sandbox's boot page at once, beside the bundle read. `hash`: the build hash (the feed’s `hash` or `LoadedBundle.build`), for a URL that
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
  /**
   * Initial route, optionally with a query or fragment. Defaults to the app's start page.
   * For a remote app, `path` overrides `bundle.start`, which defaults to the normalized URL's pathname.
   */
  path?: string;
  /**
   * Where this page keeps what the sandbox checks its copy of a signed app against (TrustStore): the DID's keys as last read,
   * and when the app's DID was last read. Default: localStorage.
   */
  trustStore?: TrustStore;
  /** The sandbox origin template, with `{key}` for the app's label (EmbedOptions.sandbox). */
  sandbox?: string;
  /** The app reaches no server, or doesn't open (EmbedOptions.unstable_network). */
  unstable_network?: "none";
  /** This page's salt (keepSalt): the app runs on its salted origin. Not for an app from a URL. */
  salt?: string;
  /** Light or dark for the app's page (the frame's CSS color-scheme). Default "system". */
  colorScheme?: ColorSchemePreference;
  /**
   * The frame's `allow` for the features the app's manifest declares (alto.permissions). Default: the frame's own
   * allow, Alto's base features (copying, the wake lock), and the declared ones that ask nobody.
   */
  allow?: string | ((permissions: FramePermission[] | undefined) => string);
  /** What reads the bundle (its URL is public: no cookies). Default: fetch. */
  fetcher?: typeof fetch;
  /** How long the boot page (or a direct open) has to answer, in time this page is in view. Default 15 s. */
  bootTimeoutMs?: number;
  /** How often the boot page is loaded before it counts as not answering. Default 1. */
  bootTries?: number;
  /**
   * The app's requests: everything but the boot's messages and the loader's own (alto:painted, alto:hold,
   * alto:release, alto:location, alto:restart). `post` answers the app's origin only.
   */
  onMessage?: (type: string, data: Record<string, unknown>, event: MessageEvent, post: Post) => void;
  /** The bundle checked out; the frame is booting it. Once per app and origin. */
  onReady?: (app: EmbeddedApp) => void;
  /** The app's page is ready to show: painted (or loaded, in a frame you hide), with its alto.delayShow() holds released. */
  onPainted?: (app: EmbeddedApp) => void;
  onError?: (error: EmbedError) => void;
  /** The app's page moved (its alto:location). */
  onLocation?: (path: string) => void;
  /**
   * The app's page went: the loader pointed the frame elsewhere (booted it again, cleared it), or the page gave way
   * by itself, to its next page or to a document that is no page of the app's. What this page held for it (its ports)
   * can end.
   */
  onUnload?: () => void;
  /**
   * Open a link (alto.openExternal) at once and return whether it opened. To pass it up, return a promise of
   * { error, message } on refusal or nothing on success. Default: an https page off this page's origin, with
   * no name or password in front of its host, as a new top-level page.
   */
  openExternal?: SandboxFrameOptions["openExternal"];
}

export interface LoadedApp {
  /** The origin the frame talks to ("" until the app's copy is named). */
  readonly origin: string;
  /** The app, once its bundle checked out. */
  readonly app: EmbeddedApp | undefined;
  /** Posts to the app's origin. */
  post: Post;
  /** Moves the app's page (alto:navigate). */
  navigate(path: string): void;
  /** Loads the app again, at `path` (default: where it is). */
  reboot(path?: string): void;
  /**
   * Loads the app again, where it is, when the frame's allow lost a feature since it loaded (`allow` answers otherwise
   * now: a permission taken back); a frame keeps what it loaded with until it loads again.
   */
  recheckAllow(): void;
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
  /** Build hash in hex. Signed bundles use SHA-256 of the integrity section, as in the feed. Unsigned bundles use SHA-512 of the whole file. */
  build: string;
  /** The DID (signed) or the URL (unsigned). */
  id: string;
  signed: boolean;
  name: string;
  icon?: string;
  /** The release its signed manifest names (alto.version, alto.build): what a copy that runs it ran (Trust.highest). */
  release?: Release;
  /** The manifest's alto.permissions: what the frame is delegated. */
  permissions?: FramePermission[];
}

/**
 * Fetches a bundle and checks it as far as the host can. Signed: a valid
 * head, every signature valid, a DID the sandbox runs, and from a URL
 * every file as the head names it, so a cut or damaged download is never
 * the app; the sandbox checks it again, fully (keys for did:web/did:plc, the label,
 * downgrades), before it runs. Unsigned: a .wbn from this page's own
 * origin, whose URL becomes its identity; the sandbox checks that too.
 * An answer that isn't the bundle is asked for once more, past the
 * browser's cache, which may have kept it.
 */
export async function loadBundle(src: string | URL | ArrayBuffer | Uint8Array, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<LoadedBundle> {
  if (typeof src !== "string" && !(src instanceof URL)) return checkWhole(src instanceof Uint8Array ? (new Uint8Array(src).buffer as ArrayBuffer) : src.slice(0));
  const url = new URL(src, location.href).href;
  const failed = (why: string) => new EmbedError("fetch-failed", `Could not load ${url}: ${why}`);
  const read = async (init?: RequestInit): Promise<LoadedBundle | { bad: unknown }> => {
    const offline = () => (navigator.onLine === false ? "this device has no network" : undefined);
    const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
    const res = await fetcher(url, { signal, credentials: "omit", ...init }).catch((e: unknown) => {
      if (signal?.aborted) throw e;
      // A fetch that got no answer is a TypeError in every browser; a fetcher of the page's own may say more itself.
      throw failed(e instanceof TypeError ? `${offline() ?? "no answer came that this page may read (the network, its host, or its CORS headers)"} (${e.message}).` : messageOf(e));
    });
    if (!res.ok) throw failed(`${res.status} ${res.statusText}`);
    try {
      const bytes = await res.arrayBuffer().catch((e: unknown) => {
        throw signal?.aborted ? e : failed(`the download broke off${offline() ? `, and ${offline()}` : ""} (${messageOf(e)}).`);
      });
      if (!bytes.byteLength) throw failed("the answer was empty.");
      return await checkWhole(bytes, { url, failed });
    } catch (e) {
      // What it is, and not how it came, is the same the next time.
      if (signal?.aborted || (e instanceof EmbedError && (e.code === "unsigned" || e.code === "bad-identity"))) throw e;
      return { bad: e };
    }
  };
  const first = await read();
  if (!("bad" in first)) return first;
  const again = await read({ cache: "reload" });
  if ("bad" in again) throw again.bad;
  return again;
}

/** A bundle's bytes, checked as loadBundle says. `from`: where they were read, with how to say that they came wrong. */
async function checkWhole(bytes: ArrayBuffer, from?: { url: string; failed: (why: string) => EmbedError }): Promise<LoadedBundle> {
  const url = from?.url;
  const view = new Uint8Array(bytes);
  const hash = await sha256Hex(bytes);
  if (!isSigned(view)) {
    if (!isWebBundle(view)) throw new EmbedError("not-a-bundle", "Not an app bundle (.wbn).");
    if (!url) throw new EmbedError("unsigned", "An unsigned bundle (.wbn) needs an https URL (or http on localhost, *.localhost or 127.0.0.1).");
    const id = copyId(url);
    if (new URL(id).origin !== location.origin) {
      throw new EmbedError("unsigned", `An unsigned bundle must come from this site (${location.origin}). Sign it (alto sign) to embed it from ${new URL(id).origin}.`);
    }
    return { bytes, hash, build: await sha512Hex(view), id, signed: false, ...nameOf(view) };
  }
  let signed;
  try {
    signed = parseSignedBundle(view);
    await verifySignatures(signed);
  } catch (e) {
    if (from && truncated(e)) throw from.failed(`the download was cut (${bytes.byteLength} bytes).`);
    throw new EmbedError("bad-signature", `The bundle's signature does not check out: ${(e as Error).message}`);
  }
  if (from) {
    await checkAllFiles({ read: async (start, end) => view.subarray(start, end) }, { signed, base: signed.app.base }).catch((e: unknown) => {
      throw from.failed(`the download was cut or damaged (${bytes.byteLength} bytes): ${e instanceof Error ? e.message : String(e)}`);
    });
  }
  if (!parseDid(signed.did)) {
    throw new EmbedError("bad-identity", `"${signed.did}" is not a DID Alto runs (did:key, did:web, did:plc).`);
  }
  return { bytes, hash, build: await bytesHash(view), id: signed.did, signed: true, ...nameOf(signed.bundle) };
}

const isRemote = (src: AppSource): src is RemoteSrc => "remote" in src;
const isUrl = (src: AppSource): src is BundleUrl => "url" in src;

/** An app from a URL (`bundle: { remote }`): what alto:remote sends. */
interface RemoteApp {
  remote: true;
  /** Its normalized URL: its id, and what its origin's label hashes. */
  id: string;
  start: string;
  signed: false;
  name: string;
  icon?: undefined;
  permissions?: undefined;
}

function remoteApp(src: RemoteSrc): RemoteApp {
  const base = copyId(src);
  const start = src.start ?? new URL(base).pathname;
  if (!start.startsWith("/")) throw new EmbedError("bad-url", "`start` is a path on the app's server, starting with /.");
  return { remote: true, id: base, start, signed: false, name: new URL(base).host };
}

/** A signed bundle at a URL, read by range (readBundleAt): what the sandbox is sent instead of its bytes. */
interface RangedBundle extends Omit<LoadedBundle, "bytes" | "hash"> {
  url: string;
  /** SHA-256 of its .wbn integrity (build hash), hex: the build the sandbox is pinned to. */
  build: string;
}

/**
 * Where this page keeps what it read of a bundle at a URL: by the URL, or for a URL of one build (`hash` given) by its
 * DID, so each new build's URL takes the last one's place instead of adding one.
 */
const cacheKeyOf = (url: string, src: BundleUrl) => EMBED_CACHE_PREFIX + (src.hash && src.did ? `did:${src.did}@${new URL(url).origin}` : url);

function writeEmbedCache(key: string, read: BundleAt, primaryPath?: string) {
  try {
    const icon = read.icon && read.icon.length <= 32 * 1024 ? read.icon : undefined;
    writeEmbedRecord(key, {
      did: read.did,
      hash: read.hash,
      manifest: read.manifest,
      name: read.name,
      icon,
      ...(primaryPath && primaryPath.startsWith("/") ? { primaryPath } : {}),
    });
  } catch {
    // Storage blocked or full.
  }
}

/**
 * What this page keeps of a bundle it read whole from a URL, once the sandbox stored it: the stored hash, for opening it
 * without the network. `primaryPath` only from a URL of one build, which then opens directly next time.
 */
function writeWholeCache(key: string, b: LoadedBundle, primaryPath?: string) {
  try {
    const icon = b.icon && b.icon.length <= 32 * 1024 ? b.icon : undefined;
    writeEmbedRecord(key, { did: b.id, hash: b.build, manifest: manifestKept(b.permissions, b.release), name: b.name, icon, ...(primaryPath && { primaryPath }), stored: b.hash });
  } catch {
    // Storage blocked or full.
  }
}

function setEmbedPrimaryPath(key: string, primaryPath: string | undefined) {
  const existing = readEmbedCache(key);
  if (!existing) return;
  try {
    writeEmbedRecord(key, { ...existing, primaryPath: primaryPath?.startsWith("/") ? primaryPath : undefined });
  } catch {
    // Storage blocked or full.
  }
}

/**
 * Hosts whose bundles the sandbox couldn't read while this page could (an alto:error with no code, online, and this
 * page's own read of the same URL then whole and the same build), as this page saw it: read whole for a week, not by
 * range first. Chrome keeps a public site's frames, the sandbox's, from a host on a private address, and a range read
 * there costs the head's stream and then the whole bundle. A range read that works clears it; it never stands in the
 * way of the copy the sandbox already holds (an offline open).
 */
const UNREAD_KEY = `${EMBED_CACHE_PREFIX}unread:`;
const UNREAD_MS = 7 * 24 * 60 * 60 * 1000;
function sandboxCantRead(origin: string): boolean {
  try {
    const at = Number(readEmbedKey(UNREAD_KEY + origin));
    const age = Date.now() - at;
    return at > 0 && age >= 0 && age < UNREAD_MS;
  } catch {
    return false;
  }
}
function markUnread(origin: string, unread: boolean) {
  try {
    if (unread) localStorage.setItem(UNREAD_KEY + origin, String(Date.now()));
    else {
      localStorage.removeItem(UNREAD_KEY + origin);
      localStorage.removeItem(`appos:embed:v1:unread:${origin}`); // its name before the Alto rename (readEmbedKey)
    }
  } catch {
    // Storage blocked: tried by range again next time.
  }
}

/**
 * The bundle at `src`, read by range when it can be (a signed bundle at a public https URL), else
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
  // The sandbox reads only https URLs on public hosts: others go whole.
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
    // Sent whole: opened by the hash the sandbox stored it under (alto:open), pinned to its build. No bytes to send: if
    // it no longer holds it, the app is read from its source again (onNeedBundle).
    return cached.stored ? { ...app, bytes: new ArrayBuffer(0), hash: cached.stored } : { ...app, url: url.href };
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
        if (!cached && onHead) void verifyHead(head).then(() => onHead(head.signed.did)).catch(() => {});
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
  if (!parseDid(read.did)) throw new EmbedError("bad-identity", `"${read.did}" is not a DID Alto runs (did:key, did:web, did:plc).`);
  return {
    url: read.url,
    build: read.hash,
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

/** After its page's load, how long the frame waits for the page's first paint (alto:painted) before showing anyway. */
const PAINT_WAIT_MS = 1_500;
/** After its page's load, how long alto.delayShow() holds keep the frame hidden at most. */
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
  const sealed = options.unstable_network === "none";
  /** The sealed address this embed has, for as long as its frame may show the app. */
  let claim: Promise<{ label: string; free: () => void }> | undefined;
  /** The label of the app it is for. */
  let claimedFor: string | undefined;
  const unclaim = () => void claim?.then(({ free }) => free(), () => {});
  const sealedAs = (label: string) => {
    if (claimedFor !== label) {
      // The URL serves another app by now: it gets an address of its own, and the one before is free once its page is gone.
      // Nothing here opens the old app after that: another embed may have its address, and the new one may get none.
      if (claim) {
        bundle = undefined;
        copy = undefined;
        stopChecking?.();
        stopSilent?.();
        frame.clear("about:blank");
        unload();
        unclaim();
      }
      claimedFor = label;
      claim = claimSealed(label);
    }
    return claim!.then((c) => c.label);
  };
  /** The app's DID document, for the boot page a sealed embed has open: read anew for each (openInBoot). */
  let publisher: Awaited<ReturnType<typeof publisherOf>>;
  const published = () => (publisher ? { publisher } : {});
  let cacheKey: string | undefined;
  let checkedSalt: string | undefined;

  let stopSilent: (() => void) | undefined;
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
    stopSilent?.();
    clearTimeout(paintWait);
    options.onPainted?.(app);
  };
  const settle = () => {
    if (!holds.size && (painted || (appLoaded && held))) reveal();
  };
  const fail = (error: unknown) => {
    stopSilent?.();
    clearTimeout(paintWait);
    if (destroyed) return;
    const e = error instanceof EmbedError ? error : new EmbedError("error", error instanceof Error ? error.message : String(error));
    options.onError?.(e);
  };
  /** The frame is pointed elsewhere: the page it had is gone. */
  const unload = () => {
    if (!destroyed) options.onUnload?.();
  };

  // A browser's own voice service hears a sealed app's microphone and sends it on.
  const allowFor = (permissions?: FramePermission[]) => (sealed ? allowOf(permissions).split(";").filter((f) => !/microphone|speech/i.test(f)).join(";") : allowOf(permissions));
  const allowOf = (permissions?: FramePermission[]) => {
    if (typeof options.allow === "string") return options.allow;
    if (options.allow) return options.allow(permissions);
    const extra = frameAllow(permissions, () => false);
    return [...new Set([...ownAllow.split(";").map((f) => f.trim()).filter(Boolean), ...BASE_FRAME_ALLOW, ...extra])].join("; ");
  };

  // Current app & boot state shared across direct-open, alto:empty fallback, and boot.html opens.
  let bundle: LoadedBundle | RangedBundle | RemoteApp | undefined;
  let app: EmbeddedApp | undefined;
  let bootUrl = "";
  let bootKey: string | undefined;
  let bootPermissions: FramePermission[] | undefined;
  let directTarget: { bundleHash: string; primaryPath: string } | undefined;
  type EarlyBootState = { origin: string; did: string; key?: string; permissions?: FramePermission[]; ready: boolean };
  let earlyState: EarlyBootState | undefined;
  let verifiedKey: string | undefined;
  // What the sandbox checks this page's copy of a signed app against, kept here (TrustStore), never on the app's
  // origin: read as the copy is named, sent with every open, and the boot page's answer kept. None: a first install.
  const trustStore = options.trustStore ?? browserTrustStore();
  let trust: Trust = {};
  let trustOrigin = "";
  let trustRead: Promise<unknown> = Promise.resolve();
  const trusted = () => (bundle?.signed ? { trust } : {});
  const keyed = () => (bootKey ? { key: bootKey } : {});
  // Set when the app's DID dropped its keys (checkKeys): the next boot has the sandbox read it again, and refuse it.
  let recheckKeys = false;
  const rechecked = () => (recheckKeys ? { recheck: true } : {});
  // Where the app's page is (alto:location) and where a boot lands: the page's start path, then where a restart was.
  let at: unknown = options.path;
  let landAt: unknown = options.path;
  const landing = () => (typeof landAt === "string" ? { path: landAt } : {});
  let bootingSource = false;

  // The boot page (or a direct open) has bootTimeoutMs of this page's time in view to answer, and is loaded again
  // (bootTries in all) before it counts as not answering: a phone's page stops in the background, its frames with it.
  const timeoutMs = options.bootTimeoutMs ?? READY_TIMEOUT_MS;
  const bootTries = Math.max(1, options.bootTries ?? 1);
  let tries = 1;
  let bootOpen = false;
  /** This page's own Content-Security-Policy blocked the frame: said once, at once, and nothing is waited for. */
  let blocked = false;
  const onBlocked = (e: SecurityPolicyViolationEvent) => {
    if (blocked || destroyed || e.disposition !== "enforce" || !/^(?:frame|child|default)-src/.test(e.effectiveDirective)) return;
    if (!frame.origin || !URL.canParse(e.blockedURI) || new URL(e.blockedURI).origin !== frame.origin) return;
    blocked = true;
    fail(new EmbedError("no-sandbox", `This page's Content-Security-Policy doesn't let it frame the app. Add ${frameSource(options.sandbox)} to its frame-src.`));
  };
  document.addEventListener("securitypolicyviolation", onBlocked);
  const armSilent = (origin: string) => {
    stopSilent?.();
    if (blocked) return;
    // A sandbox that refuses to be framed (frame-ancestors) or is down never says so.
    stopSilent = watchBoot(timeoutMs, () => {
      if (destroyed) return;
      if (bootOpen && tries < bootTries && bootUrl) {
        tries++;
        unload();
        openBoot(bootUrl, bundle?.permissions ?? bootPermissions);
        return armSilent(origin);
      }
      fail(new EmbedError("no-sandbox", `The sandbox at ${origin} did not answer${tries > 1 ? ` (${tries} tries)` : ""}. Check that it is reachable and lets ${location.origin} frame it.`));
    });
  };
  /** The allow the frame's last load took: a browser reads it at navigation, so it holds until the next load. */
  let loadedAllow = "";
  /** Counts boot pages: what was read for one is never sent to the next. */
  let bootPages = 0;
  const openBoot = (url: string, permissions?: FramePermission[]) => {
    bootOpen = true;
    bootPages++;
    publisher = undefined;
    frame.openBoot(url, { allow: (loadedAllow = allowFor(permissions)) });
  };
  const openDirect = (url: string, permissions?: FramePermission[]) => {
    bootOpen = false;
    frame.openDirect(url, { allow: (loadedAllow = allowFor(permissions)) });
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
      if (sealed) void expireWithdrawn(trustStore, trustOrigin, (signers) => signers.every((key) => next.identity!.signers.includes(key))).catch(() => {});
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
  const sendBundle = () => {
    // A copy opened without the network (openBundle's offline) that the sandbox no longer holds: there is nothing to
    // send. This page's record of it goes, and the app is read from its source, which works by now or says why not.
    if (bundle && "bytes" in bundle && !bundle.bytes.byteLength && cacheKey) {
      dropEmbedRecord(cacheKey);
      bundle = undefined;
      void bootFromSource().catch((e) => {
        if (!abort.signal.aborted) fail(e);
      });
      return;
    }
    void trustReady().then(sendBundleNow);
  };
  const sendBundleNow = () => {
    if (!bundle || !("bytes" in bundle)) return;
    const bytes = bundle.bytes.slice(0);
    if (bundle.signed) frame.post({ type: "alto:load", bundle: bytes, trust, ...published(), ...keyed(), ...landing() }, [bytes]);
    else frame.post({ type: "alto:load-url", bundle: bytes, url: bundle.id, ...landing() }, [bytes]);
  };

  const openInBoot = async () => {
    const page = bootPages;
    await trustReady();
    if (sealed && bundle?.signed) {
      // The publisher's list as it is now: it may have dropped a key since the app opened. One that can't be read goes as
      // that, and the sandbox then goes by the record it is sent, as it does where it reads the document itself.
      const { id } = bundle;
      const { origin } = frame;
      const read = await publisherOf(id).catch(() => undefined);
      if (read) await expireWithdrawn(trustStore, origin, unlisted(id, read)).catch(() => {});
      // This page's record as it is kept now: another embed, or another tab, may have seen a key withdrawn meanwhile.
      const kept = await readTrust(trustStore, origin);
      if (destroyed || page !== bootPages) return;
      publisher = read;
      trust = kept;
    }
    openInBootNow();
  };
  const openInBootNow = () => {
    if (!bundle) return;
    if ("remote" in bundle) {
      frame.post({ type: "alto:remote", url: bundle.id, start: bundle.start, ...landing() });
      return;
    }
    if ("bytes" in bundle) {
      // `bundleHash` pins the build: `hash` is only the label the copy keeps it under, which the app's code can write.
      frame.post({ type: "alto:open", hash: bundle.hash, bundleHash: bundle.build, ...trusted(), ...published(), ...keyed(), ...rechecked(), ...landing() });
      return;
    }
    // As Alto opens an app its host serves: pinned to the build this page read.
    frame.post({ type: "alto:load-range", url: bundle.url, did: bundle.id, hash: bundle.build, trust, ...keyed(), ...rechecked(), ...landing() });
  };

  const frame = createSandboxFrame(iframe, {
    colorScheme: options.colorScheme ?? "system",
    openExternal: options.openExternal,
    // An address can carry anything the app puts in it.
    ...(sealed && { flags: SEALED_FLAGS, refuseOpen: () => ({ error: "unavailable", message: "This site keeps this app to itself, so it can't open links." }) }),
    onBootReady: () => {
      stopSilent?.();
      if (bundle) void openInBoot();
      else if (earlyState) {
        earlyState.ready = true;
        // Start the publisher DID lookup while openBundle finishes streaming (the worker registers on alto:open/load).
        frame.post({ type: "alto:prepare", did: earlyState.did, ...(earlyState.key ? { key: earlyState.key } : {}) });
      }
    },
    onNeedBundle: () => sendBundle(),
    onPageLeft: unload,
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
        void confirmTrust(bundle.id, trust, answered).then((confirmed) => {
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
        // A whole one from a URL that can change: its stored hash only, for an open without the network.
        else if (bundle.signed) writeWholeCache(cacheKey, bundle, pinned?.hash === bundle.build ? data.primaryPath : undefined);
      }
    },
    onBootError: (d) => {
      stopSilent?.();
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
            // alto:open first: the copy the sandbox verified and stored on an earlier visit opens as it is.
            void openInBoot();
          })
          .catch((e) => {
            if (!abort.signal.aborted) fail(e);
          });
        return;
      }
      fail(new EmbedError(typeof d.code === "string" ? d.code : "sandbox", String(d.message ?? "The sandbox refused the app.")));
    },
    onEmpty: () => {
      // Direct open found nothing stored (or Firefox, whose ancestorOrigins doesn't name this page), or the browser came back
      // to the boot page: clear cached primaryPath and boot normally.
      resetReveal();
      directTarget = undefined;
      if (cacheKey) setEmbedPrimaryPath(cacheKey, undefined);
      if (!bootingSource) {
        void bootFromSource().catch((e) => {
          if (!abort.signal.aborted) fail(e);
        });
      }
    },
    onStuck: ({ code, message }) => {
      stopSilent?.();
      fail(new EmbedError(code, String(message)));
    },
    onAppLoad: () => {
      stopSilent?.();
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
        case "alto:painted":
          stopSilent?.();
          painted = true;
          settle();
          return;
        case "alto:hold":
          if (!shown && typeof data.hold === "string") {
            holds.add(data.hold);
            held = true;
          }
          return;
        case "alto:release":
          if (typeof data.hold === "string" && holds.delete(data.hold)) settle();
          return;
        case "alto:location":
          // The page's first word. Told that its frame is out of sight, where a browser may report no paint, it says itself
          // when it can be shown: in a frame this page hides, at its load. In <AltoApp>'s, inert until it is shown, once it has
          // something to show (there "Loading…" stands meanwhile), unless the frame has no layout to look for that in.
          if (!shown && (iframe.inert || iframe.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false)) {
            frame.post({ type: "alto:unseen", load: !iframe.inert || iframe.checkVisibility?.() === false });
          }
          at = data.path;
          if (typeof data.path === "string" && data.path.startsWith("/")) options.onLocation?.(data.path);
          return;
        case "alto:restart":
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
        // A sealed one's address is claimed once the app is known for certain.
        if (sealed) return;
        const early = await copyOf(did, options.sandbox, checkedSalt).catch(() => undefined);
        if (!reading || stale() || !early || earlyState?.did === did) return;
        earlyState = { origin: early.origin, did, key: early.key, permissions, ready: false };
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
      // A late alto:ready opens whatever is in bundle. Keep the candidate private until its DID and origin are checked.
      if (sealed && isRemote(src)) throw new EmbedError("bad-url", "An app from a URL needs its server, so unstable_network can't be \"none\" for it.");
      const candidate = await (sealed && !isRemote(src) ? loadBundle(isUrl(src) ? src.url : src.bytes, abort.signal, fetcher) : openBundle(src, abort.signal, fetcher, startEarly, cached, cacheKey)).finally(() => {
        reading = false;
      });
      if (stale()) return;
      if (!matchesDid(candidate.id)) throw new EmbedError("wrong-app", `This bundle is ${candidate.id}, not ${wantDid}.`);
      if (pinned?.hash && "build" in candidate && candidate.build !== pinned.hash) throw new EmbedError("wrong-build", `This bundle is another build than ${pinned.hash.slice(0, 12)}….`);
      // Only a signed app takes the salt (takesSalt, which copyOf applies).
      const salt = checkedSalt;
      const { origin, boot, key } = await copyOf(candidate.id, options.sandbox, salt, sealed ? sealedAs : undefined);
      // Claimed as this embed went.
      if (destroyed) unclaim();
      if (stale()) return;
      bundle = candidate;
      bootUrl = boot;
      bootKey = key;
      copy = { id: bundle.id, salt };
      frame.setOrigin(origin);
      const release = "release" in bundle ? bundle.release : undefined;
      setApp({ id: bundle.id, signed: bundle.signed, name: bundle.name, icon: bundle.icon, ...(release && { release }), origin }, bundle.permissions);
      armSilent(origin);
      const early = earlyState as EarlyBootState | undefined;
      const reusedEarly =
        early !== undefined &&
        early.origin === origin &&
        early.did === bundle.id &&
        // The same allow, not the same declared list: a load that gains no feature reuses the early boot page. The allow
        // that page loaded with, not one worked out now: a permission taken back since must not stay in it.
        loadedAllow === allowFor(bundle.permissions);
      if (reusedEarly) {
        if (early.ready) {
          stopSilent?.();
          void openInBoot();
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
    checkPage(options.sandbox);
    checkedSalt = isRemote(src) ? undefined : checkSalt(options.salt);
    const srcUrl = pinned ? checkUpdateUrl(new URL(pinned.url, location.href).href) : undefined;
    const cachedUrl = typeof srcUrl === "object" ? srcUrl.href : undefined;
    // A sealed one opens from its boot page alone, which looks at the browser first: nothing is kept for a direct open.
    cacheKey = cachedUrl && pinned && !sealed ? cacheKeyOf(cachedUrl, pinned) : undefined;
    const cached = cacheKey ? readEmbedCache(cacheKey) : undefined;
    // A URL of one build opens directly only if that build is the one the sandbox stored.
    if (!sealed && cachedUrl && cached?.primaryPath && matchesDid(cached.did) && (!pinned?.hash || pinned.hash === cached.hash)) {
      const url = cachedUrl;
      // Offline-first direct open: launch immediately from the sandbox's verified local copy (0 network requests),
      // then check the bundle's 64 KiB head in the background so newer builds are picked up on the next open.
      const { origin, boot, key } = await copyOf(cached.did, options.sandbox, checkedSalt);
      if (destroyed) return;
      await trustFor(origin);
      if (destroyed) return;
      if (!canOpenCached(cached.did, trust.identity)) {
        if (!navigator.onLine && trust.identity) throw new EmbedError("publisher-unavailable", PUBLISHER_REQUIRED);
        return bootFromSource();
      }
      bootUrl = boot;
      bootKey = key;
      directTarget = { bundleHash: cached.hash, primaryPath: cached.primaryPath };
      copy = { id: cached.did, salt: checkedSalt };
      frame.setOrigin(origin);
      setApp({ id: cached.did, signed: true, name: cached.name ?? "This app", icon: cached.icon, release: releaseOf(cached.manifest), origin }, cached.manifest.permissions);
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
      frame.post({ type: "alto:navigate", path });
    },
    reboot,
    recheckAllow() {
      // Before the app checked out, its boot compares the early page's allow with the app's when it opens it.
      if (destroyed || !loadedAllow || (!bundle && !directTarget)) return;
      const features = (allow: string) => allow.split(";").map((f) => f.trim()).filter(Boolean);
      const now = new Set(features(allowFor(bundle?.permissions ?? bootPermissions)));
      if (features(loadedAllow).some((f) => !now.has(f))) reboot();
    },
    setColorScheme: (next) => frame.setColorScheme(next),
    async erase() {
      if (!copy) throw new EmbedError("not-ready", "The app hasn't checked out yet: there is no copy to erase.");
      if (cacheKey) setEmbedPrimaryPath(cacheKey, undefined);
      // The app is gone: what it held ends, and a later key change opens nothing in the blank frame.
      stopChecking?.();
      resetReveal();
      unload();
      frame.clear(null);
      loadedAllow = "";
      const { id, salt } = copy;
      if (claim) await eraseSealed((await claim).label, !destroyed, (as) => eraseCopy(id, options.sandbox, salt, as));
      else await eraseCopy(id, options.sandbox, salt);
    },
    destroy() {
      destroyed = true;
      stopChecking?.();
      stopSilent?.();
      clearTimeout(paintWait);
      document.removeEventListener("securitypolicyviolation", onBlocked);
      abort.abort();
      frame.clear(null);
      frame.dispose();
      // Only after frame.clear took the frame out of the page: the address is then nobody's, and free for the next.
      unclaim();
      iframe.allow = ownAllow;
    },
  };
}
