// An app's own files (apps/examples/gallery/api/frame-protocol.md, "Files & storage"): alto.files.list(), recent() and
// open(address). An app may list the files of its own type (its DID) that the person can reach, on every host and
// this device, and only what they are: name, folder, host, when it changed and was opened here, whether it is
// shared, and its address. Never their data, and never a LiveWorker's id or a live file's id: the shell opens one,
// given its address, after finding that address among this app's files the person can reach. Anything else
// (another app's file, one they can't reach, an address that names nothing) gets the one answer "no-file", but while a
// host that may have it doesn't answer: "unreachable". Other
// apps' files reach an app only as names and links (linksFor), once the person allowed it that ("names", permissions.ts).
import { byName, moveTargets } from "alto-ui/files";
import { getApp, listApps } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { assistantNow } from "../agents/assistant/assistant";
import { backendApp } from "../runtime/backend/app";
import { chatNames } from "../runtime/live-workers/files";
import { filesOfApp } from "./listing/cloud-tree";
import type { AppFile, Linkable } from "../../../../packages/sdk/src/index.ts";
import { loadFileTree } from "./listing/tree";
import { hiddenLiveWorkers, liveFilesOf, type LiveFile } from "./livefile/records";
import type { LiveWorkerEntry } from "../runtime/live-workers/hosts";
import { CLOUD } from "../lib/live-workers/model";
import { mayListFiles } from "../lib/public-apps";
import { shownName } from "../lib/shown-name";
import { asTheyCome } from "./listing/partial-results";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys";
import { hostLabel } from "./location";
import { folderNames, homeFiles, type HomeFile, type HostFolder, type HostName } from "./listing/entries";
import { fileUrl, isShared } from "./listing/file-index";
import { liveWorkerLink } from "./sharing/links";
import { filesUnread } from "./listing/unread";
import { ownCloudFolders, ownCloudTree } from "./listing/own-cloud";
import { liveWorkersByHost } from "../runtime/live-workers/listing";

/** An app file and the Home file it is, which never leaves the shell. */
export interface Own {
  entry: AppFile;
  file: HomeFile;
}

/**
 * A file without an address yet (on another host, or on this device): a stand-in only open() takes, made from its
 * app and its id (the same on every device for a LiveWorker), but not the id: nothing opens it but the shell.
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
 * `known`: the app may know who the person is (first-open.ts); else their own files' addresses, which start with their
 * handle, are stand-ins.
 */
async function ownFiles(did: string, known: boolean, files: readonly HomeFile[], folders: readonly HostFolder[], origin: string): Promise<Own[]> {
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
        shared: isShared(f),
        address: (known || f.role !== "owner" ? fileUrl(f, origin) : undefined) ?? (await standIn(did, f.key)),
        // On a host: the LiveWorker the app reads it through, for its own start page.
        ...(f.liveWorker ? { actor: f.liveWorker } : {}),
        // Somebody named it, not the app's own title: for a title that goes with the name (Pages; in no SDK type yet).
        ...(f.named ? { named: true as const } : {}),
      },
    })),
  );
}

/** A folder path as the app may write it ("/Work/Plans/"): its names, "/" between; case doesn't count. */
const cleanFolder = (p: string) => p.split("/").map((s) => s.trim()).filter(Boolean).join("/").toLowerCase();

/** alto.files.list(): every one, or those in `folder` ("" the top), by name. */
export function listOwn(own: readonly Own[], folder?: string): AppFile[] {
  const want = folder === undefined ? undefined : cleanFolder(folder);
  return own
    .filter((o) => want === undefined || o.entry.folder.toLowerCase() === want)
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
 * An app's start page (src/apps/start): Recent, the files opened on this device, newest first, at most START_RECENT; and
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
  // Chat's one file is the person's conversations. A link opens one only in Chat itself (pages/chat-open.tsx).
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
 * undefined when the person has no such folder. Case doesn't count. Throws filesUnread while the cloud can't be read.
 */
export async function ownFolderId(path: string): Promise<string | undefined> {
  const want = cleanFolder(path);
  if (!want) return "";
  const { hostFolders, unread } = await ownCloudFolders();
  if (unread) throw filesUnread();
  return hostFolders.find((f) => f.host === CLOUD && folderPath(hostFolders, f.id).toLowerCase() === want)?.id;
}

/** The person's cloud folders, for a start page's Move to folder: each one's id and its path from the top, by path. */
export async function ownFolders(): Promise<{ id: string; path: string }[]> {
  const { hostFolders, unread } = await ownCloudFolders();
  if (unread) throw filesUnread();
  // In the order Files and Library have them.
  return moveTargets({ folders: hostFolders }, CLOUD)
    .filter((f) => f.id)
    .map((f) => ({ id: f.id, path: folderPath(hostFolders, f.id) }));
}

/**
 * An app's files the person can reach. `missing`: the hosts that didn't answer, and `loading`: the ones still being asked;
 * their files aren't among them.
 */
export interface OwnFiles {
  own: Own[];
  missing: string[];
  loading: string[];
}

/**
 * The app's files the person can reach now: its LiveWorkers on every host, its files on this device, their names and
 * folders. The cloud is missing while it can't say its files' names and folders, nor which are drafts. `got` hears the
 * files there are when a host takes long, and again as each answers.
 */
export async function loadOwnFiles(app: InstalledApp, got?: (soFar: OwnFiles) => void): Promise<OwnFiles> {
  const lists = liveWorkersByHost(backendApp(app));
  const answered = new Map<string, LiveWorkerEntry[] | undefined>();
  let tree: Awaited<ReturnType<typeof ownCloudTree>> | undefined;
  const parts = [
    ...lists.map((l) => l.entries.then((entries) => void answered.set(l.host, entries))),
    // Each cloud file's name, folder and address there, and the person's folders.
    ownCloudTree(filesOfApp(app.bundleId)).then((t) => void (tree = t)),
  ];
  const now = async (): Promise<OwnFiles> => {
    const loading = lists.map((l) => l.host).filter((h) => !answered.has(h) || (h === CLOUD && !tree));
    const missing = lists.map((l) => l.host).filter((h) => !loading.includes(h) && (!answered.get(h) || (h === CLOUD && tree!.unread)));
    const entries = [...answered.values()].flatMap((e) => e ?? []);
    const [liveFiles, hidden] = await Promise.all([liveFilesOf(app.id), hiddenLiveWorkers()]);
    const own = await ownFiles(app.bundleId, !app.fromLink, appHomeFiles(app, liveFiles, entries, hidden, tree?.named ?? new Map()), tree?.hostFolders ?? [], location.origin);
    return { own: own.filter((o) => !missing.includes(o.file.host) && !loading.includes(o.file.host)), missing, loading };
  };
  // Only the newest is heard, and none after the whole.
  let latest = 0;
  await asTheyCome(parts, got && (() => {
    const mine = ++latest;
    void now().then((soFar) => mine === latest && got(soFar), () => {});
  }));
  latest++;
  return now();
}

/**
 * The one of the app's own files `is` names, or undefined (another app's, one they can't reach, nothing). One that isn't
 * found while a host didn't answer may be on it: throws filesUnread, which names the host.
 */
export async function findOwnFile(app: InstalledApp, is: (o: Own) => boolean): Promise<HomeFile | undefined> {
  // Found, it waits for no other host.
  return new Promise((resolve, reject) => {
    const look = ({ own }: OwnFiles) => own.find(is)?.file;
    loadOwnFiles(app, (soFar) => look(soFar) && resolve(look(soFar))).then((all) => (look(all) || !all.missing.length ? resolve(look(all)) : reject(filesUnread(all.missing))), reject);
  });
}
