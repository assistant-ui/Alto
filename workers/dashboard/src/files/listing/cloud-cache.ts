import { CloudError, cloudJson, lostAnswer } from "../../platform/cloud/request";
import { withKeepalive } from "../../../../../packages/protocol/src/keepalive";
import type { CloudFolder, TreeRead } from "./cloud-tree";

export const CLOUD_TREE_TTL_MS = 5_000;
let treeRead: TreeRead | undefined;

/** Counts the drops below: a listing kept from before the last one is no longer how things are (files/listing/hosts.ts currentRound). */
let treeDrops = 0;
let allApps = 0;
const appDrops = new Map<string, number>();
export const cloudTreeDrops = (did?: string) => did === undefined ? treeDrops : appDrops.get(did) ?? allApps;

/** What a file or a folder is called, or where it is, was changed, in any window (driveChange): what goes by the tree reads it again. Its detail is true in the window that asked for the change, once it is in or may be: then every list of files is told (livefile/records.ts). */
export const DRIVE_CHANGED = "alto:drive-changed";
const treeChannel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-cloud-tree");
function dropTree(did?: string) {
  treeDrops++;
  if (did) appDrops.set(did, treeDrops);
  else {
    appDrops.clear();
    allApps = treeDrops;
  }
  treeRead = undefined;
}
treeChannel?.addEventListener("message", (e: MessageEvent<{ changed: boolean; did?: string }>) => {
  dropTree(e.data.did);
  // A hidden window reads it once it is looked at (drive-entry.ts).
  if (e.data.changed && document.visibilityState === "visible") window.dispatchEvent(new Event(DRIVE_CHANGED));
});

/** Drops the short-lived `/api/cloud/actors` tree memo after a file, folder, handle, or sign-in change, in every window. */
export function dropCloudTreeCache(did?: string): void {
  dropTree(did);
  treeChannel?.postMessage({ changed: false, did });
}

export function recentTree(user: string): TreeRead | undefined {
  const had = treeRead?.user === user ? treeRead : undefined;
  return had && (had.at === undefined || Date.now() - had.at < CLOUD_TREE_TTL_MS) ? had : undefined;
}

/** The reading of the person's tree going on now, or a whole one from the last few seconds; else a new one. */
export function cachedTree(user: string, begin: (user: string) => TreeRead): TreeRead {
  const had = recentTree(user);
  if (had) return had;
  const drops = treeDrops;
  const read = begin(user);
  // One that failed isn't kept: the next caller asks again.
  read.whole.catch(() => {
    if (treeRead === read) treeRead = undefined;
  }).finally(() => read.heard.clear());
  if (treeDrops === drops) treeRead = read;
  return read;
}

type DriveOp = { op: "rename" | "move" | "save" | "mkdir" | "folder" | "rmdir" } & Record<string, unknown>;
/** What the cloud says of a change: the file as it is kept now, the folder, or nothing for a folder that went. */
type DriveChanged<Op extends string> = Op extends "rename" | "move" | "save" ? { file: { name: string; folder: string } } : Op extends "mkdir" | "folder" ? { folder: CloudFolder } : Record<string, never>;

/**
 * One change to the person's cloud files (workers/cloud/files/drive/tree.ts): rename, move, save, mkdir, folder, rmdir.
 * Throws the cloud's refusal, and an answer without the file or folder it changed: nobody goes on with half an answer.
 */
export async function driveChange<Op extends DriveOp>(op: Op): Promise<DriveChanged<Op["op"]>> {
  dropTree();
  let refused = false;
  try {
    // As a keepalive request, which the browser sends to its end though the page closes meanwhile, while the page's budget for those has room.
    const body = JSON.stringify(op);
    // "unsure" for a folder's Delete, as for a file's (calls.ts mayBeDone): an app hears these words of it.
    const unsaid = () => new CloudError(op.op === "rmdir" ? "unsure" : "unreachable", "Alto Cloud didn't say what it changed, so the change may or may not be in. Look at your files before you try again.", {}, false, true);
    const said = await withKeepalive(body, (keepalive) => cloudJson<{ file?: unknown; folder?: unknown }>("/drive", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive })).catch((e: unknown) => {
      const lost = lostAnswer(e);
      refused = !lost;
      throw e instanceof TypeError || (lost && op.op === "rmdir") ? unsaid() : e;
    });
    const has = op.op === "rmdir" ? true : op.op === "mkdir" || op.op === "folder" ? !!said.folder : !!said.file;
    if (!has) throw unsaid();
    return said as DriveChanged<Op["op"]>;
  } finally {
    dropTree();
    treeChannel?.postMessage({ changed: true });
    window.dispatchEvent(new CustomEvent(DRIVE_CHANGED, { detail: !refused }));
  }
}
