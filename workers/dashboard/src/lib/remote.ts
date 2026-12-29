// Apps from a URL: a server that serves a web app's frontend with a Web App
// Manifest. The app runs in the same sandbox as bundles, on
// <label>.apps.auiusercontent.com with label = labelIn(its normalized URL, the
// page's origin) (AUI-856, workers/sandbox/src/frame-policy.md); its identity is
// that URL, shown as "Hosted by <host>". There is no
// signature: its sandbox origin's service worker serves whatever that server
// serves now, read straight from it in the browser (AUI-889: no proxy), so the
// server must send REMOTE_CORS_HEADER on every file, as must its manifest and icon.
import { isPlatformHost, isPublicHost } from "../../../../packages/app-bundle/src/swbn/identity.ts";

/** The header an app's server must send for Alto to read it (AUI-889: no proxy). */
export const REMOTE_CORS_HEADER = "Access-Control-Allow-Origin: *";

/**
 * The identity of an app at `raw`: https on 443, a public host that isn't
 * Alto's own, no credentials, query or fragment; the path is a folder (a
 * last segment with a dot is a file and is dropped; one without gets a "/").
 * `devOrigins` (local runs only) also allows those http origins.
 * Returns the normalized URL, or why it can't be one.
 */
export function normalizeAppUrl(raw: unknown, devOrigins: readonly string[] = []): string | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Enter a URL." };
  if (raw.length > 2048) return { error: "The URL is too long." };
  let url: URL;
  try {
    url = new URL(raw.trim().includes("://") ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return { error: "That is not a URL." };
  }
  // Chrome's URL() takes a host with a space and percent-encodes it; that is not an address a person meant. A space in
  // the path is fine: it is encoded as %20.
  if (url.hostname.includes("%")) return { error: "That is not a URL." };
  if (url.username || url.password) return { error: "No credentials in app URLs." };
  const dev = devOrigins.includes(url.origin);
  if (!dev) {
    if (url.protocol !== "https:") return { error: "Apps from a URL must use https." };
    if (url.port !== "") return { error: "Apps from a URL must use the standard https port." };
    if (!isPublicHost(url.hostname)) return { error: `${url.hostname} is not a public host.` };
    if (isPlatformHost(url.hostname)) return { error: "That is an Alto address, not an app." };
  }
  let path = url.pathname;
  const last = path.slice(path.lastIndexOf("/") + 1);
  if (last.includes(".")) path = path.slice(0, path.length - last.length);
  else if (!path.endsWith("/")) path += "/";
  return `${url.origin}${path}`;
}

/** "Hosted by example.com": who an app from a URL is by. */
export function hostedBy(base: string): string {
  try {
    return `Hosted by ${new URL(base).host}`;
  } catch {
    return "Hosted on the web";
  }
}

/** True if `target` is on the app's own server (Alto reads nothing else for it). */
export function onAppServer(base: string, target: URL): boolean {
  return new URL(base).origin === target.origin;
}

/**
 * A GET of `url` on the app's server at `base`, in the browser: CORS, no cookies, no referrer, and not off that server
 * (a redirect elsewhere is refused). Alto reads the app's manifest with it (remote-apps.ts), and the app's service
 * worker each of its files (workers/sandbox/src/sw.ts). Rejects with a message that says what is wrong.
 */
export async function fetchOnAppServer(base: string, url: URL, accept?: string): Promise<Response> {
  const res = await fetch(url.href, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", ...(accept ? { headers: { accept } } : {}) }).catch(() => {
    throw new Error(`Couldn't read ${url.href}. You may be offline or the server is down. If not, the app's server must send ${REMOTE_CORS_HEADER}.`);
  });
  if (!onAppServer(base, new URL(res.url || url.href))) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`${url.href} redirects off the app's server.`);
  }
  return res;
}
