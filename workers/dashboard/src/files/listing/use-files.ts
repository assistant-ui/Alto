// The person's files as a page shows them while their hosts answer: Search, App info, the assistant's files menu.
import { useEffect, useState } from "react";
import { watchListing } from "./partial-results";
import { filesSoFar, keepingFiles, type FileTree, type ListingState } from "./tree";
import { filesNow, keepFiles, keptFiles } from "./kept-files";
import { personHere } from "../../lib/person-here";
import { onLiveFilesChanged } from "../livefile/records";
import { askHostsAgain } from "../../runtime/live-workers/hosts";
import { onHostsChanged } from "../../runtime/live-workers/saved-hosts";

/** All a listing says, but its apps: those are new objects once one changed. */
const words = (t: FileTree) => JSON.stringify(t, (key, v: unknown) => (key === "app" ? undefined : v instanceof Set || v instanceof Map ? [...v] : v));
const same = (a: FileTree, b: FileTree) => words(a) === words(b) && a.files.every((f, i) => f.app === b.files[i]!.app);

/**
 * The files as they were last known (kept-files.ts), at once, then as each host answers and whenever they change;
 * undefined until there is something to show, and while not `on`. The person opened the page, so hosts that just ran out
 * of time are asked again.
 */
export function useFiles(on = true): FileTree | Error | undefined {
  const [tree, setTree] = useState<FileTree | Error | undefined>(() => (on ? filesNow() : undefined));
  useEffect(() => {
    if (!on) return;
    askHostsAgain();
    let was: FileTree | undefined;
    let over = false;
    const show = (now: FileTree) => {
      if (over || (was && same(was, now))) return;
      was = now;
      setTree(now);
    };
    let asked = false;
    let who: ReturnType<typeof personHere>;
    const { refresh, stop } = watchListing(
      async () => {
        who = personHere();
        if (asked) return filesSoFar();
        asked = true;
        const kept = await keptFiles().catch(() => undefined);
        if (!kept) return filesSoFar();
        show(kept);
        // With those shown nothing waits for the hosts: what this device knows is right at once, and they come after.
        return filesSoFar(true, 0);
      },
      (t) => {
        const now = keepingFiles(t, was);
        keepFiles(now, who);
        show(now);
      },
      (e) => {
        was = undefined;
        setTree(e instanceof Error ? e : new Error(String(e)));
      },
    );
    const offFiles = onLiveFilesChanged(refresh);
    const offHosts = onHostsChanged(refresh);
    return () => {
      over = true;
      stop();
      offFiles();
      offHosts();
      setTree(undefined);
    };
  }, [on]);
  return tree;
}

/** The hosts whose files aren't all in the tree, for this reason. */
export const hostsThat = (tree: Pick<FileTree, "states"> | undefined, state: ListingState) => [...(tree?.states ?? [])].flatMap(([host, s]) => (s === state ? [host] : []));
