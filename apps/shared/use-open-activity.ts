// The page's half of an activity's address (collection.ts): the file's link, "#" and its id. The one open on the page is
// the one in the address, so a link opens it, Back closes it, and what is copied leads there again.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Envelope, State } from "./collection";

/** Alto's shell moves the page with a popstate, a link and this page with a hashchange. */
const MOVES = ["hashchange", "popstate"];

/** Without an id, none is open. */
export const openActivity = (id = ""): void => void (location.hash = id);

/** `state`: the page's, which has only the newest of those that ended: any other is asked of the file (`read`). `missing` hears why there is none by the id in the address. */
export function useOpenActivity(state: State | undefined, read: (id: string) => Promise<Envelope>, missing: (why: unknown) => void): Envelope | undefined {
  const id = useSyncExternalStore(
    (moved) => (MOVES.forEach((name) => addEventListener(name, moved)), () => MOVES.forEach((name) => removeEventListener(name, moved))),
    () => /^#([A-Z]+-\d+)$/.exec(location.hash)?.[1],
  );
  const [asked, setAsked] = useState<Envelope>();
  const here = state?.activities.find((a) => a.id === id);
  const ask = !!state && !here && id;
  useEffect(() => {
    if (!ask) return;
    let gone = false;
    read(ask).then(
      (one) => !gone && setAsked(one),
      (why: unknown) => {
        if (gone) return;
        setAsked(undefined);
        missing(why);
      },
    );
    return () => void (gone = true);
  }, [ask]);
  return here ?? (asked?.id === ask ? asked : undefined);
}
