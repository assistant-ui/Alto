// The page's half of an activity's address (collection.ts): the file's link, "#" and its id. The one open on the page is
// the one in the address, so a link opens it, Back closes it, and what is copied leads there again.
import { useSyncExternalStore } from "react";

/** Alto's shell moves the page with a popstate, a link and this page with a hashchange. */
const MOVES = ["hashchange", "popstate"];

export const useOpenActivity = (): string | undefined =>
  useSyncExternalStore(
    (moved) => (MOVES.forEach((name) => addEventListener(name, moved)), () => MOVES.forEach((name) => removeEventListener(name, moved))),
    () => /^#([A-Z]+-\d+)$/.exec(location.hash)?.[1],
  );

/** Without an id, none is open. */
export const openActivity = (id = ""): void => void (location.hash = id);
