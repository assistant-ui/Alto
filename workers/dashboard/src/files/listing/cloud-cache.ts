import { cloudJson } from "../../platform/cloud/request";
import type { CloudFolder, TreeRead } from "./cloud-tree";

export const CLOUD_TREE_TTL_MS = 5_000;
let treeRead: TreeRead | undefined;

/** Counts the drops below: a listing kept from before the last one is no longer how things are (files/listing/hosts.ts currentRound). */
let treeDrops = 0;
export const cloudTreeDrops = () => treeDrops;

/** What a file or a folder is called, or where it is, was changed, in any window (driveChange): what goes by the tree reads it again. */
export const DRIVE_CHANGED = "alto:drive-changed";
const treeChannel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-cloud-tree");
function dropTree() {
  treeDrops++;
  treeRead = undefined;
}
treeChannel?.addEventListener("message", (e: MessageEvent<{ changed: boolean }>) => {
  dropTree();
  // A hidden window reads it once it is looked at (drive-entry.ts).
  if (e.data.changed && document.visibilityState === "visible") window.dispatchEvent(new Event(DRIVE_CHANGED));
});

/** Drops the short-lived `/api/cloud/actors` tree memo after a file, folder, handle, or sign-in change, in every window. */
export function dropCloudTreeCache(): void {
  dropTree();
  treeChannel?.postMessage({ changed: false });
}

export function recentTree(user: string): TreeRead | undefined {
  const had = treeRead?.user === user ? treeRead : undefined;
  return had && (had.at === undefined || Date.now() - had.at < CLOUD_TREE_TTL_MS) ? had : undefined;
}

/** The reading of the person's tree going on now, or a whole one from the last few seconds; else a new one. */
export function cachedTree(user: string, begin: (user: string) => TreeRead): TreeRead {
  const had = recentTree(user);
  if (had) return had;
  const read = begin(user);
  // One that failed isn't kept: the next caller asks again.
  read.whole.catch(() => {
    if (treeRead === read) treeRead = undefined;
  }).finally(() => read.heard.clear());
  return (treeRead = read);
}

/** One change to the person's cloud files (workers/cloud/files/drive/tree.ts): rename, move, mkdir, folder, rmdir. Throws the cloud's refusal. */
export async function driveChange(op: Record<string, unknown>): Promise<{ file?: { name: string; folder: string }; folder?: CloudFolder }> {
  dropTree();
  try {
    return await cloudJson("/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(op) });
  } finally {
    dropTree();
    treeChannel?.postMessage({ changed: true });
    window.dispatchEvent(new Event(DRIVE_CHANGED));
  }
}
