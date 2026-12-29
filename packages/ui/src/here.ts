// Who has a file open, for its page, with their names and pictures (alto-ui/here-host is the file's side).
import { alto, type LiveWorker } from "@alto-os/sdk";
import { useEffect, useState } from "react";
import type { OpenIn } from "./here-host";

let shown = false;
alto.onSelection(() => void (shown = true));
/** Whether this page is only shown inside another (a widget on Home, a card in Library): whoever looks at that page isn't here. Alto says so before it says which file this is. */
export const shownInside = () => shown;

/** Somebody who has the file open: `me`, this page's person. `note`: what they can do with it. */
export type HerePerson = { id: string; name: string; image?: string; me: boolean; note: string };

/** The names and pictures of people on the file, by their ids: Alto is asked once for each new one. One it has no name for stays without. */
export function useProfiles(worker: LiveWorker, users: readonly string[]): Record<string, { name?: string; image?: string }> {
  const [known, setKnown] = useState<Record<string, { name?: string; image?: string }>>({});
  const unknown = [...new Set(users)].filter((user) => user && !(user in known)).join(" ");
  useEffect(() => {
    if (!unknown) return;
    let gone = false;
    const asked = Object.fromEntries(unknown.split(" ").map((user) => [user, {}]));
    void worker
      .profiles()
      .catch(() => [])
      .then((list) => !gone && setKnown((was) => ({ ...asked, ...was, ...Object.fromEntries(list.map(({ id, name, image }) => [id, { name, image }])) })));
    return () => void (gone = true);
  }, [unknown, worker]);
  return known;
}

/**
 * Says this page is here, unless it is only shown inside another, and answers everybody who is: one each however many pages they have it open in, this page's
 * person first. `here`: the host's list, from its state. `setContext`: useStatewire's.
 */
export function useHere(worker: LiveWorker, here: readonly OpenIn[] = [], setContext: (protocol: string, said: Record<string, unknown>) => void): HerePerson[] {
  const [tab] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (shown) return;
    try {
      setContext("default", { tab });
    } catch {
      // Not said: the page is on nobody's list, its own too.
    }
  }, [setContext, tab]);
  const known = useProfiles(worker, here.map((page) => page.user));
  const self = here.find((page) => page.id === tab)?.user;
  const people = here.filter((page, i) => here.findIndex((one) => one.user === page.user) === i);
  return people
    .sort((a, b) => Number(b.user === self) - Number(a.user === self))
    .map(({ user, write }) => ({ id: user, name: known[user]?.name ?? (user === self ? "You" : "Someone"), image: known[user]?.image, me: user === self, note: write ? "Can edit" : "View only" }));
}
