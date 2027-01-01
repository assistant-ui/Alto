// An open file's URL in the shell: /apps/<file id>, then the page its app is on, so the address bar shows that page
// (Bakeoff's run 3: /apps/<id>/runs/3) and a copied link, a reload or back and forward land on it. The app's root is the file's own URL, /apps/<id>, which also means "the file, on whatever page it
// shows". A cloud file shows its own address instead (fileAddress). The query is the app's, except `side`,
// the shell's own (the windows').
//
// The path comes from the app's page (alto:location) or from a URL anyone can write, so both ways it goes through the
// sandbox's one check (appPath), and Alto's own launch fragments stay out of the address bar.
import { appPath } from "../../../../../sandbox/src/app-path";
import { fileAddress, tabAt } from "./addresses";

const BASE = "https://app.invalid";

/**
 * A path on the app's own origin ("/a?b#c") as appPath takes it (parsed, normalized, percent-encoded, at most 2,048
 * characters, never /__alto/), without Alto's own launch fragments (#alto-actor with a link's key);
 * undefined for anything appPath refuses.
 */
export function cleanAppPath(raw: unknown): string | undefined {
  const path = appPath(raw);
  if (path === undefined) return undefined;
  const at = path.indexOf("#");
  return at >= 0 && path.startsWith("#alto-", at) ? path.slice(0, at) : path;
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
  // A cloud file: its own address, the page after "/-".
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

type ShellLocation = { pathname: string; search: string; hash: string; state: unknown };
type Page = { path: string; state: unknown; doc?: string; entry?: string };

/**
 * A frame always has a load id and is on an entry. Null means a refused path, undefined means no report yet.
 */
export type AppPlace = Required<Page> | null | undefined;

/**
 * What a step of the shell's history records of the app's page it shows (its state's `appPage`, and `sidePage` for the
 * app in the side window; showInUrl): the file, the
 * app's path, its own history state, and which load of the app's pages it is on (`doc`): steps on one load move the page
 * that is there (popstate), a step on another loads its page. The shell owns an app's history (alto:own-history), so Back and
 * Forward reach the page from this even after the app's frame is gone (a hibernated tab) and opens again.
 * `entry`: which entry of the app's own history that is. Several steps show one entry where the person went elsewhere or
 * the app beside took a step, and the app may replace its page meanwhile. Only the step that shows can be written, so the
 * others hold an older copy: `newest` has the page.
 */
export type PageStep = Page & { id: string };

/** The page each entry is on now, for the 200 told of last. Kept for this window over a load of Alto (navigation.ts). One without a `state` had one that isn't kept. */
const newest = new Map<string, Omit<Page, "state"> & { state?: unknown }>();

/** JSON holds it as it is: no Date or Map, say. */
const plain = (v: unknown): boolean => typeof v !== "object" || v === null || ((Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) && Object.values(v).every(plain));
const STATE_MAX = 5_000;
/** Those pages for the window's storage, and back from it. */
export const pagesToKeep = () =>
  [...newest.values()].map(({ state, ...page }) => {
    try {
      return JSON.stringify(state).length <= STATE_MAX && plain(state) ? { ...page, state } : page;
    } catch {
      return page;
    }
  });
export const bringPages = (kept: unknown): void => void (Array.isArray(kept) && kept.forEach((page) => typeof page?.entry === "string" && newest.set(page.entry, page)));

/** The app is on `page`: every step that shows its entry names this one from now on. */
export function keepPage(page: Required<Page>): void {
  newest.delete(page.entry);
  newest.set(page.entry, page);
  if (newest.size > 200) newest.delete(newest.keys().next().value!);
}

/** The page of file `id` a history step's state (react-router's location.state) records, as its entry is now, its path cleaned. */
export function pageStep(state: unknown, id: string): PageStep | undefined {
  const pages = state as { appPage?: Partial<PageStep>; sidePage?: Partial<PageStep> } | null;
  const recorded = [pages?.appPage, pages?.sidePage].find((p) => p?.id === id);
  if (!recorded) return undefined;
  const now = newest.get(recorded.entry ?? "");
  // Without its state, a page is only another one than the step's: never the step's state with it.
  const page = now && ("state" in now || now.path !== recorded.path) ? now : recorded;
  const path = cleanAppPath(page.path);
  return path === undefined ? undefined : { id, path, state: page.state ?? null, ...(typeof page.doc === "string" && { doc: page.doc }), ...(typeof page.entry === "string" && { entry: page.entry }) };
}

/**
 * The app's page a step of the shell's history names for file `id`: the one it records, else the one in its URL
 * (appPathIn; a link, an older step). Only the recorded one tells the app's root from "whatever page it shows".
 */
export function pageAt(id: string, url: ShellLocation): Page | undefined {
  return mainPage(url, pageStep(url.state, id));
}

function mainPage(url: ShellLocation, step: PageStep | undefined): Page | undefined {
  if (step) return step;
  const path = appPathIn(url.pathname, url.search, url.hash);
  return path === undefined ? undefined : { path, state: null };
}

/**
 * Where a step of the shell's history moves the app that is on `now`: the step's page and state; null when the app is
 * there already, on the step's entry or on a page just like it; undefined when the step names no page (pageAt). A step
 * the shell recorded counts its state too, so
 * Back over a step that changed only the app's state (a modal, router state) or dropped a hash still moves the app.
 * `side`: the app is in the side window, whose page the URL doesn't name.
 */
export function moveFor(id: string, url: ShellLocation, now: Page, side = false): Page | null | undefined {
  const recorded = pageStep(url.state, id);
  const wanted = side ? recorded : mainPage(url, recorded);
  if (wanted === undefined) return undefined;
  if (wanted.entry && wanted.entry === now.entry) return null;
  if (wanted.path !== now.path || otherLoad(wanted, now)) return wanted;
  return !recorded || sameState(wanted.state, now.state) ? null : wanted;
}

/** The two steps are on different loads of the app's pages. A step that doesn't say (a link, an older one) is on neither. */
export function otherLoad(a: { doc?: string }, b: { doc?: string }): boolean {
  return !!a.doc && !!b.doc && a.doc !== b.doc;
}

/** Two history states alike, or two pages with theirs (both came through structured clone, so JSON tells them apart well enough). */
export function sameState(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
