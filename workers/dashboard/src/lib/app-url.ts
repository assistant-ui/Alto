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

/**
 * What a step of the shell's history records of the app's page it shows (its state's `appPage`, AppView showInUrl): the file, the
 * app's path and its own history state. The shell owns an app's history (inject.ts appos:own-history), so Back and
 * Forward reach the page from this even after the app's frame is gone (a hibernated tab) and opens again.
 */
export type PageStep = { id: string; path: string; state: unknown };

/** The page a history step's state (react-router's location.state) records for file `id`, its path cleaned. */
export function pageStep(state: unknown, id: string): PageStep | undefined {
  const page = (state as { appPage?: Partial<PageStep> } | null)?.appPage;
  if (!page || page.id !== id) return undefined;
  const path = cleanAppPath(page.path);
  return path === undefined ? undefined : { id, path, state: page.state ?? null };
}

/**
 * The app's page a step of the shell's history names for file `id`: the one it records, else the one in its URL
 * (appPathIn; a link, an older step). Only the recorded one tells the app's root from "whatever page it shows".
 */
export function pageAt(id: string, url: { pathname: string; search: string; hash: string; state: unknown }): Omit<PageStep, "id"> | undefined {
  const step = pageStep(url.state, id);
  if (step) return { path: step.path, state: step.state };
  const path = appPathIn(url.pathname, url.search, url.hash);
  return path === undefined ? undefined : { path, state: null };
}

/**
 * Where a step of the shell's history moves the app that is on `now`: the step's page and state; null when the app is
 * there already; undefined when the step names no page (pageAt). A step the shell recorded counts its state too, so
 * Back over a step that changed only the app's state (a modal, router state) or dropped a hash still moves the app.
 */
export function moveFor(
  id: string,
  url: { pathname: string; search: string; hash: string; state: unknown },
  now: { path: string; state: unknown },
): Omit<PageStep, "id"> | null | undefined {
  const wanted = pageAt(id, url);
  if (wanted === undefined) return undefined;
  if (wanted.path !== now.path) return wanted;
  return !pageStep(url.state, id) || sameState(wanted.state, now.state) ? null : wanted;
}

/** Two history states alike (both came through structured clone, so JSON tells them apart well enough). */
function sameState(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
