// appOS shells: parent origins that get the whole protocol (updates, apps
// from a URL, erase, takeover). Any other https site (or http on
// localhost) may still embed apps with appos-host, with less: see
// frame-policy.ts. Add the production dashboard origin here, then run
// `pnpm sandbox:deploy`.
//
// This list is not what keeps an app's origin safe. The boot page stores and
// the service worker serves only bundles whose signature checks out for the
// origin's own identity (see src/lib/swbn/identity.ts), so a parent can only
// run what the app's key or publisher signed. That is why local test
// dashboards (:10071) are on the list for the deployed sandbox too. What a
// listed parent still gets is the app's console output (the log agent) and
// the chance to frame it.
export const ALLOWED_PARENTS = [
  "http://localhost:10031",
  "http://127.0.0.1:10031",
  "https://mac-mini.taile68139.ts.net:10031",
  // The public demo (wrangler.dashboard.jsonc, pnpm deploy:dashboard).
  "https://appos.assistant-ui.workers.dev",
  // Where appOS's page lives (wrangler.dashboard.jsonc env "app-os").
  "https://app-os.assistant-ui.workers.dev",
  // nomOS, which runs its Life Board as an appOS bundle (life-hub
  // docs/board-actor.md, Phase 3): the web app, also what nomOS.app and the
  // iPhone app load, and its dev server (pnpm dev).
  "https://home.simonfarshid.com",
  "http://localhost:3200",
  "http://127.0.0.1:3200",
  // Test dashboards (APPOS_PORT=10071 pnpm test:e2e).
  "http://localhost:10071",
  "http://127.0.0.1:10071",
  // Extra origins for local test runs on other ports, set at build time
  // (and read from the environment by the local preview server's API):
  // VITE_APPOS_TEST_PARENTS=http://localhost:10041 pnpm sandbox:build
  ...((import.meta.env?.VITE_APPOS_TEST_PARENTS as string | undefined) ??
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
      ?.VITE_APPOS_TEST_PARENTS ??
    "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
];

// CSP sources for embedding sites (frame-policy.ts has the full rule).
export const EMBEDDER_SOURCES = ["https:", "http://localhost:*", "http://127.0.0.1:*"];

// Paths under this prefix belong to the sandbox itself and are never
// answered from a bundle.
export const RESERVED_PREFIX = "/__appos/";

// Hosts under which every app has its own origin, `<label>.<suffix>`. The
// label names the app's identity; on any other host (such as a shared dev
// port) the sandbox refuses to install apps.
export const APP_HOST_SUFFIXES = ["apps.auiusercontent.com", "localhost"];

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
 * 52 base32 characters (an app identity's, identity.ts), then `-companion` for a companion, under one of `suffixes`.
 * Self-contained (no imports, no outer names): the VS Code app's extension host page runs a copy
 * (apps/vscode/vite.config.ts).
 */
export function companionPair(origin: string, suffixes: readonly string[], toApp: boolean): string | undefined {
  const m = /^(https?:\/\/)([a-z2-7]{52})(-companion)?\.([a-z0-9.-]+?)(:\d+)?$/.exec(origin);
  if (!m || !suffixes.includes(m[4]) || toApp !== !!m[3]) return undefined;
  return `${m[1]}${m[2]}${toApp ? "" : "-companion"}.${m[4]}${m[5] ?? ""}`;
}

/** The companion origin of an app's origin. */
export const companionOrigin = (origin: string, suffixes: readonly string[] = APP_HOST_SUFFIXES) => companionPair(origin, suffixes, false);

/** The app origin a companion origin belongs to, or undefined if `origin` isn't one. */
export const companionApp = (origin: string, suffixes: readonly string[] = APP_HOST_SUFFIXES) => companionPair(origin, suffixes, true);
