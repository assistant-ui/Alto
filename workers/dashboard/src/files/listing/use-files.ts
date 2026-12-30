// The person's files as a page shows them while their hosts answer: Search, App info, the assistant's files menu.
import { useEffect, useState } from "react";
import { watchListing } from "./partial-results";
import { filesSoFar, keepingFiles, type FileTree, type ListingState } from "./tree";
import { filesNow, keepFiles, keptFiles } from "./kept-files";
import { DRIVE_CHANGED } from "./cloud-cache";
import { onPersonHere, personHere } from "../../account/person-here";
import { onLiveFilesChanged } from "../livefile/records";
import { askHostsAgain } from "../../runtime/live-workers/hosts";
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
      first = false;
      const kept = await keptFiles().catch(() => undefined);
      if (!kept) return filesSoFar();
      if (turn === generation && who === personHere()) show(kept);
      return filesSoFar(true, 0);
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
  // Who asked for a change says when it is done, but not when its answer was lost.
  const unsure = (e: Event) => void ((e as CustomEvent).detail && refresh());
  window.addEventListener(DRIVE_CHANGED, unsure);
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
      window.removeEventListener(DRIVE_CHANGED, unsure);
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

/** The hosts whose files aren't all in the tree, for this reason. */
export const hostsThat = (tree: Pick<FileTree, "states"> | undefined, state: ListingState) => [...(tree?.states ?? [])].flatMap(([host, s]) => (s === state ? [host] : []));
