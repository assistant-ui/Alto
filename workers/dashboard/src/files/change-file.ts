// What the shell's own pages do to a file from its menu (a start page's card, the sidebar's row): rename, move,
// delete or share it, as the Files app does (files/library.ts).
import type { FolderLook } from "alto-ui/folder";
import { CLOUD } from "../lib/live-workers/model";
import { createAnyFile } from "./picker/picker";
import { driveChange } from "./listing/cloud-cache";
import { notifyLiveFilesChanged } from "./livefile/records";
import { liveFileForLiveWorker } from "./opening/open-file";
import { filesChange } from "./library";
import type { HomeFile } from "./listing/entries";
import { deleteFolder } from "./trash/delete-folder";
import { askFolderGone } from "./trash/delete-question";
import { openShare } from "./sharing/open-share";
import { CloudError } from "../platform/cloud/request";
import { eraseAppData } from "../runtime/sandbox/erase";

/**
 * Renames, moves, deletes or shares the file. The page asked before a delete already, and says so (deleteGuards).
 */
export async function changeFile(f: HomeFile, op: "rename" | "move" | "delete" | "share", more: Record<string, unknown> = {}) {
  await filesChange(f.app.bundleId, { op, key: f.key, from: f.title, ...more }, { erase: eraseAppData, share: openShare, open: () => {}, askFork: async () => false, askGone: async () => true, askFolder: async () => undefined }, true);
}

/** Whether the person may put it in another folder: their own file in the cloud, the one host with folders. */
export const canMove = (f: HomeFile) => !f.workspace && !!f.liveWorker && f.host === CLOUD && f.role === "owner";

/** Deletes a folder of the cloud: one that isn't empty once the person said which of its files go with it (trash/delete-folder.ts). A no changes nothing. */
export const dropFolder = (id: string) =>
  deleteFolder(id, askFolderGone, eraseAppData).catch((e: unknown) => {
    if (!(e instanceof CloudError && e.code === "cancelled")) throw e;
  });

/** One change to the person's folders in the cloud: a new one, or another name, look or place for one. Every list is read again. */
export async function changeFolder(op: ({ op: "mkdir"; name: string; parent: string } | { op: "folder"; id: string; name?: string; parent?: string }) & FolderLook) {
  const { folder } = await driveChange({ ...op });
  notifyLiveFilesChanged();
  return folder;
}

/** The New dialog at a folder of the cloud ("" its top), where the person picks the app and the name: the live file made there, or undefined when they cancelled. */
export async function newFileIn(folder: string): Promise<string | undefined> {
  const made = await createAnyFile({ host: CLOUD, folder });
  return made ? liveFileForLiveWorker(made.app, made.id, "new", made.title) : undefined;
}

/** Whether the person may rename it, as files/library.ts's rename has it: a file on this device, or their own in the cloud. */
export const canRename = (f: HomeFile) => !f.workspace && (f.liveWorker ? f.host === CLOUD && f.role === "owner" : !!f.liveFile);
