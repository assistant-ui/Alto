// No page is trusted (AUI-856): every page that frames an app (appOS, nomOS, any https site, http on localhost or
// 127.0.0.1, another app) gets the same protocol for its own copy of the app, on the origin made for it
// (frame-policy.ts).

/** The hosts a page may be on over http, for dev: a site there may frame apps (frame-policy.ts). */
export const LOCAL_HTTP_HOSTS = ["localhost", "127.0.0.1"];

// CSP sources for embedding sites (frame-policy.ts has the full rule).
export const EMBEDDER_SOURCES = ["https:", ...LOCAL_HTTP_HOSTS.map((host) => `http://${host}:*`)];

// Paths under this prefix belong to the sandbox itself and are never
// answered from a bundle.
export const RESERVED_PREFIX = "/__appos/";

/** The service worker's script (sw.ts). */
export const SW_PATH = `${RESERVED_PREFIX}sw.js`;

/** The boot page (boot.ts). */
export const BOOT_PATH = `${RESERVED_PREFIX}boot.html`;

/**
 * What the boot page can read, in its appos:ready. Raise it when the boot page learns to read something an older one
 * can't (a bundle format): a service worker serves the boot page from its cache first, so an origin unopened since the
 * change runs the old page once, which then refuses a good build (the shell opens it again on a fresh page).
 */
export const BOOT_VERSION = 1;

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

/** appos-ui's fonts (vite.config.ts). */
export const FONTS_PREFIX = `${RESERVED_PREFIX}fonts/`;

/**
 * An app's proof of its own origin, on a salted one (identity.ts labelInChain): `{ did, chain }` as JSON, which anyone
 * can check against the app's origin (provesOrigin), or 404 on any other kind. The service worker answers it (sw.ts).
 */
export const PROOF_PATH = `${RESERVED_PREFIX}proof`;

/** The old same-origin cloud path. Nothing serves it: a URL an app fetches never reaches a backend. */
export const CLOUD_PREFIX = `${RESERVED_PREFIX}cloud/`;

/** The sessionStorage key of this origin's frame token (boot.ts markFrame, inject.ts). */
export const FRAME_TOKEN_KEY = "appos:frame-token";

/** Answered with Clear-Site-Data, for a page of the same origin only (api.ts): erasing an origin whole (erase.ts). */
export const CLEAR_PATH = `${RESERVED_PREFIX}clear`;

/** Answered with 204 No Content (api.ts): warms the subframe H2 socket pool on appos-keep without committing a document. */
export const WARM_PATH = `${RESERVED_PREFIX}warm`;

// Hosts under which every app has its own origin, `<label>.<suffix>`. The
// label names the app's identity; on any other host (such as a shared dev
// port) the sandbox refuses to install apps.
export const APP_HOST_SUFFIXES = ["apps.auiusercontent.com", "localhost"];

/**
 * The label of the origin where an appOS install keeps a copy of its salt (workers/dashboard/src/lib/origins.ts). Never an app's: app
 * labels are 52 base32 characters, with no hyphen.
 */
export const KEEP_LABEL = "appos-keep";

/** Whether a label is an app's: 52 base32 characters (identity.ts labelIn), never the keep or a companion origin's. */
export const isAppLabel = (label: string | undefined) => !!label && /^[a-z2-7]{52}$/.test(label);

/**
 * The page on an app's old origin that hands its data to the new one (move.ts): until AUI-941 a copy's label was the
 * first 26 characters of the hash whose 52 it is now, so the old origin of `<label>.<suffix>` is
 * `<label's first 26>.<suffix>`. Remove with move.ts.
 */
export const MOVE_PATH = `${RESERVED_PREFIX}move.html`;

/** The origin an app's origin was before AUI-941 (MOVE_PATH), or undefined for any other origin. */
export function movedFrom(origin: string): string | undefined {
  const m = /^(https?:\/\/)([a-z2-7]{52})\.([a-z0-9.-]+?)(:\d+)?$/.exec(origin);
  if (!m || !APP_HOST_SUFFIXES.includes(m[3])) return undefined;
  return `${m[1]}${m[2].slice(0, 26)}.${m[3]}${m[4] ?? ""}`;
}

/** This origin's app label, or undefined if it is not a per-app origin. */
export function originLabel(hostname: string): string | undefined {
  const host = hostname.toLowerCase();
  for (const suffix of APP_HOST_SUFFIXES) {
    if (!host.endsWith(`.${suffix}`)) continue;
    const label = host.slice(0, -suffix.length - 1);
    if (label && !label.includes(".")) return label;
  }
  return undefined;
}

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
export const COMPANION_PARAM = "appos-companion";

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
 * appOS's auth proxy (src/auth-proxy.ts): the page an app frames to sign in to its developer's own service, on one
 * fixed origin a developer's sign-in page trusts, `appos-auth.<suffix>`. The hyphen keeps it from ever being an app's.
 */
export const AUTH_LABEL = "appos-auth";
export const AUTH_PATH = `${RESERVED_PREFIX}auth.html`;
/** The auth proxy's page as apps frame it: hosted, and on the local sandbox (`pnpm sandbox`). */
export const AUTH_PROXY_URL = `https://${AUTH_LABEL}.apps.auiusercontent.com${AUTH_PATH}`;
export const LOCAL_AUTH_PROXY_URL = `http://${AUTH_LABEL}.localhost:10032${AUTH_PATH}`;
