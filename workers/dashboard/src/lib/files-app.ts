// The Files app (apps/examples/gallery/docs/01-spec/01-app-files.md, "The Files app"): a real app from
// the App Store, and the only one that may list the user's files across
// apps. It sees where each file is (host, folder, app, name, size, when),
// never its data, and can ask the shell to open one in its own app, rename,
// move, share or delete it, and keep its host's folders and Trash. The
// capability is the shell's to give, by DID: no prompt, no grant in Settings.
// The DID is a did:web on appOS's own domain, so only appOS's key signs a
// bundle that passes as it.
import { getApp, listApps } from "./apps";
import { forkPlan } from "./file-fork";
import { forkFile } from "./fork";
import { CloudError, driveChange, dropCloudTreeCache } from "./cloud";
import { liveWorkerHosts } from "./live-workers/hosts";
import { CLOUD, purgeAt } from "./live-workers/model";
import { DEVICE, deleteFile, deleteKind, fileIndex, liveFileForLiveWorker, loadAllFiles, loadFileTree, openHomeFile, purgeFile, restoreFile, type HomeFile } from "./files";
import type { FileIndex, TrashedFile } from "../../../../packages/appos-client/src/index.ts";
import { createAnyFile } from "./picker";
import { updateLiveFile, type Eraser } from "./live-files";
import { setOpenWeb } from "./open-web";

/** The Files app's DID: the one app the shell gives appos.files to, and Home's dock keeps. */
export const FILES_APP_DID = "did:web:appos.assistant-ui.workers.dev:apps:files";

/** Whether the app with this DID may list every file (appos.files.all) and open one in its app. */
export function mayListFiles(did: string): boolean {
  return did === FILES_APP_DID;
}

/** appos.files.all(): every file on every host and the hosts' folders, read-only; not the Files app's own (`self`, its DID). */
export async function allFiles(self: string): Promise<FileIndex> {
  const [t, apps] = await Promise.all([loadFileTree(), listApps()]);
  return fileIndex(t.files.filter((f) => f.app.bundleId !== self), liveWorkerHosts().map((h) => h.id), t.folders, apps);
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


const DOES = { trash: "moves it to Trash", delete: "deletes it for good", remove: "removes it from Files on this device" };
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const gone = () => new CloudError("no-file", "That file is gone.");

/** What the Files app may do to the files it lists (appos.files.*), given the shell's eraser and Share sheet. */
interface FilesOps {
  erase: Eraser;
  /** Opens the shell's Share sheet on a cloud file of an app on this device. */
  share(appId: string, liveWorker: string, title: string): void;
  /** Opens the shell's History sheet on a cloud file of an app on this device. */
  history(appId: string, liveWorker: string, title: string): void;
  /** Opens a live file in its app's tab. */
  open(liveFile: string): void;
  /** appOS's own question to the file's owner before a copy of it goes into `fork`, a fork of its app. */
  askFork(fork: { name: string; icon?: string; key: string }, fileName: string): Promise<boolean>;
}

/** A cloud file the user owns, which their Drive names and places; or the reason it isn't. */
function owned(f: HomeFile, what: string): string {
  if (f.host !== CLOUD || !f.liveWorker || f.workspace) throw new CloudError("unsupported", `Files on ${f.host === DEVICE ? "this device" : f.host} can't be ${what} yet.`);
  if (f.role !== "owner" || f.install) throw new CloudError("forbidden", `Only its owner can ${what === "moved" ? "move" : "rename"} ${f.title}.`);
  return f.liveWorker;
}

/**
 * appos.files.rename / move / delete / share / history / fork / trash / restore / purge, and folders (mkdir, folder, rmdir), for the
 * Files app only. A file is named by the key appos.files.all() gave it. Throws a CloudError the app shows.
 */
export async function filesChange(self: string, msg: Record<string, unknown>, ops: FilesOps): Promise<Record<string, unknown>> {
  const op = str(msg.op);
  if (op === "trash" || op === "restore" || op === "purge" || op === "empty") {
    const { trash } = await loadFileTree();
    if (op === "trash") {
      const list: TrashedFile[] = trash
        .filter((t) => t.app.bundleId !== self)
        .map((t) => ({
          key: t.key,
          title: t.title,
          app: { did: t.app.bundleId, name: t.app.name, ...(t.app.icon ? { icon: t.app.icon } : {}) },
          host: CLOUD,
          deleted: t.deleted,
          purgeAt: purgeAt(t.deleted),
        }));
      return { files: list };
    }
    if (op === "empty") {
      // Empty Trash: every file in it, for good. `files`: the ones the person was shown (key and when deleted); only
      // those go, and none when one of them changed since (restored, or deleted again).
      const all = trash.filter((t) => t.app.bundleId !== self);
      const shown = Array.isArray(msg.files) ? (msg.files as { key?: unknown; deleted?: unknown }[]) : undefined;
      if (shown && shown.some((s) => !all.some((t) => t.key === s?.key && t.deleted === s?.deleted))) {
        throw new CloudError("changed", "Trash changed since it was listed. Nothing was deleted.");
      }
      for (const t of all) if (!shown || shown.some((s) => s.key === t.key)) await purgeFile(t);
      return {};
    }
    const t = trash.find((x) => x.key === msg.key);
    if (!t) throw gone();
    await (op === "restore" ? restoreFile(t) : purgeFile(t));
    return {};
  }
  if (op === "mkdir" || op === "folder" || op === "rmdir") {
    if (msg.host !== CLOUD) throw new CloudError("unsupported", "Only the appOS cloud keeps folders yet.");
    const r = await driveChange(
      op === "mkdir"
        ? { op, name: msg.name, parent: str(msg.parent) ?? "" }
        : op === "folder"
          ? { op, id: msg.id, ...(msg.name !== undefined ? { name: msg.name } : {}), ...(str(msg.parent) !== undefined ? { parent: msg.parent } : {}) }
          : { op, id: msg.id },
    );
    return r.folder ? { folder: { ...r.folder, host: CLOUD } } : {};
  }
  if (op === "new") {
    // The shell's New dialog, at the Files app's host and folder; the user picks the app. Opens it in that app.
    const made = await createAnyFile({ host: str(msg.host) ?? CLOUD, folder: str(msg.folder) ?? "" });
    if (!made) throw new CloudError("cancelled", "No file was made.");
    ops.open(await liveFileForLiveWorker(made.app, made.id, "new", made.title));
    return {};
  }
  // The name the Files app showed is checked against the cloud's names now, not a listing from moments ago.
  if (typeof msg.from === "string") dropCloudTreeCache();
  const all = await loadAllFiles();
  const f = all.find((x) => x.key === msg.key && x.app.bundleId !== self);
  if (!f) throw gone();
  // The Files app says what it showed: the name it asked about, and when the file was opened (a file on this device).
  // When that's no longer this file (renamed elsewhere, or a new file that took a deleted one's id), nothing happens.
  if (typeof msg.from === "string" && msg.from !== f.title) throw new CloudError("changed", `That file is called ${f.title} now. Nothing was done.`);
  if (typeof msg.at === "number" && !f.liveWorker && f.liveFile && f.liveFile.createdAt > msg.at) throw gone();
  switch (op) {
    case "rename": {
      if (!f.liveWorker && f.liveFile && !f.workspace) {
        // This device keeps no folders: a name unique among its files.
        const name = str(msg.name)?.replace(/\s+/g, " ").trim().slice(0, 120) ?? "";
        if (!name || /[/\\]/.test(name)) throw new CloudError("bad-name", 'Give it a name without "/".');
        const taken = all.some((x) => x.host === DEVICE && x.key !== f.key && x.title.toLowerCase() === name.toLowerCase());
        if (taken) throw new CloudError("name-taken", `There's already "${name}" on this device.`);
        await updateLiveFile(f.liveFile.id, { title: name });
        return { title: name };
      }
      const id = owned(f, "renamed");
      // The Drive checks the name again as it writes: another change may have landed since the read above.
      const r = await driveChange({ op, app: f.app.bundleId, id, name: msg.name, ...(typeof msg.from === "string" ? { from: msg.from } : {}) });
      // Its tab and Home show the new name too.
      if (f.liveFile && r.file) await updateLiveFile(f.liveFile.id, { title: r.file.name });
      return { title: r.file?.name };
    }
    case "move": {
      const id = owned(f, "moved");
      await driveChange({ op, app: f.app.bundleId, id, folder: str(msg.folder) ?? "", ...(typeof msg.from === "string" ? { from: msg.from } : {}) });
      return {};
    }
    case "delete": {
      // Owner: Trash in the cloud, for good elsewhere; anyone else: off their view here (the file stays).
      const kind = deleteKind(f);
      // The Files app says what it showed the person; when that's no longer what Delete does, nothing happens.
      if (msg.expect !== undefined && msg.expect !== kind) throw new CloudError("changed", `${f.title} changed: deleting it now ${DOES[kind]}. Nothing was done.`, { kind });
      await deleteFile(f, ops.erase);
      return { kind };
    }
    case "share": {
      if (f.host !== CLOUD || !f.liveWorker || f.workspace || f.install) throw new CloudError("unsupported", "Only files in the appOS cloud are shared with people yet.");
      ops.share(f.app.id, f.liveWorker, f.title);
      return {};
    }
    case "history": {
      if (f.host !== CLOUD || !f.liveWorker || f.workspace || f.install) throw new CloudError("unsupported", "Only files in the appOS cloud keep version history yet.");
      ops.history(f.app.id, f.liveWorker, f.title);
      return {};
    }
    case "fork": {
      // A copy on the file's host: a duplicate, or into an installed fork of its app once its owner says yes here.
      const plan = forkPlan(f, await listApps(), msg.into);
      if ("error" in plan) throw new CloudError(plan.error, plan.message);
      if (plan.into && !(await ops.askFork(plan.into, f.title))) throw new CloudError("cancelled", "Nothing was copied.");
      const copy = await forkFile(f.app.id, plan.liveWorker, plan.into?.id);
      dropCloudTreeCache();
      return { title: copy.title };
    }
  }
  throw new CloudError("bad-request", "Not something Files can do.");
}
