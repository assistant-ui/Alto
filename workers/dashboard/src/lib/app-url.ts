// An open file's URL in the shell: /apps/<file id>, then the page its app is on, so the address bar shows that page
// (Bakeoff's run 3: /apps/<id>/runs/3) and a copied link, a reload or back and forward land on it. The app's root is the file's own URL, /apps/<id>, which also means "the file, on whatever page it
// shows". A cloud file shows its own address instead (src/lib/file-addresses.ts). The query is the app's, except `side`,
// the shell's own (src/lib/windows.ts).
//
// The path comes from the app's page (appos:location) or from a URL anyone can write, so both ways it goes through the
// sandbox's one check (workers/sandbox/src/app-path.ts), and appOS's own launch fragments stay out of the address bar.
import { appPath } from "../../../sandbox/src/app-path";
import { fileAddress, tabAt } from "./file-addresses";

const BASE = "https://app.invalid";

/**
 * A path on the app's own origin ("/a?b#c") as appPath takes it (parsed, normalized, percent-encoded, at most 2,048
 * characters, never /__appos/), without appOS's own launch fragments (#appos-data, #appos-actor with a link's key);
 * undefined for anything appPath refuses.
 */
export function cleanAppPath(raw: unknown): string | undefined {
  const path = appPath(raw);
  if (path === undefined) return undefined;
  const at = path.indexOf("#");
  return at >= 0 && path.startsWith("#appos-", at) ? path.slice(0, at) : path;
}

/** `search` with the shell's param `name` set to `value` (undefined: dropped), every other param kept as it was. */
export function withParam(search: string, name: string, value: string | undefined): string {
  const kept = search
    .replace(/^\?/, "")
    .split("&")
    .filter((p) => p && p.split("=")[0] !== name);
  if (value !== undefined) kept.push(`${name}=${encodeURIComponent(value)}`);
  return kept.length ? `?${kept.join("&")}` : "";
}

/** The shell's URL for file `id` on the app's page `path` (a cleaned one), with the shell's `side` param if open. */
export function appUrl(id: string, path: string, side?: string): string {
  const url = new URL(path, BASE);
  // A cloud file: its own address, the page after "/-" (src/lib/file-addresses.ts).
  const address = fileAddress(id);
  const base = address ? `${address}${url.pathname === "/" ? "" : "/-"}` : `/apps/${id}`;
  return `${base}${url.pathname === "/" ? "" : url.pathname}${withParam(url.search, "side", side)}${url.hash}`;
}

/**
 * The app's page a shell URL names (cleaned), or undefined: /apps/<id> alone (the file, on whatever page it shows),
 * not an open file's URL, or a path that doesn't pass cleanAppPath.
 */
export function appPathIn(pathname: string, search: string, hash: string): string | undefined {
  const at = tabAt(pathname);
  if (!at) return undefined;
  const rest = withParam(search, "side", undefined);
  if (!at.page && !rest && !hash) return undefined;
  return cleanAppPath(`${at.page ?? "/"}${rest}${hash}`);
}
