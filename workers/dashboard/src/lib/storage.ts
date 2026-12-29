// More room for files: every file's LiveWorker keeps up to 1 GB of blobs. An
// app whose manifest declares alto.storage may ask for more for the file a frame runs (alto.requestStorage(bytes));
// Alto asks the file's owner in its own prompt ("Let <app> keep up to 20 GB of files in <file>?"), within the most the
// file's host gives one. The grant lives on the LiveWorker, on its host; App info shows it and takes it back.
import { authorLine } from "./publisher";
import type { InstalledApp } from "../apps/records/model";
import { backendApp } from "../runtime/backend/app";
import { shareCall } from "../runtime/live-workers/sharing";
import { CloudError } from "../platform/cloud/request";
import { gb } from "../../../cloud/files/storage/blobs";
import { appManifest } from "../apps/bundles/manifest";
import { askOwner } from "./owner-prompts";

/** A file's room for blobs, as its host answers it in `_info`: what it may keep now, and the most the host gives one. */
interface StorageRoom {
  bytes: number;
  most: number;
}

const pending = new Map<string, Promise<{ allowed: boolean; bytes: number }>>();

/** Whether the app's manifest declares alto.storage (it may ask; declaring gives nothing). */
function declaresStorage(app: Pick<InstalledApp, "bundle" | "manifest">): boolean {
  try {
    return appManifest(app).storage === true;
  } catch {
    return false;
  }
}

/** Gives one file (its LiveWorker) room for `bytes` of blobs, or takes it back (0): the shell's own call. */
export async function setStorage(app: InstalledApp, liveWorker: string, bytes: number): Promise<StorageRoom> {
  return (await shareCall<{ storage: StorageRoom }>(backendApp(app), liveWorker, "_storage", "POST", { bytes })).storage;
}

/**
 * alto.requestStorage(bytes) for the file a frame runs. Room enough already: answered at once, for anyone in it.
 * Otherwise its owner is asked, once per file at a time. More than its host gives (or a host that gives none): refused
 * with `host-limit` and the host's most, before anyone is asked.
 */
export function requestStorage(app: InstalledApp, liveWorker: string, fileName: string, bytes: unknown): Promise<{ allowed: boolean; bytes: number }> {
  if (!declaresStorage(app)) return Promise.reject(new CloudError("not-declared", `${app.name} doesn't declare alto.storage in its manifest.`));
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) {
    return Promise.reject(new CloudError("bad-request", "alto.requestStorage(bytes): bytes is a whole number."));
  }
  const key = `${app.bundleId} ${liveWorker}`;
  const inflight = pending.get(key);
  if (inflight) return inflight;
  const p = (async () => {
    const info = await shareCall<{ isOwner: boolean; storage?: StorageRoom | null }>(backendApp(app), liveWorker, "_info");
    const room = info.storage;
    // A host that keeps no files, or one older than room, gives none.
    if (!room) throw new CloudError("host-limit", "This file's host can't give it more room for files.");
    if (bytes <= room.bytes) return { allowed: true, bytes: room.bytes };
    if (bytes > room.most) throw new CloudError("host-limit", `This file's host gives a file at most ${gb(room.most)} for its files.`, { most: room.most });
    if (!info.isOwner) throw new CloudError("forbidden", "Only the file's owner can give it more room.");
    const allow = await askOwner({ did: app.bundleId, appName: app.name, icon: app.icon, appKey: app.key, publisher: authorLine(app), fileName, storage: { bytes, has: room.bytes } });
    if (!allow) return { allowed: false, bytes: room.bytes };
    return { allowed: true, bytes: (await setStorage(app, liveWorker, bytes)).bytes };
  })().finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}
