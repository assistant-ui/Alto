// The Files app (01-spec/01-app-files.md, "The Files app"): a real app from
// the App Store, and the only one that may list the user's files across
// apps. It sees where each file is (host, app, title, size, when), never its
// data, and can ask the shell to open one in its own app. The capability is
// the shell's to give, by DID: no prompt, no grant in Settings. The DID is a
// did:web on appOS's own domain, so only appOS's key signs a bundle that
// passes as it.
import { getApp } from "./apps";
import { liveWorkerHosts } from "./live-workers/hosts";
import { fileIndex, loadAllFiles, openHomeFile, type FileIndex } from "./files";
import { setOpenWeb } from "./open-web";

export const FILES_APP_DID = "did:web:appos.assistant-ui.workers.dev:apps:files";

/** Dev builds only (the e2e suite signs its own copy with a did:key): a DID that passes as the Files app. */
export const DEV_FILES_DID = "appos:dev-files-did";

/** Whether the app with this DID may list every file (appos.files.all) and open one in its app. */
export function mayListFiles(did: string): boolean {
  if (did === FILES_APP_DID) return true;
  if (!import.meta.env.DEV) return false;
  try {
    return localStorage.getItem(DEV_FILES_DID) === did;
  } catch {
    return false;
  }
}

/** appos.files.all(): every file on every host, read-only; not the Files app's own (`self`, its DID). */
export async function allFiles(self: string): Promise<FileIndex> {
  return fileIndex((await loadAllFiles()).filter((f) => f.app.bundleId !== self), liveWorkerHosts().map((h) => h.id));
}

/** appos.files.openInApp(key): the live file to open, for a file appos.files.all() listed. */
export async function liveFileToOpen(key: string): Promise<string | undefined> {
  const f = (await loadAllFiles()).find((x) => x.key === key);
  return f && openHomeFile(f);
}

/** appos.files.closeOpenWeb(key): closes a file appos.files.all() listed as open to the web. False when it's gone. */
export async function closeOpenWebOf(key: string): Promise<boolean> {
  const f = (await loadAllFiles()).find((x) => x.key === key);
  const app = f?.liveWorker && f.app.id ? await getApp(f.app.id) : undefined;
  if (!f?.liveWorker || !app) return false;
  await setOpenWeb(app, f.liveWorker, false);
  return true;
}
