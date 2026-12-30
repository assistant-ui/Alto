import aui from "./aui.json";
import { isStorePath, normalize, STORE_ONLY_DIRS } from "../store";
import type { Env } from "./env";
import { isPageLoad } from "./request";

/**
 * The shell's origins in production, each its own origin client at accounts: aui.json's (the Worker appos) and
 * alto-os.com (the Worker alto). Both run the same build; each origin's sign-in is its own (host-only cookies), and the cloud takes either's tokens (AUI_AUDIENCE).
 */
export const ALTO_ORIGIN = "https://alto-os.com";
export const ALTO_ORIGINS: readonly string[] = [ALTO_ORIGIN, aui.origin];
/** The origin client that serves `request`: alto-os.com's on that host, aui.json's everywhere else. */
export const clientOriginOf = (request: Request) => (new URL(request.url).origin === ALTO_ORIGIN ? ALTO_ORIGIN : aui.origin);

/**
 * What stays on the old origin once the shell moved (ALTO_MOVED_TO): everything programs and other sites reach by
 * its address, which nothing can move. Its APIs and sign-in (accounts' callback, apps' provider callbacks at /dbcr),
 * its OAuth issuer and consent page, DBAT's broker, Mint's, and the ways back a sign-in started here comes to
 * (/accounts, /settings/atproto, /settings/connections: the shell's routes for them). The DID documents and update
 * feeds under /apps/ stay too, as programs' fetches and store files; /apps/<id> page loads are an open app's tab,
 * which moves.
 */
const STAYS = ["/api/", "/dbcr/", "/dbat/", "/oauth/", "/.well-known/", "/mint/", "/accounts", "/settings/atproto", "/settings/connections"];

/** The address of a store-only app's folder itself (/apps/board): no file of the store, and a page like any other app's. */
const isStoreFolder = (pathname: string) => STORE_ONLY_DIRS.has(/^\/apps\/([^/]+)\/?$/.exec(normalize(pathname))?.[1] ?? "");

/**
 * A page load of the shell on an origin it moved from: a 301 to the same page at ALTO_MOVED_TO (alto-os.com since
 * Dec 17: Simon, AUI-1052, "should go away", and the browser data people had there is dropped). An installed app (PWA)
 * of the old origin opens the new one as a page out of its scope; people install it again from there.
 */
export function movedTo(request: Request, env: Env): Response | undefined {
  const to = env.ALTO_MOVED_TO;
  const url = new URL(request.url);
  if (!to || url.origin === to || !isPageLoad(request) || (isStorePath(url.pathname) && !isStoreFolder(url.pathname))) return undefined;
  if (STAYS.some((p) => url.pathname === p.replace(/\/$/, "") || url.pathname.startsWith(p))) return undefined;
  return new Response(null, { status: 301, headers: { Location: `${to}${url.pathname}${url.search}` } });
}

/** App origins. */
export const APPS_SRC = "https://*.apps.auiusercontent.com";

/** The web shims apps run on, `{key}` for the label (ALTO_SANDBOXES). */
export const sandboxesOf = (env: Env) => (env.ALTO_SANDBOXES ?? "https://{key}.apps.auiusercontent.com").split(",").map((t) => t.trim()).filter(Boolean);
