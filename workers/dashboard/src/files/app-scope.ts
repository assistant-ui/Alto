// An app's own files (the frame protocol, "Files & storage"): alto.files.list(), recent() and
// open(address). An app may list the files of its own type (its DID) that the person can reach, on every host and
// this device, and only what they are: name, folder, host, when it changed and was opened here, whether it is
// shared, and its address. Never their data, and never a LiveWorker's id or a live file's id: the shell opens one,
// given its address, after finding that address among this app's files the person can reach. Anything else
// (another app's file, one they can't reach, an address that names nothing) gets the one answer "no-file", but while a
// host that may have it doesn't answer: "unreachable". Other
// apps' files reach an app only as names and links (linksFor), once the person allowed it that ("names").
import { byName, moveTargets } from "alto-ui/files";
import { getApp, listApps } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { assistantNow } from "../agents/assistant/assistant";
import { backendApp } from "../runtime/backend/app";
import { chatNames } from "../runtime/live-workers/files";
import type { AppFile, Linkable } from "../../../../packages/sdk/src/index.ts";
import { loadFileTree } from "./listing/tree";
import { hiddenLiveWorkers, liveFilesOf, type LiveFile } from "./livefile/records";
import type { LiveWorkerEntry } from "../runtime/live-workers/hosts";
import { CLOUD } from "../../../../packages/protocol/src/live-workers";
import { mayListFiles } from "../apps/catalog/public-apps";
import { shownName } from "../../../../packages/protocol/src/shown-name";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys";
import { hostLabel } from "./location";
import { folderNames, homeFiles, type HomeFile, type HostFolder, type HostName } from "./listing/entries";
import { fileUrl, isShared } from "./listing/file-index";
import { liveWorkerLink } from "./sharing/links";
import { filesUnread } from "./listing/unread";
import { appListing, ownCloudFolders, type AppListing } from "./listing/own-cloud";
import { nameKey } from "../../../../packages/protocol/src/file-names";
import { CloudError } from "../platform/cloud/request";

/** An app file and the Home file it is, which never leaves the shell. `standIn`: what an app gets where it can't have the file's address. */
export interface Own {
  entry: AppFile;
  file: HomeFile;
  standIn: string;
}

/**
 * For a file without an address yet (on another host, or on this device), and in a page that has its address as another
 * file's (give): a stand-in only the app's own alto.files calls take, made from its app and its id (the same on every
 * device for a LiveWorker), but not the id: nothing opens it but the shell.
 */
async function standIn(did: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${did}\n${key}`));
  return `appos:file:${toBase64Url(new Uint8Array(digest).slice(0, 16))}`;
}

/** A folder's path from its host's top ("Work/Plans"), "" at the top or for a folder it doesn't know. */
const folderPath = (folders: readonly HostFolder[], id: string | undefined, host = CLOUD) => folderNames(folders, id, host).join("/");

/**
 * The app's files the person can reach, from its Home files (appHomeFiles): its type (DID), and on a host only those a
 * host lists for them (a LiveWorker this device only remembers may be gone or no longer shared). No workspaces.
 * `known`: the app may know who the person is; else their own files' addresses, which start with their
 * handle, are stand-ins.
 */
async function ownFiles(did: string, known: boolean, files: readonly HomeFile[], folders: readonly HostFolder[], origin: string): Promise<Own[]> {
  const reachable = files.filter((f) => f.app.bundleId === did && !f.workspace && !f.install && (!f.liveWorker || f.role !== undefined));
  return Promise.all(
    reachable.map(async (f) => {
      const own = await standIn(did, f.key);
      return {
        file: f,
        standIn: own,
        entry: {
          name: f.title,
          // The person's own folders; someone else's file is in none of theirs.
          folder: f.role === "owner" ? folderPath(folders, f.folder, f.host) : "",
          host: hostLabel(f.host),
          ...(f.updated !== undefined ? { updatedAt: f.updated } : {}),
          ...(f.liveFile && f.at !== undefined ? { openedAt: f.at } : {}),
          shared: isShared(f),
          address: (known || f.role !== "owner" ? fileUrl(f, origin) : undefined) ?? own,
          // On a host: the LiveWorker the app reads it through, for its own start page.
          ...(f.liveWorker ? { actor: f.liveWorker } : {}),
          // Somebody named it, not the app's own title: for a title that goes with the name (Pages; in no SDK type yet).
          ...(f.named ? { named: true as const } : {}),
        },
      };
    }),
  );
}

/** A folder path as the app may write it ("/Work/Plans/"): its names, "/" between, as a folder tells them apart (nameKey). */
const cleanFolder = (p: string) => nameKey(p.split("/").map((s) => s.trim()).filter(Boolean).join("/"));

/** alto.files.list(): every one, or those in `folder` ("" the top), by name. */
export function listOwn(own: readonly Own[], folder?: string): AppFile[] {
  const want = folder === undefined ? undefined : cleanFolder(folder);
  return own
    .filter((o) => want === undefined || nameKey(o.entry.folder) === want)
    .map((o) => o.entry)
    .sort((a, b) => byName(a.name, b.name) || a.host.localeCompare(b.host));
}

const RECENT_LIMIT = { default: 10, max: 50 };

/** alto.files.recent(): those opened on this device, newest first, at most `limit`. */
export function recentOwn(own: readonly Own[], limit: unknown = RECENT_LIMIT.default): AppFile[] {
  const n = typeof limit === "number" && Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), RECENT_LIMIT.max) : RECENT_LIMIT.default;
  return own
    .filter((o) => o.entry.openedAt !== undefined)
    .sort((a, b) => b.entry.openedAt! - a.entry.openedAt!)
    .slice(0, n)
    .map((o) => o.entry);
}

/** How many files an app's start page lists under Recent. */
const START_RECENT = 8;

/**
 * An app's start page: Recent, the files opened on this device, newest first, at most START_RECENT; and
 * All files, by name. In each, a home file (alto.home) comes first.
 */
export function startLists(own: readonly Own[]): { recent: Own[]; all: Own[] } {
  const at = new Map(own.map((o) => [o.entry.address, o]));
  const homeFirst = (entries: AppFile[]) => {
    const list = entries.map((e) => at.get(e.address)!);
    return [...list.filter((o) => o.file.home), ...list.filter((o) => !o.file.home)];
  };
  return { recent: homeFirst(recentOwn(own, START_RECENT)), all: homeFirst(listOwn(own)) };
}

/**
 * alto.files.links(): what the person can go to outside the app, by name: the other apps' files, the last opened here
 * first, then the other apps here in Home's order, then their conversations in Chat. A file is by its id, not its address: the
 * link outlives a rename and doesn't say whose it is. No draft, which goes when it isn't saved.
 */
export async function linksFor(did: string): Promise<Linkable[]> {
  const [{ files, states }, apps] = await Promise.all([loadFileTree(), listApps()]);
  if (states.get(CLOUD) === "unreachable") throw filesUnread();
  // Chat's one file is the person's conversations. A link opens one only in Chat itself.
  const chat = assistantNow();
  const chats = chat?.own ? files.find((f) => f.app.bundleId === chat.did && f.liveWorker && f.role === "owner") : undefined;
  return [
    ...files.flatMap(({ app, title, liveWorker, role, draft }): Linkable[] =>
      liveWorker && role && !draft && app.bundleId !== did && app.bundleId !== chat?.did && !mayListFiles(app.bundleId)
        ? [{ kind: "file", name: title, url: liveWorkerLink(app.bundleId, liveWorker), app: { did: app.bundleId, name: shownName(app.name, app.bundleId), ...(app.extension ? { ext: app.extension } : {}) } }]
        : [],
    ),
    ...apps.flatMap((app): Linkable[] => {
      const name = shownName(app.name, app.bundleId);
      return app.bundleId !== did && parseDid(app.bundleId) ? [{ kind: "app", name, url: `${location.origin}/a/${encodeURIComponent(app.bundleId)}`, app: { did: app.bundleId, name, ...(app.icon ? { icon: app.icon } : {}) } }] : [];
    }),
    ...(chats && chat?.app ? await chatNames(backendApp((await getApp(chat.app.id))!), chats.liveWorker!) : []).map(
      ({ id, title }): Linkable => ({ kind: "chat", name: title, url: `${location.origin}/chat/${encodeURIComponent(id)}`, app: { did: chat!.did, name: chat!.name } }),
    ),
  ];
}

/**
 * One app's files as the Files app lists them, but each on its own: a workspace (a file on this device naming several) doesn't
 * stand in for the files it names here.
 */
function appHomeFiles(
  app: AppSummary,
  liveFiles: readonly LiveFile[],
  liveWorkers: LiveWorkerEntry[],
  hidden: ReadonlySet<string>,
  named: ReadonlyMap<string, HostName>,
): HomeFile[] {
  return homeFiles([app], liveFiles.filter((g) => g.app === app.id && !g.actors), new Map([[app.id, liveWorkers]]), { hidden }, [], named);
}

/**
 * The cloud folder at `path` ("Work/Plans", "" the top), for an app that moves one of its own files: its id, or
 * undefined when the person has no such folder. Names as a folder tells them apart (nameKey). Throws filesUnread while the cloud can't be read.
 */
export async function ownFolderId(path: string): Promise<string | undefined> {
  const want = cleanFolder(path);
  if (!want) return "";
  const { hostFolders, unread } = await ownCloudFolders();
  if (unread) throw filesUnread();
  return hostFolders.find((f) => f.host === CLOUD && nameKey(folderPath(hostFolders, f.id)) === want)?.id;
}

/** The person's cloud folders, for a start page's Move to folder: each one's id and its path from the top, by path. */
export async function ownFolders(): Promise<{ id: string; path: string }[]> {
  const { hostFolders, unread } = await ownCloudFolders();
  if (unread) throw filesUnread();
  // In the order Files and Library have them.
  return moveTargets({ folders: hostFolders }, CLOUD)
    .filter((f) => f.id)
    .map((f) => ({ id: f.id, path: f.path.join("/") }));
}

/**
 * An app's files the person can reach, without those of hosts that couldn't list their files in full (`missing`)
 * or are still being asked (`loading`).
 */
export interface OwnFiles {
  own: Own[];
  missing: string[];
  loading: string[];
}

/**
 * The app's files the person can reach now: its LiveWorkers on every host, its files on this device, their names and
 * folders. Without the tree even the app's own list can't say which files are drafts, so the cloud counts as missing.
 * `got` hears the files known so far while hosts are still being asked.
 */
export async function loadOwnFiles(app: InstalledApp, got?: (soFar: OwnFiles) => void): Promise<OwnFiles> {
  const now = async ({ hosts, answered, tree }: AppListing): Promise<OwnFiles> => {
    const loading = hosts.filter((host) => !answered.has(host));
    const missing = hosts.filter((host) => answered.has(host) && (!answered.get(host) || (host === CLOUD && !tree)));
    const entries = [...answered].flatMap(([host, list]) => missing.includes(host) ? [] : list ?? []);
    const [liveFiles, hidden] = await Promise.all([liveFilesOf(app.id), hiddenLiveWorkers()]);
    const own = await ownFiles(app.bundleId, !app.fromLink, appHomeFiles(app, liveFiles, entries, hidden, tree?.named ?? new Map()), tree?.hostFolders ?? [], location.origin);
    return { own: own.filter((o) => !missing.includes(o.file.host) && !loading.includes(o.file.host)), missing, loading };
  };
  // Only the newest is heard, and none after the whole.
  let latest = 0;
  const all = await appListing(backendApp(app), got && ((part) => {
    const mine = ++latest;
    void now(part).then((soFar) => mine === latest && got(soFar), () => {});
  }));
  latest++;
  return now(all);
}

/**
 * The one of the app's own files `is` names, or undefined (another app's, one they can't reach, nothing). One that isn't
 * found while a host couldn't list its files may be on it: throws filesUnread, which names the host.
 */
export async function findOwnFile(app: InstalledApp, is: (o: Own, i: number, own: Own[]) => boolean): Promise<HomeFile | undefined> {
  // Found, it waits for no other host.
  return new Promise((resolve, reject) => {
    const look = ({ own }: OwnFiles) => {
      const file = own.find(is)?.file;
      if (file) resolve(file);
    };
    void loadOwnFiles(app, look).then((all) => {
      look(all);
      if (all.missing.length) reject(filesUnread(all.missing));
      else resolve(undefined);
    }).catch(reject);
  });
}

/** The file each address an app's frame was given is of, by its key. A move or a rename changes a file's address, and the app may still have the old one. */
const given = new WeakMap<Window, Map<string, string>>();

/** `entries` of `own` as they go to an app's frame, and nowhere else: what fileAt knows of an address. One the frame has as another file's stays that file's, and this one gets a stand-in. */
export function give(own: readonly Own[], entries: readonly AppFile[], frame: Window | undefined): AppFile[] {
  const known = (frame && given.get(frame)) ?? new Map<string, string>();
  if (frame) given.set(frame, known);
  const files = new Map(own.map((o) => [o.entry, o]));
  return entries.map((entry) => {
    const { file: { key }, standIn } = files.get(entry)!;
    const address = (known.get(entry.address) ?? key) === key ? entry.address : standIn;
    known.set(address, key);
    return { ...entry, address };
  });
}

/** The app's own file at an address its frame was given, also where it has another by now; at one it wasn't given, the file that has it, or whose stand-in it is: an app may keep what an earlier page was given. Never another file than was given: where one has that address now, nothing is done. */
export async function fileAt(app: InstalledApp, address: unknown, frame: Window | undefined): Promise<HomeFile | undefined> {
  const at = (o: Own) => o.entry.address === address || o.standIn === address;
  const key = typeof address === "string" && frame ? given.get(frame)?.get(address) : undefined;
  if (key === undefined) return findOwnFile(app, at);
  let taken = false;
  const file = await findOwnFile(app, (o, _, own) => o.file.key === key && ((taken = own.some((x) => at(x) && x.file.key !== key)), true));
  if (taken) throw new CloudError("changed", "That file has another name or folder now. Nothing was done.");
  return file;
}
