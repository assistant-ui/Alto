// The person's files as a page shows them while their hosts answer: Search, App info, the assistant's files menu.
import { useEffect, useState } from "react";
import { followFiles, keepingFiles, type FileTree, type ListingState } from "./files";
import { onLiveFilesChanged } from "./live-files";
import { askHostsAgain } from "./live-workers/hosts";
import { onHostsChanged } from "./live-workers/saved-hosts";

/**
 * The files so far, again as each host answers and whenever they change; undefined until there is something to show, and
 * while not `on`. The person opened the page, so hosts that just ran out of time are asked again.
 */
export function useFiles(on = true): FileTree | Error | undefined {
  const [tree, setTree] = useState<FileTree | Error>();
  useEffect(() => {
    if (!on) return;
    let run = 0;
    const read = () => {
      const mine = ++run;
      followFiles((t) => {
        if (mine === run) setTree((was) => keepingFiles(t, was instanceof Error ? undefined : was));
        return mine === run;
      }).catch((e: unknown) => mine === run && setTree(e instanceof Error ? e : new Error(String(e))));
    };
    askHostsAgain();
    read();
    const offFiles = onLiveFilesChanged(read);
    const offHosts = onHostsChanged(read);
    return () => {
      run++;
      offFiles();
      offHosts();
      setTree(undefined);
    };
  }, [on]);
  return tree;
}

/** The hosts whose files aren't all in the tree, for this reason. */
export const hostsThat = (tree: Pick<FileTree, "states"> | undefined, state: ListingState) => [...(tree?.states ?? [])].flatMap(([host, s]) => (s === state ? [host] : []));
