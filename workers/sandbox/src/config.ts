// No page is trusted (AUI-856): every page that frames an app (appOS, nomOS, any https site, http on localhost or
// 127.0.0.1, another app) gets the same protocol for its own copy of the app, on the origin made for it
// (frame-policy.ts).

// CSP sources for embedding sites (frame-policy.ts has the full rule).
export const EMBEDDER_SOURCES = ["https:", "http://localhost:*", "http://127.0.0.1:*"];

// Paths under this prefix belong to the sandbox itself and are never
// answered from a bundle.
export const RESERVED_PREFIX = "/__appos/";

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
 * labels are 26 base32 characters, with no hyphen.
 */
export const KEEP_LABEL = "appos-keep";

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
 * 26 base32 characters (a page's copy of an app, identity.ts), then `-companion` for a companion, under one of `suffixes`.
 * Self-contained (no imports, no outer names): the Code app's extension host page runs a copy
 * (apps/code/vite.config.ts).
 */
export function companionPair(origin: string, suffixes: readonly string[], toApp: boolean): string | undefined {
  const m = /^(https?:\/\/)([a-z2-7]{26})(-companion)?\.([a-z0-9.-]+?)(:\d+)?$/.exec(origin);
  if (!m || !suffixes.includes(m[4]) || toApp !== !!m[3]) return undefined;
  return `${m[1]}${m[2]}${toApp ? "" : "-companion"}.${m[4]}${m[5] ?? ""}`;
}

/** The companion origin of an app's origin. */
export const companionOrigin = (origin: string, suffixes: readonly string[] = APP_HOST_SUFFIXES) => companionPair(origin, suffixes, false);

/** The app origin a companion origin belongs to, or undefined if `origin` isn't one. */
export const companionApp = (origin: string, suffixes: readonly string[] = APP_HOST_SUFFIXES) => companionPair(origin, suffixes, true);
