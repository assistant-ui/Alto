// What the shell's own pages do to a file from its menu (a start page's card, the sidebar's row): rename, move,
// delete or share it, as the Files app does (lib/files-app.ts).
import { CLOUD } from "./live-workers/model";
import { filesChange } from "./files-app";
import type { HomeFile } from "./files";
import { setPinned } from "./pinned";
import { eraseAppData, openHistory, openShare } from "./sandbox";

/**
 * Renames, moves, deletes or shares the file. The page asked before a delete already, and says so (deleteGuards); a file
 * deleted is pinned no more.
 */
export async function changeFile(f: HomeFile, op: "rename" | "move" | "delete" | "share", more: Record<string, unknown> = {}) {
  await filesChange(f.app.bundleId, { op, key: f.key, from: f.title, ...more }, { erase: eraseAppData, share: openShare, history: openHistory, open: () => {}, askFork: async () => false, askGone: async () => true }, true);
  if (op === "delete") setPinned(f.key, false);
}

/** Whether the person may rename it, as files-app.ts's rename has it: a file on this device, or their own in the cloud. */
export const canRename = (f: HomeFile) => !f.workspace && !f.install && (f.liveWorker ? f.host === CLOUD && f.role === "owner" : !!f.liveFile);
