// An app's own files (01-spec/01-app-files.md, "List and Recent"): appos.files.list(), recent() and
// open(address). An app may list the files of its own type (its DID) that the person can reach, on every host and
// this device, and only what they are: name, folder, host, when it changed and was opened here, whether it is
// shared, and its address. Never their data, and never a LiveWorker's id or a live file's id: the shell opens one,
// given its address, after finding that address among this app's files the person can reach. Anything else
// (another app's file, one they can't reach, an address that names nothing) gets the one answer "no-file". Other
// apps' files reach an app only through the shell's Open and New dialogs (src/lib/picker.ts).
import type { AppSummary, InstalledApp } from "./apps";
import { backendApp, listLiveWorkers } from "./backend";
import { cloudTree, loadAccount } from "./cloud";
import { fileUrl, homeFiles, hostLabel, type HomeFile, type HostFolder, type HostName } from "./files";
import { hiddenLiveWorkers, liveFilesOf, type LiveFile } from "./live-files";
import type { LiveWorkerEntry } from "./live-workers/hosts";
import { CLOUD } from "./live-workers/model";
import { base64url } from "../share/protocol";

/** One of the app's files, as appos.files.list() and recent() answer: what it is and where, never its data. */
export interface AppFile {
  name: string;
  /** Its folder's path on its host ("Work/Plans"); "" at the top, and for a file someone shared with the person. */
  folder: string;
  /** Where it is, as people read it: "appOS cloud", "This device" or a host's name. */
  host: string;
  /** When it last changed, to the minute, when its host keeps that (the appOS cloud does). */
  updatedAt?: number;
  /** When the person last opened it on this device. */
  openedAt?: number;
  /** Someone besides its owner is in it, it is someone else's, or it is shared by link. */
  shared: boolean;
  /** What appos.files.open() takes: its address, or a stand-in while it has none (see standIn). */
  address: string;
}

/** An app file and the Home file it is, which never leaves the shell. */
export interface Own {
  entry: AppFile;
  file: HomeFile;
}

/**
 * A file without an address yet (on another host, or on this device): a stand-in only open() takes, made from its
 * app and its id (the same on every device for a LiveWorker), but not the id: nothing opens it but the shell.
 */
export async function standIn(did: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${did}\n${key}`));
  return `appos:file:${base64url(new Uint8Array(digest).slice(0, 16))}`;
}

/** A folder's path from its host's top ("Work/Plans"), "" at the top or for a folder it doesn't know. */
function folderPath(folders: readonly HostFolder[], id: string | undefined, host = CLOUD): string {
  const byId = new Map(folders.filter((f) => f.host === host).map((f) => [f.id, f]));
  const names: string[] = [];
  for (let at = id, n = 0; at && n < 64; n++) {
    const f = byId.get(at);
    if (!f) break;
    names.unshift(f.name);
    at = f.parent;
  }
  return names.join("/");
}

/**
 * The app's files the person can reach, from its Home files (appHomeFiles): its type (DID), and on a host only those a
 * host lists for them (a LiveWorker this device only remembers may be gone or no longer shared). No workspaces.
 */
export async function ownFiles(did: string, files: readonly HomeFile[], folders: readonly HostFolder[], origin: string): Promise<Own[]> {
  const reachable = files.filter((f) => f.app.bundleId === did && !f.workspace && !f.install && (!f.liveWorker || f.role !== undefined));
  return Promise.all(
    reachable.map(async (f) => ({
      file: f,
      entry: {
        name: f.title,
        // The person's own folders; someone else's file is in none of theirs.
        folder: f.role === "owner" ? folderPath(folders, f.folder, f.host) : "",
        host: hostLabel(f.host),
        ...(f.updated !== undefined ? { updatedAt: f.updated } : {}),
        ...(f.liveFile && f.at !== undefined ? { openedAt: f.at } : {}),
        shared: !!(f.liveFile?.live || f.shared || (f.role && f.role !== "owner")),
        address: fileUrl(f, origin) ?? (await standIn(did, f.key)),
      },
    })),
  );
}

/** A folder path as the app may write it ("/Work/Plans/"): its names, "/" between; case doesn't count. */
const cleanFolder = (p: string) => p.split("/").map((s) => s.trim()).filter(Boolean).join("/").toLowerCase();

/** appos.files.list(): every one, or those in `folder` ("" the top), by name. */
export function listOwn(own: readonly Own[], folder?: string): AppFile[] {
  const want = folder === undefined ? undefined : cleanFolder(folder);
  return own
    .filter((o) => want === undefined || o.entry.folder.toLowerCase() === want)
    .map((o) => o.entry)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || a.host.localeCompare(b.host));
}

export const RECENT_LIMIT = { default: 10, max: 50 };

/** appos.files.recent(): those opened on this device, newest first, at most `limit`. */
export function recentOwn(own: readonly Own[], limit: unknown = RECENT_LIMIT.default): AppFile[] {
  const n = typeof limit === "number" && Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), RECENT_LIMIT.max) : RECENT_LIMIT.default;
  return own
    .filter((o) => o.entry.openedAt !== undefined)
    .sort((a, b) => b.entry.openedAt! - a.entry.openedAt!)
    .slice(0, n)
    .map((o) => o.entry);
}

/** How many files an app's start page lists under Recent. */
export const START_RECENT = 8;

/**
 * An app's start page (src/start): Recent, the files opened on this device, newest first, at most START_RECENT; and
 * All files, by name. In each, a home file (appos.home) comes first.
 */
export function startLists(own: readonly Own[]): { recent: Own[]; all: Own[] } {
  const at = new Map(own.map((o) => [o.entry.address, o]));
  const homeFirst = (entries: AppFile[]) => {
    const list = entries.map((e) => at.get(e.address)!);
    return [...list.filter((o) => o.file.home), ...list.filter((o) => !o.file.home)];
  };
  return { recent: homeFirst(recentOwn(own, START_RECENT)), all: homeFirst(listOwn(own)) };
}

/** appos.files.open(address): the app's own file there, or undefined (another app's, one they can't reach, nothing). */
export function ownAt(own: readonly Own[], address: unknown): HomeFile | undefined {
  return typeof address === "string" ? own.find((o) => o.entry.address === address)?.file : undefined;
}

/**
 * One app's files as Home lists them, but each on its own: a workspace (a file on this device naming several) doesn't
 * stand in for the files it names here.
 */
export function appHomeFiles(
  app: AppSummary,
  liveFiles: readonly LiveFile[],
  liveWorkers: LiveWorkerEntry[],
  hidden: ReadonlySet<string>,
  named: ReadonlyMap<string, HostName>,
): HomeFile[] {
  return homeFiles([app], liveFiles.filter((g) => g.app === app.id && !g.actors), new Map([[app.id, liveWorkers]]), hidden, [], named);
}

/** The app's files the person can reach now: its LiveWorkers on every host, its files on this device, their names and folders. */
export async function loadOwnFiles(app: InstalledApp): Promise<Own[]> {
  const [liveWorkers, liveFiles, hidden, tree] = await Promise.all([
    listLiveWorkers(backendApp(app)),
    liveFilesOf(app.id),
    hiddenLiveWorkers(),
    // Each cloud file's name, folder and address there, and the person's folders.
    loadAccount()
      .then((a) => (a.status === "signed-in" ? cloudTree() : { files: [], folders: [] }))
      .catch(() => ({ files: [], folders: [] })),
  ]);
  const named = new Map(tree.files.map((f) => [f.id, { title: f.title, folder: f.folder, path: f.path }]));
  return ownFiles(app.bundleId, appHomeFiles(app, liveFiles, liveWorkers, hidden, named), tree.folders.map((f) => ({ ...f, host: CLOUD })), location.origin);
}
