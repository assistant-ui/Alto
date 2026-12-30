// No page is trusted (AUI-856): every page that frames an app (Alto, nomOS, any https site, http on localhost or
// 127.0.0.1, another app) gets the same protocol for its own copy of the app, on the origin made for it
// (frame-policy.ts).

/** The hosts a page may be on over http, for dev: a site there may frame apps (frame-policy.ts). */
export const LOCAL_HTTP_HOSTS = ["localhost", "127.0.0.1"];

// CSP sources for embedding sites (frame-policy.ts has the full rule).
export const EMBEDDER_SOURCES = ["https:", ...LOCAL_HTTP_HOSTS.map((host) => `http://${host}:*`)];

// Paths under this prefix belong to the sandbox itself and are never
// answered from a bundle.
export const RESERVED_PREFIX = "/__alto/";

/** The service worker's script (sw.ts). */
export const SW_PATH = `${RESERVED_PREFIX}sw.js`;

// Keep the names from before the Alto rename so existing copies still open offline.
export const FILES_CACHE = "appos-files";
export const SCRIPTS_CACHE = "appos-scripts";
export const BOOT_CACHE = "appos-boot";
export const COMPANION_CACHE = "appos-companion";
export const META_COPY = "appos-meta";
export const WORKER_CACHES = [FILES_CACHE, SCRIPTS_CACHE, BOOT_CACHE, COMPANION_CACHE, META_COPY];

/**
 * The service worker's script before the Alto rename (Dec 18): browsers that opened an app before it keep the worker
 * registered here, which serves the new boot and open paths as app pages. worker.ts answers it with RETIRE_SW.
 */
export const OLD_SW_PATH = "/__appos/sw.js";

/** The boot page (boot.ts). */
export const BOOT_PATH = `${RESERVED_PREFIX}boot.html`;

/**
 * What the boot page can read, in its alto:ready. Raise it when the boot page learns to read something an older one
 * can't (a bundle format): a service worker serves the boot page from its cache first, so an origin unopened since the
 * change runs the old page once, which then refuses a good build. The frame opens it again on a fresh page, in one
 * place: staleBootPage, which createSandboxFrame (every app frame, Alto's and
 * @alto-os/shell's) and hiddenBootFrame (the frames that stage and erase copies) follow.
 */
// 2: manifests name Alto's fields "alto" (swbn/platform-key.ts); a page from before reads only "appos".
// 3: salted copy keys arrive in postMessage (`key`) instead of the URL fragment.
export const BOOT_VERSION = 3;

/**
 * Erasing a page's copy of an app without its boot page (src/erase-page.ts): the service worker never answers it, so a
 * copy that can't boot can still be removed.
 */
export const ERASE_PATH = `${RESERVED_PREFIX}erase.html`;

/** The boot page's inline script hash, for its CSP (worker.ts). */
export const BOOT_HASH_PATH = `${RESERVED_PREFIX}boot-hash.txt`;

/** A direct open of a stored app's page, which the service worker serves (sw.ts; the shell's directOpenUrl). */
export const OPEN_PATH = `${RESERVED_PREFIX}open`;

/** The sandbox's built scripts (the "no app here" page's, companion.ts's). */
export const ASSETS_PREFIX = `${RESERVED_PREFIX}assets/`;

/** alto-ui's fonts (vite.config.ts). */
export const FONTS_PREFIX = `${RESERVED_PREFIX}fonts/`;

/**
 * An app's proof of its own origin, on a salted one (identity.ts labelInChain): `{ did, chain }` as JSON, which anyone
 * can check against the app's origin (provesOrigin), or 404 on any other kind. The service worker answers it (sw.ts).
 */
export const PROOF_PATH = `${RESERVED_PREFIX}proof`;

/** The sessionStorage key of this origin's frame token (boot.ts markFrame, inject.ts). */
export const FRAME_TOKEN_KEY = "appos:frame-token"; // stored under its name from before the Alto rename, so it stays

/** Answered with Clear-Site-Data, for a page of the same origin only (api.ts): erasing an origin whole (erase.ts). */
export const CLEAR_PATH = `${RESERVED_PREFIX}clear`;

/** Always 404 (api.ts): where a download goes whose file the app couldn't give (downloads.ts). */
export const NOT_SAVED_PATH = `${RESERVED_PREFIX}not-saved`;

/** `<this><id>`: a file a page of the app saves, handed to the service worker for it (downloads.ts give). */
export const HANDED_PREFIX = `${RESERVED_PREFIX}handed/`;

/** Answered with 204 No Content (api.ts): warms the subframe H2 socket pool on appos-keep without committing a document. */
export const WARM_PATH = `${RESERVED_PREFIX}warm`;

// Hosts under which every app has its own origin, `<label>.<suffix>`. The
// label names the app's identity; on any other host (such as a shared dev
// port) the sandbox refuses to install apps.
export const APP_HOST_SUFFIXES = ["apps.auiusercontent.com", "localhost"];

/**
 * The label of the origin where an Alto install keeps a copy of its salt (workers/dashboard/src/runtime/sandbox/origins.ts). Never an app's: app
 * labels are 52 base32 characters, with no hyphen.
 */
export const KEEP_LABEL = "appos-keep"; // a host name from before the Alto rename: it stays, as the others do

/** Whether a label is an app's: 52 base32 characters (identity.ts labelIn), never the keep or a companion origin's. */
export const isAppLabel = (label: string | undefined) => !!label && /^[a-z2-7]{52}$/.test(label);

/** The page on an app's copy on its old DID's origin that hands its data to the new DID's copy (carry.ts, AUI-1063). */
export const CARRY_PATH = `${RESERVED_PREFIX}carry.html`;

/**
 * `origin` with its app label swapped for `label`: the same page's copy of another app (carry.ts), or undefined when
 * `origin` isn't an app's.
 */
export function withLabel(origin: string, label: string): string | undefined {
  const m = /^(https?:\/\/)([a-z2-7]{52})\.([a-z0-9.-]+?)(:\d+)?$/.exec(origin);
  if (!m || !APP_HOST_SUFFIXES.includes(m[3]) || !isAppLabel(label)) return undefined;
  return `${m[1]}${label}.${m[3]}${m[4] ?? ""}`;
}

/** A CSP source for every app origin beside `origin` (`https://*.apps.auiusercontent.com`), or undefined. */
export function appOriginsSource(origin: string): string | undefined {
  const m = /^(https?:\/\/)[a-z2-7]{52}\.([a-z0-9.-]+?)(:\d+)?$/.exec(origin);
  return m && APP_HOST_SUFFIXES.includes(m[2]) ? `${m[1]}*.${m[2]}${m[3] ?? ""}` : undefined;
}

/** The app host suffix `hostname` is under. */
export const originSuffix = (hostname: string) => APP_HOST_SUFFIXES.find((suffix) => hostname.toLowerCase().endsWith(`.${suffix}`));

function hostLabel(hostname: string): string | undefined {
  const suffix = originSuffix(hostname);
  const label = suffix && hostname.toLowerCase().slice(0, -suffix.length - 1);
  return label && !label.includes(".") ? label : undefined;
}

/** This origin's app label, or undefined if it is not a per-app origin. A sealed copy's is the app's own, without the ending. */
export function originLabel(hostname: string): string | undefined {
  const label = hostLabel(hostname);
  return label && (SEALED_LABEL.exec(label)?.[1] ?? label);
}

/**
 * A sealed copy's label (sealed.ts): the app's, `-sealed`, and a digit where the page has more than one open at once, as no two
 * share an address. The hyphen keeps it from ever being an app's label itself, as a companion's does.
 */
const SEALED_LABEL = /^([a-z2-7]{52})-sealed[1-9]?$/;
export const sealedLabel = (label: string, nth: number) => `${label}-sealed${nth || ""}`;
/** Whether an app on `hostname` reaches no server. */
export const sealedHost = (hostname: string) => SEALED_LABEL.test(hostLabel(hostname) ?? "");
/** A sealed frame's sandbox flags, on the frame and in its pages' policy: no window of its own to open. */
export const SEALED_FLAGS = "allow-scripts allow-same-origin allow-forms allow-downloads";

/** The worker a sealed boot page asks whether it gets out (sealed.ts PROBE). */
export const PROBE_PATH = `${RESERVED_PREFIX}probe.js`;

// An app's companion origin, `<label>-companion.<suffix>` beside the app's
// `<label>.<suffix>`, runs code the app hosts but doesn't trust (VS Code's
// extensions). Its service worker serves the app's verified bundle, read-only,
// for its own URLs and the app's; it has storage of its own and no shell, and
// its pages open only in a frame of the app (companion.ts). The hyphen keeps
// it from ever being an app's label (identity.ts).

/** The page the app's companion origin asks for the app's bundle (sw.ts, inject.ts). */
export const COMPANION_PATH = `${RESERVED_PREFIX}companion`;

/** The script a companion origin's service worker puts in its pages (inject.ts's companionRelay). */
export const COMPANION_RELAY = `${RESERVED_PREFIX}companion-relay.js`;

/** The query parameter on a companion navigation that companion.ts let through (sw.ts). */
export const COMPANION_PARAM = "alto-companion";

/**
 * The companion origin of an app's origin, or the app origin of a companion origin (`toApp`), or undefined: a label of
 * 52 base32 characters (a page's copy of an app, identity.ts), then `-companion` for a companion, under one of `suffixes`.
 * Self-contained (no imports, no outer names): the Code app's extension host page runs a copy
 * (apps/code/vite.config.ts).
 */
export function companionPair(origin: string, suffixes: readonly string[], toApp: boolean): string | undefined {
  const m = /^(https?:\/\/)([a-z2-7]{52})(-companion)?\.([a-z0-9.-]+?)(:\d+)?$/.exec(origin);
  if (!m || !suffixes.includes(m[4]) || toApp !== !!m[3]) return undefined;
  return `${m[1]}${m[2]}${toApp ? "" : "-companion"}.${m[4]}${m[5] ?? ""}`;
}

/** The companion origin of an app's origin. */
export const companionOrigin = (origin: string) => companionPair(origin, APP_HOST_SUFFIXES, false);

/** The app origin a companion origin belongs to, or undefined if `origin` isn't one. */
export const companionApp = (origin: string) => companionPair(origin, APP_HOST_SUFFIXES, true);

/**
 * The Web Lock a boot page holds (shared) for as long as it lives, so a carry (carry.ts) knows of one that is opening an
 * app here for the first time: no service worker counts its pages yet.
 */
export const BOOT_LOCK = "alto:boot";
