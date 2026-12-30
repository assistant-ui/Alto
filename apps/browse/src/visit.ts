import { ASKS, NO_FILTER, type Filter } from "./facets";
import { samePlace, type Place } from "./files";
import { type Had } from "./browse-context";

/**
 * The place Browse's address names: Library, Trash (/?trash), or a folder (/?host=<host>&folder=<id>). It starts there, and Alto takes a
 * running one there, as it opens a folder on Home. The address follows the person, so a reload is where they were. A
 * folder that is gone by then is its host's top, or Library (nearest).
 */
export function placeAt(): Place {
  const at = new URLSearchParams(location.search);
  if (at.has("trash")) return { at: "trash" };
  const host = at.get("host");
  return host ? { at: "folder", host, folder: at.get("folder") ?? "" } : { at: "library" };
}

/** What of Library the address asks for, as the shell's own links do (/?drafts, /?recents): a filter, and for Recents the last opened first. */
export function askedAt(): { filter: Filter; lately: boolean } | undefined {
  const ask = Object.keys(ASKS).find((name) => new URLSearchParams(location.search).has(name));
  return ask ? { filter: ASKS[ask]!, lately: ask === "recents" } : undefined;
}

/** The address of a place (placeAt). */
export const addressOf = (place: Place) => (place.at === "library" ? "/" : place.at === "trash" ? "/?trash" : `/?${new URLSearchParams({ host: place.host, folder: place.folder })}`);

/**
 * What a reload comes back to, beside the address: what was selected, searched and filtered there, how far it
 * was scrolled, and the files open in the right panel, by their ids alone.
 */
export interface Visit {
  place: Place;
  marked: string[];
  query: string;
  filter: Filter;
  /** The last opened first, whatever order they like, as Recents' link asks. */
  lately: boolean;
  tabs: string[];
  shown: string[];
  scrolled: Scrolled;
  /** The table's page. */
  page: number;
}

/** By this version's name: a page that keeps something else under another one can't trip over it. */
export const VISIT = "visit:6";

/** What a first visit is taken to have. */
export const HAD: Had = { here: 0, preview: false };

/** What scrolls: the things here, in the columns those of Library or of a search. */
const SCROLLS = { pane: ".pane .pane-scroll, .pane .column:not([data-folder])", across: ".pane .rows > .pane-scroll" };

/** Which way each is scrolled: a table goes sideways too. */
export const sideOf = (of: keyof typeof SCROLLS) => (of === "across" ? "scrollLeft" : "scrollTop");

export type Scrolled = Partial<Record<keyof typeof SCROLLS, number>>;

export const scrollers = () => (Object.keys(SCROLLS) as (keyof typeof SCROLLS)[]).map((of) => [of, document.querySelector(SCROLLS[of])] as const);

/** A visit that begins at `place`. */
export const visitAt = (place: Place): Visit => ({ place, marked: [], query: "", filter: NO_FILTER, lately: false, tabs: [], shown: [""], scrolled: {}, page: 0 });

/** `visit` as this page can take it up: Alto may have opened it somewhere else since, and then only the right panel is as it was. */
export const takenUp = (visit: Visit | undefined): Visit => {
  const at = placeAt();
  const asked = askedAt();
  if (visit && !asked && samePlace(visit.place, at)) return visit;
  return { ...visitAt(at), ...asked, ...(visit && { tabs: visit.tabs, shown: visit.shown }) };
};
