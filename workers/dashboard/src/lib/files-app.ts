// The Files app: a real app from
// the App Store, and with Browse (apps/browse, the same files as a file manager
// with a sidebar shows them) the only one that may list the user's files across
// apps. It sees where each file is (host, folder, app, name, size, when),
// never its data, which apps are here and what is on Home, and can ask the shell to open one in its own app, rename,
// move, share or delete it, and keep its host's folders and Trash. The
// capability is the shell's to give, by DID: no prompt, no grant in Settings.
// The DID is a did:web on Alto's own domain, so only Alto's key signs a
// bundle that passes as it.
import { addHomePin, getApp, getHomeLayout, getHomePins, listApps, pinKey, type AppSummary } from "./apps";
import { forkPlan } from "./file-fork";
import { forkFile } from "./fork";
import { callByDid } from "./backend";
import { CloudError, driveChange, dropCloudTreeCache, filesUnread } from "./cloud";
import { liveWorkerHosts } from "./live-workers/hosts";
import { CLOUD, purgeAt } from "./live-workers/model";
import { DEVICE, deleteFile, deleteKind, fileIndex, filesSoFar, findFile, hasHistory, hostsOf, liveFileForLiveWorker, loadFileTree, loadTrash, mustAnswer, openApp, openHomeFile, purgeFile, restoreFile, type HomeFile } from "./files";
import type { FileIndex, TrashedFile } from "../../../../packages/sdk/src/index.ts";
import { createAnyFile, isCloudDraft } from "./picker";
import { updateLiveFile, type Eraser } from "./live-files";
import { openWebTarget } from "./open-web-close.ts";
import { removalOf } from "./remove-app";
import { mayListFiles, slotKeys } from "./public-apps";
import { storeOpen } from "./catalog";
import { STORE_ID } from "./tab-ids";

/**
 * The first build of Browse that lists again while a host is still being asked. An older one shows the first answer as
 * all there is, so it still gets the whole list, once every host has answered or been given up on.
 */
export const BROWSE_ASKS_AGAIN = 10;

/** What the key of an app in alto.files.all() begins with, before its id here. The App Store's is STORE_ID. */
const APP = "app:";
/** An app on this device, as alto.files.all() lists it. Read by Browse alone (apps/browse/src/files.ts), in no SDK type yet. */
interface ListedApp {
  /** What alto.files.openInApp() opens it by. */
  key: string;
  did: string;
  name: string;
  icon?: string;
  description?: string;
  version?: string;
  added: number;
  /** It is on Home. A file or a folder that is says so too. */
  onHome?: true;
}

/**
 * alto.files.all(): every file on every host and the hosts' folders, read-only (a draft's `location` says it is one); not
 * the file apps' own (the caller's, `self`, and the other's). With them, the apps here but the file apps, which of it all is
 * on Home, in the grid or the dock, and whether the person has the App Store. `soFar`: what is known within a moment,
 * each host still being asked or out of reach marked.
 */
export async function allFiles(self: string, soFar = false): Promise<FileIndex & { apps: ListedApp[]; store?: true }> {
  const [t, apps, { hidden }, pins] = await Promise.all([soFar ? filesSoFar() : loadFileTree(), listApps(), getHomeLayout(), getHomePins()]);
  const index = fileIndex(t.files.filter((f) => f.app.bundleId !== self && !mayListFiles(f.app.bundleId)), liveWorkerHosts().map((h) => h.id), t.folders, apps, t.states);
  const off = new Set(hidden);
  const pinned = new Set(pins.map((p) => p.key).filter((key) => !off.has(key)));
  // A pin names a file by its key, or by its live file here.
  const filesOn = new Set(t.files.filter((f) => [f.key, f.liveFile?.id].some((id) => id && pinned.has(pinKey({ kind: "file", id })))).map((f) => f.key));
  const slots = slotKeys(apps);
  const appOn = (a: AppSummary) => ![a.id, slots.get(a.id)].some((key) => key && off.has(key));
  const onHome = { onHome: true as const };
  return {
    ...index,
    ...((await storeOpen()) ? { store: true } : {}),
    files: index.files.map((f) => ({ ...f, ...(filesOn.has(f.key) ? onHome : {}) })),
    folders: index.folders.map((d) => ({ ...d, ...(pinned.has(pinKey({ kind: "folder", ...d })) ? onHome : {}) })),
    apps: apps
      .filter((a) => !mayListFiles(a.bundleId) && !removalOf(a.id))
      .map((a) => ({
        key: APP + a.id,
        did: a.bundleId,
        name: a.name,
        ...(a.icon ? { icon: a.icon } : {}),
        ...(a.description ? { description: a.description } : {}),
        ...(a.version ? { version: a.version } : {}),
        added: a.addedAt,
        ...(appOn(a) ? onHome : {}),
      })),
  };
}

/** alto.files.openInApp(key): the live file to open, for a file alto.files.all() listed; for an app, what opening it from Home opens. */
export async function liveFileToOpen(key: string): Promise<string | undefined> {
  if (key.startsWith(APP)) {
    const id = key.slice(APP.length);
    if (id === STORE_ID) return id;
    if (!(await getApp(id))) throw new CloudError("no-app", "That app is gone.");
    const tab = await openApp(id);
    if (!tab) throw new CloudError("cancelled", "Nothing was opened.");
    return tab;
  }
  const f = await findFile(key);
  return f && openHomeFile(f);
}

/** alto.files.closeOpenWeb(key): closes a file alto.files.all() listed as open to the web. False when it's gone. */
export async function closeOpenWebOf(key: string): Promise<boolean> {
  // By the file's app's DID, whether the app is on this device or not: the cloud closes it without a build.
  const tree = await loadFileTree([]);
  mustAnswer(tree, key);
  const target = openWebTarget(tree.files, key);
  if (!target) return false;
  if (target !== "closed") await callByDid(target.did, target.liveWorker, "_openweb", { open: false });
  return true;
}


const DOES = { trash: "moves it to Trash", delete: "deletes it for good", remove: "removes it from Files on this device" };
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const gone = () => new CloudError("no-file", "That file is gone.");

/** What the Files app may do to the files it lists (alto.files.*), given the shell's eraser and Share sheet. */
interface FilesOps {
  erase: Eraser;
  /** Opens the shell's Share sheet on a cloud file of an app on this device, a draft once it is saved. */
  share(appId: string, liveWorker: string, title: string): Promise<void>;
  /** Opens the shell's History sheet on a file the person owns, on a host that keeps its history. */
  history(appId: string, liveWorker: string, title: string): void;
  /** Opens a live file in its app's tab. */
  open(liveFile: string): void;
  /** Alto's own question to the file's owner before a copy of it goes into `fork`, a fork of its app. */
  askFork(fork: AppSummary, fileName: string): Promise<boolean>;
  /** Alto's own question before the app's delete of `file`, naming the app that asks (delete-question.ts). */
  askDelete(file: HomeFile): Promise<boolean>;
}

/** A cloud file the user owns, which their Drive names and places; or the reason it isn't. */
function owned(f: HomeFile, what: string): string {
  if (f.host !== CLOUD || !f.liveWorker || f.workspace) throw new CloudError("unsupported", `Files on ${f.host === DEVICE ? "this device" : f.host} can't be ${what} yet.`);
  if (f.role !== "owner" || f.install) throw new CloudError("forbidden", `Only its owner can ${what === "moved" ? "move" : "rename"} ${f.title}.`);
  return f.liveWorker;
}

/**
 * alto.files.rename / move / delete / share / history / fork / trash / restore / purge / addToHome, and folders (mkdir, folder,
 * rmdir), for the Files app only. A file is named by the key alto.files.all() gave it. Throws a CloudError the app shows.
 * `own`: any other app, on one of its own files (src/lib/sandbox.ts gives its key): rename, move, delete and share alone.
 */
export async function filesChange(self: string, msg: Record<string, unknown>, ops: FilesOps, own = false): Promise<Record<string, unknown>> {
  const op = str(msg.op);
  if (op === "trash" || op === "restore" || op === "purge" || op === "empty") {
    // What changes Trash reads it afresh.
    const now = op === "trash" ? undefined : await loadFileTree([]);
    if (now?.states.has(CLOUD)) throw filesUnread();
    const trash = now ? now.trash : await loadTrash();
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
    if (msg.host !== CLOUD) throw new CloudError("unsupported", "Only the Alto cloud keeps folders yet.");
    const r = await driveChange(
      op === "mkdir"
        ? { op, name: msg.name, parent: str(msg.parent) ?? "" }
        : op === "folder"
          ? { op, id: msg.id, ...(msg.name !== undefined ? { name: msg.name } : {}), ...(str(msg.parent) !== undefined ? { parent: msg.parent } : {}) }
          : { op, id: msg.id },
    );
    return r.folder ? { folder: { ...r.folder, host: CLOUD } } : {};
  }
  if (op === "home") {
    // Add to Home: an icon there for a file (by its key) or a folder (by its host and id), which opens it (apps.ts
    // HomePin). Home keeps its name and where it is, nothing of what is in it. `added`: false when it was there already.
    if (typeof msg.id === "string") {
      const host = str(msg.host) ?? CLOUD;
      const tree = await loadFileTree([]);
      if (tree.states.has(host)) throw filesUnread([host]);
      const folder = tree.folders.find((d) => d.host === host && d.id === msg.id);
      if (!folder) throw new CloudError("no-folder", "That folder is gone.");
      return { added: await addHomePin({ kind: "folder", id: folder.id, host, name: folder.name }) };
    }
    const f = await findFile(msg.key);
    if (!f || f.app.bundleId === self) throw gone();
    return { added: await addHomePin({ kind: "file", id: f.key, name: f.title, app: f.app.bundleId }) };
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
  const tree = await loadFileTree(hostsOf(msg.key));
  mustAnswer(tree, msg.key);
  const all = tree.files;
  const f = all.find((x) => x.key === msg.key && (x.app.bundleId === self) === own);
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
        if (!name || /[/\\]/.test(name)) throw new CloudError("bad-name", 'Give it a name, without "/" or "\\".');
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
      const r = await driveChange({ op, app: f.app.bundleId, id, folder: str(msg.folder) ?? "", ...(typeof msg.from === "string" ? { from: msg.from } : {}) });
      // A draft is saved there, maybe under the next free name.
      if (f.draft && f.liveFile && r.file) await updateLiveFile(f.liveFile.id, { title: r.file.name });
      return {};
    }
    case "delete": {
      // Owner: Trash in the cloud, for good elsewhere; anyone else: off their view here (the file stays).
      const kind = deleteKind(f);
      // `expect`: what the caller's own question said Delete does (the start page's; Files builds before Dec 18, 2026).
      // When that's no longer so, nothing happens. With none, the shell asks here, saying what it does to this file.
      if (msg.expect !== undefined && msg.expect !== kind) throw new CloudError("changed", `${f.title} changed: deleting it now ${DOES[kind]}. Nothing was done.`, { kind });
      if (msg.expect === undefined && !(await ops.askDelete(f))) throw new CloudError("cancelled", "Nothing was deleted.");
      await deleteFile(f, ops.erase);
      return { kind };
    }
    case "share": {
      if (f.host !== CLOUD || !f.liveWorker || f.workspace || f.install) throw new CloudError("unsupported", "Only files in the Alto cloud are shared with people yet.");
      // Throws while the cloud can't say whether it is a draft. What then opens isn't waited for: the person takes their time.
      await isCloudDraft(f.liveWorker);
      void ops.share(f.app.id, f.liveWorker, f.title);
      return {};
    }
    case "history": {
      // The host holds to it too (workers/cloud/history.ts).
      if (!hasHistory(f) || !f.liveWorker) throw new CloudError("unsupported", `Alto shows you no history of ${f.title}.`);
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
