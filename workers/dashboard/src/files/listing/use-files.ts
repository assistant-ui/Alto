// The person's files as a page shows them while their hosts answer: Home, the sidebar, Search, App info, the assistant's files menu.
import { useEffect, useState } from "react";
import { watchListing } from "./partial-results";
import { filesSoFar, keepingFiles, type FileTree, type ListingState } from "./tree";
import { filesNow, keepFiles, keptFiles } from "./kept-files";
import { onPersonHere, personHere } from "../../account/person-here";
import { onLiveFilesChanged } from "../livefile/records";
import { askHostsAgain } from "../../runtime/live-workers/hosts";
import { onAppsChanged } from "../../apps/records/store";
import { onHostsChanged } from "../../runtime/live-workers/saved-hosts";

/** All a listing says, but its apps: those are new objects once one changed. */
const words = (t: FileTree) => JSON.stringify(t, (key, v: unknown) => (key === "app" ? undefined : v instanceof Set || v instanceof Map ? [...v] : v));
const same = (a: FileTree, b: FileTree) => words(a) === words(b) && a.files.every((f, i) => f.app === b.files[i]!.app);

type View = FileTree | Error | undefined;
const listeners = new Set<(tree: View) => void>();
let current: View;
/** Whose `current` is: who was here as it was shown. */
let whose: ReturnType<typeof personHere>;
let active: ReturnType<typeof follow> | undefined;
function show(tree: View) {
  current = tree;
  whose = personHere();
  for (const fn of listeners) fn(tree);
}
// Also heard as a page first reads who is signed in: what shows of the same person stays while the hosts are asked again.
onPersonHere(() => {
  if (whose !== personHere()) show(undefined);
  active?.refresh();
});

function follow() {
  let first = true;
  let reading = false;
  let generation = 0;
  let who: ReturnType<typeof personHere>;
  const { refresh, stop } = watchListing(
    async () => {
      reading = true;
      who = personHere();
      const turn = ++generation;
      if (!first) return filesSoFar();
      const kept = await keptFiles().catch(() => undefined);
      // Asked again meanwhile, as when who is signed in was read: that reading shows them.
      if (turn === generation) first = false;
      if (!kept) return filesSoFar();
      if (turn === generation && who === personHere()) show(kept);
      // What changed since comes in at once, not host by host.
      return filesSoFar(false);
    },
    (t) => {
      reading = false;
      if (who !== personHere()) return;
      const was = current instanceof Error ? undefined : current;
      const now = keepingFiles(t, was);
      if (was && same(was, now)) return;
      keepFiles(now, who);
      show(now);
    },
    (e) => {
      reading = false;
      show(e instanceof Error ? e : new Error(String(e)));
    },
  );
  const offFiles = onLiveFilesChanged(refresh);
  const offHosts = onHostsChanged(refresh);
  const offApps = onAppsChanged(refresh);
  return {
    refresh,
    revisit() {
      if (!reading) refresh();
    },
    close() {
      generation++;
      stop();
      offFiles();
      offHosts();
      offApps();
      current = undefined;
    },
  };
}

/**
 * The files as they were last known (kept-files.ts), at once, then as each host answers and whenever they change;
 * undefined until there is something to show, and while not `on`. The person opened the page, so hosts that just ran out
 * of time are asked again.
 */
export function useFiles(on = true): View {
  const [tree, setTree] = useState<View>(() => (on ? current ?? filesNow() : undefined));
  useEffect(() => {
    if (!on) return;
    askHostsAgain();
    listeners.add(setTree);
    if (current) setTree(current);
    if (active) active.revisit();
    else active = follow();
    return () => {
      listeners.delete(setTree);
      if (!listeners.size) {
        active?.close();
        active = undefined;
      }
      setTree(undefined);
    };
  }, [on]);
  return on ? tree : undefined;
}

/** Asks for them again, as the person pulled the page down. */
export const refreshFiles = (): void => active?.refresh();

/** The hosts whose files aren't all in the tree, for this reason. */
export const hostsThat = (tree: Pick<FileTree, "states"> | undefined, state: ListingState) => [...(tree?.states ?? [])].flatMap(([host, s]) => (s === state ? [host] : []));
