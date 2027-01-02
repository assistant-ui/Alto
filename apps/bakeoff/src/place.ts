// Bakeoff's routes and navigation: / the runs, /runs/<id> one run (/runs/<id>/output its output), and ?base= the
// run's files are compared with when it isn't the default (compare.ts). Real paths, so Alto's address bar shows them
// and a reload or a copied link lands on the same run.
import type { useStatewire } from "statewire";
import type { useOnce } from "alto-ui/once";
import { goTo, openPage, usePlace as usePlaceAt } from "../../shared/place";
import type { Pieces } from "./pieces";
import type { Commands, State } from "../backend/src/host";
import { baseOfQuery, type Base } from "./compare";

/** `once`: starts a run once, however often it is tried (alto-ui/once). */
export type Client = ReturnType<typeof useStatewire<State | undefined, Commands>> & { pieces: Pieces; once: ReturnType<typeof useOnce> };

type Place = { run?: number; output?: boolean; base?: Base };
export const placeOf = (path: string, search: string): Place => {
  const m = /^\/runs\/(\d+)(\/output)?$/.exec(path);
  if (!m) return {};
  const base = baseOfQuery(search);
  return { run: Number(m[1]), output: !!m[2], ...(base !== undefined && { base }) };
};
const urlOf = (place: Place) => (place.run === undefined ? "/" : `/runs/${place.run}${place.output ? "/output" : ""}${place.base === undefined ? "" : `?base=${place.base}`}`);
/** Shows another part of the page that is open, where it is scrolled to. */
export const go = (place: Place) => goTo(urlOf(place));
/** Opens another page, at its top. */
export const openPlace = (place: Place) => openPage(urlOf(place));
/** Whether the page is still on `run`: an answer that comes late moves no other page. */
export const isOn = (run: number) => placeOf(location.pathname, location.search).run === run;
export const usePlace = (): Place => usePlaceAt(placeOf);
