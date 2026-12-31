// What an open file starts from on this device, for whoever shows it: a tab's pane and an app by itself.
import { APPS, LIVE_FILES, META, transaction } from "../../platform/storage/db";
import { primeSalt } from "../../runtime/sandbox/origins";
import type { InstalledApp } from "../../apps/records/model";
import { declaredBy, grantsOf, requestPermission, type Grants } from "../../runtime/permissions/permissions";
import { getLiveFile, shownHere, updateLiveFile, type LiveFile } from "../livefile/records";
import { isBuiltinId } from "../../shell/tabs/tab-ids";
import { returningToDraft } from "../../account/sign-in/sign-in";
import { loadAccount } from "../../account/session";

/** Reads a live file, its installed app, permissions and salt in one readonly IndexedDB transaction. */
export async function readPaneRecord(id: string): Promise<{
  liveFile?: LiveFile;
  installed?: InstalledApp;
  grants: Grants;
}> {
  // Otherwise the frame can start with the deleted LiveWorker before readAccount replaces it.
  if (returningToDraft()?.id === id) await loadAccount();
  const tx = await transaction([LIVE_FILES, APPS, META], "readonly");
  return new Promise((resolve, reject) => {
    let liveFile: LiveFile | undefined;
    let installed: InstalledApp | undefined;
    let allPerms: Record<string, Grants> | undefined;
    let storedSalt: unknown;
    let saltKept: unknown;
    tx.onerror = () => reject(tx.error);
    // Aborted without a request's error (the browser's own): it settles too.
    tx.onabort = () => reject(tx.error ?? new Error("Couldn't read this app's data on this device."));
    tx.oncomplete = () => {
      primeSalt(storedSalt, saltKept);
      const grants = (installed?.bundleId ? allPerms?.[installed.bundleId] : undefined) ?? {};
      void shownHere(liveFile).then((file) => resolve({ liveFile: file, installed, grants }), reject);
    };
    const meta = tx.objectStore(META);
    const permsReq = meta.get("permissions");
    permsReq.onsuccess = () => {
      allPerms = permsReq.result as Record<string, Grants> | undefined;
    };
    const saltReq = meta.get("origin-salt");
    saltReq.onsuccess = () => {
      storedSalt = saltReq.result;
    };
    const keptReq = meta.get("origin-salt-kept");
    keptReq.onsuccess = () => {
      saltKept = keptReq.result;
    };
    const fileReq = tx.objectStore(LIVE_FILES).get(id);
    fileReq.onsuccess = () => {
      liveFile = fileReq.result as LiveFile | undefined;
      if (!liveFile) return;
      const appReq = tx.objectStore(APPS).get(liveFile.app);
      appReq.onsuccess = () => {
        installed = appReq.result as InstalledApp | undefined;
      };
    };
  });
}

/** The grants `app` launches with, `read` being those of the build that was here (`was`): an update's signer has its own. An app that declares the local network is asked about here, before it runs. */
export async function grantsToOpen(app: InstalledApp, was: InstalledApp, read: Grants): Promise<Grants> {
  if (declaredBy(app, "local-network")) {
    await requestPermission(app, "local-network");
    return grantsOf(app.bundleId);
  }
  return app.bundleId === was.bundleId ? read : grantsOf(app.bundleId);
}

/** File `id` showed (its tab selected, or beside in the side window): Home's recent files and opening its app come back to it. */
export function markOpened(id: string) {
  // Built-in tabs (start pages) are not live files.
  if (isBuiltinId(id)) return;
  void getLiveFile(id).then((g) => {
    if (g) void updateLiveFile(g.id, { openedAt: Date.now() });
  });
}
