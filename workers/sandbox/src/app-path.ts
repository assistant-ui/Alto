// The one check of "a page on the app's own origin": a path an app's page or a URL gives (untrusted), before anything
// goes there or shows it. Every copy imports it: the boot page's landing (boot.ts), the sandbox's script on every app
// page for alto:navigate (inject.ts, which stringifies it), and the shell's URL (workers/dashboard/src/shell/tabs/navigation/location.ts).
import { RESERVED_PREFIX } from "./config.ts";

/**
 * `raw` as a path on the app's own origin ("/a?b#c"), parsed and normalized as a browser would ("/a/../b" is "/b",
 * a backslash is a slash, spaces and quotes percent-encoded), or undefined: not a string, not a path ("//host",
 * "/\host", also once normalized; a URL, javascript:), the sandbox's own /__alto/, or longer than 2,048 characters before or after.
 */
export const appPath = (raw: unknown): string | undefined => checkAppPath(raw, RESERVED_PREFIX);

/** appPath with the sandbox's reserved prefix given: free of anything outside its body, so inject.ts can pass it into the page as source. */
export function checkAppPath(raw: unknown, reserved: string): string | undefined {
  const max = 2048;
  const base = "https://app.invalid";
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > max) return undefined;
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return undefined;
  }
  if (url.origin !== base || url.pathname.startsWith(reserved)) return undefined;
  const path = url.pathname + url.search + url.hash;
  // "/a/..//host" is a path here, but its normalized form "//host" would be read as another host.
  return path.length <= max && !path.startsWith("//") ? path : undefined;
}
