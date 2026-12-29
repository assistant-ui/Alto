// alto.openExternal(url): the shell opens a web page for an app, as a new top-level page with no opener.
//
// An app's frame is sandboxed. A popup it opens inherits that sandbox, and browsers refuse to show a page
// that sends Cross-Origin-Opener-Policy in a sandboxed popup ("Navigation was blocked by
// Cross-Origin-Opener-Policy" in Safari). Sign-in pages do (claude.ai sends same-origin). The shell isn't
// sandboxed, so it opens the page instead, synchronously in its message handler, where the tap that sent
// the request still counts as a user gesture.

/**
 * The URL to open: https, or http on a loopback host, with no name or password in front of its host. Anything else (javascript:, data:, blob:, file:) is refused, and
 * so is the shell's own origin: an app sending the person to Alto's pages (an install link, say) would be Alto
 * acting on the app's word. Alto's shell opens those a link may go to all the same (shell-paths.ts linkedPage). In an
 * embed the shell is the host site, and its pages are refused too.
 */
export function externalUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 8192) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.origin === globalThis.location?.origin) return undefined;
  // https://alto-os.com@evil.example reads like Alto's, and goes elsewhere.
  if (url.username || url.password) return undefined;
  if (url.protocol === "https:") return url.href;
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return url.href;
  return undefined;
}

/** Opens `url` as a fresh top-level page: no opener, no referrer. Returns false when the URL was refused. */
export function openExternal(value: unknown): boolean {
  const url = externalUrl(value);
  if (!url) return false;
  openPage(url);
  return true;
}

export const openPage = (url: string): void => void window.open(url, "_blank", "noopener,noreferrer");
