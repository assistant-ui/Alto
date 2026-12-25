// The user's files: every LiveWorker the user has on
// every host the shell is signed in to, and the files on this device
// (live files). Home shows apps (app-centric); the files are in each
// app's App info and in the Files app. A file opens
// its app bound to it. A file-based app (alto.extension) opened without a file
// opens on its start page (src/start), where the person picks or makes one.
// Any other app follows the home rule: an app with alto.home opens its home
// file on the default host, made on first open; others open their last-used
// file (or workspace), or a new one.
import { noteAppOpened } from "./opened-apps";
import { deviceId } from "./account-resource";
import { bytesHash } from "./swbn/integrity";
import { forksOf, mayFork } from "./file-fork";
import { CLOUD, parseLiveWorkerId, type Role } from "./live-workers/model";
import { signedOutOf } from "./live-workers/saved-hosts";
import { askHostsAgain, keepsHistory, liveWorkerHosts, defaultLiveWorkerHost, type LiveWorkerEntry, type LiveWorkerHost, type AppRef, type HostFile } from "./live-workers/hosts";
import { getApp, listApps, type AppSummary, type InstalledApp } from "./apps";
import { pressedInAlto } from "./first-open";
import { liveWorkerCall, backendApp, listLiveWorkers, listTrash, liveWorkersByHost, newLiveWorker, callByDid, type HostList, type TrashEntry } from "./backend";
import type { EndedWhy } from "../../../cloud/agent-sessions";
import { purgeSession, restoreSession, SESSION_APP, SessionError } from "./agent-sessions";
import { appIn, cloudTreeDrops, cloudTreeSoFar, CloudError, filesUnread, dropCloudTreeCache, loadAccount, type CloudFolder, type CloudTrashed, type CloudTreeSoFar, type FilePeople, type TrashedSession } from "./cloud";
import { createLiveFile, deleteLiveWorkerLiveFiles, deleteLiveFile, findLiveWorkerLiveFile, getLiveFile, liveFilesOf, hiddenLiveWorkers, hideLiveWorker, listLiveFiles, moveLiveFileTo, newLiveFile, appsOnHosts, noteHostApps, rememberHome, updateLiveFile, wentFromHere, type Eraser, type LiveFile } from "./live-files";
import { appManifest, installBuild, installFrom, servedFrom } from "./hosted";
import { alreadyOffered } from "./offered";
import { askWithout, tellOther, type WithoutQuestion } from "./home-question";
import { firstPartyDids } from "../../app-moves";
import { fileName } from "./shown-name";
import { say } from "./say";
import { SO_FAR_MS } from "./so-far";
import { keepsCopies } from "../../../cloud/history";
import { parseUpdateManifest, pickUpdate } from "./swbn/updates";
import { canMakeOnHosts, classesOf, createFile, lastPlace, newHosts } from "./picker";
import { noteDraft, startsAsDraft, takeBlank } from "./drafts";
import { getTabs } from "./tabs";
import { startId } from "./tab-ids";
// What the shell answers alto.files.all(): the SDK's published types (packages/sdk).
import type { FileIndex } from "../../../../packages/sdk/src/index.ts";

/** Where a file lives, for Home: "device", "cloud" or a host's name. */
type FileHost = string;
export const DEVICE = "device";

export interface HomeFile {
  /** Its LiveWorker's id, or its live file's id for a file on this device. */
  key: string;
  app: AppSummary;
  /** Its name as it shows (fileName), else its app's. */
  title: string;
  /** Its name as it is, when it has one: what saves it or sends it to its host uses this (savedName), not `title`. */
  saved?: string;
  host: FileHost;
  /** The LiveWorker it is, if it is one. */
  liveWorker?: string;
  /** The user's role in it, as its host lists it (unknown for one only this device remembers). */
  role?: Role;
  /** This device's live file for it, once opened here. */
  liveFile?: LiveFile;
  home?: true;
  /** A workspace: the LiveWorkers it names (Home shows it instead of them). */
  workspace?: string[];
  /** When it was last opened here (or made). */
  at?: number;
  /** Its app isn't on this device: `app` is a stand-in, and opening the file installs it from here first. */
  install?: AppRef;
  /** Its storage in bytes, when its host reports it. */
  size?: number;
  /** Open to the web: requests from anywhere reach it. */
  openWeb?: true;
  /** The room for its blobs its owner gave it past the 1 GB every file has, in bytes. */
  storage?: number;
  /** Someone besides its owner holds a role in it. */
  shared?: true;
  /** The user's own cloud file, with a share link that works now. */
  link?: true;
  /** The folder it is in on its host, by id (at the top when absent). */
  folder?: string;
  /** Its address on its host, /<owner's handle>/<folders>/<name>. */
  path?: string;
  /** Unsaved draft: exists on its host, not placed in Drive yet. */
  draft?: true;
  /** When it last changed, when its host says. */
  updated?: number;
}

/** A file's name as its host keeps it: for whatever saves it, or has its host compare it. `title` may leave letters out. */
export const savedName = (f: Pick<HomeFile, "title" | "saved">) => f.saved ?? f.title;

/** What a host says of a file besides its entry: its name there, its folder, its address, whether it is a draft, and whether a link to it works. */
export type HostName = Pick<HostFile, "title" | "folder" | "path" | "draft" | "link">;

export const hostLabel = (host: FileHost) => (host === DEVICE ? "This device" : host === CLOUD ? "Alto cloud" : host);
/** The same inside a sentence: "on this device", "on the Alto cloud". */
export const hostInSentence = (host: FileHost) => (host === DEVICE ? "this device" : host === CLOUD ? "the Alto cloud" : host);

/** Where a file is stored, in words: its host, and how it is shared. */
export function fileLocation(f: Pick<HomeFile, "host" | "role" | "liveFile" | "workspace" | "draft">): string {
  if (f.workspace) return `Workspace on ${hostLabel(DEVICE).toLowerCase()} · ${f.workspace.length} files`;
  if (f.liveFile?.live) return `${hostLabel(CLOUD)} · shared by link`;
  if (f.draft) return `${hostLabel(f.host)} · draft`;
  if (f.role && f.role !== "owner") return `${hostLabel(f.host)} · shared with you`;
  return hostLabel(f.host);
}

/**
 * Home's list: each app's LiveWorkers (by app id) and this device's live files, one
 * entry per file, most recently opened first. A live file of a LiveWorker is that
 * LiveWorker's file; LiveWorkers no host lists any more still show from their live file.
 * `others`: hosts' files of apps not on this device, shown with the app their
 * host names. `named`: each file's name and folder as its host keeps them (the
 * cloud's Drive); a host's name wins over this device's.
 */
export function homeFiles(
  apps: AppSummary[],
  liveFiles: LiveFile[],
  liveWorkers: Map<string, LiveWorkerEntry[]>,
  hidden: ReadonlySet<string> = new Set(),
  others: HostFile[] = [],
  named: ReadonlyMap<string, HostName> = new Map(),
): HomeFile[] {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const out = new Map<string, HomeFile>();
  const installed = new Set(apps.map((a) => a.bundleId));
  for (const f of others) {
    const ref = parseLiveWorkerId(f.id);
    if (!ref || installed.has(f.app.did)) continue;
    const app = { id: "", key: f.app.did, bundleId: f.app.did, name: f.app.name ?? f.name, size: 0, addedAt: 0 } as AppSummary;
    out.set(f.id, { key: f.id, app, ...titled(f.title, app), host: ref.host, liveWorker: f.id, role: f.role, ...(f.home ? { home: true as const } : {}), install: f.app, ...hostFacts(f), ...placed(f) });
  }
  for (const g of liveFiles) {
    const app = byId.get(g.app);
    if (!app) continue;
    const host = g.actor ? (parseLiveWorkerId(g.actor)?.host ?? CLOUD) : g.live ? CLOUD : DEVICE;
    const key = g.actor ?? g.id;
    // Two live files of one LiveWorker: the most recent wins.
    const at = g.openedAt ?? g.createdAt;
    const had = out.get(key);
    if (had && (had.at ?? 0) >= at) continue;
    out.set(key, { key, app, ...titled(g.title, app), host, ...(g.actor ? { liveWorker: g.actor } : {}), ...(g.actors ? { workspace: g.actors } : {}), liveFile: g, at });
  }
  for (const [appId, entries] of liveWorkers) {
    const app = byId.get(appId);
    if (!app) continue;
    for (const e of entries) {
      const ref = parseLiveWorkerId(e.id);
      if (!ref) continue;
      const had = out.get(e.id);
      const n = named.get(e.id);
      out.set(e.id, {
        key: e.id,
        app,
        ...titled(n?.title || had?.liveFile?.title, app),
        host: ref.host,
        liveWorker: e.id,
        role: e.role,
        ...(had?.liveFile ? { liveFile: had.liveFile, at: had.at } : {}),
        // Its host keeps the mark of an app that has no home file any more.
        ...(e.home && app.home ? { home: true as const } : {}),
        ...hostFacts(e),
        ...placed(n ?? {}),
      });
    }
  }
  // A workspace's LiveWorkers show as the workspace.
  const inWorkspace = new Set(liveFiles.filter((g) => g.actors && byId.has(g.app)).flatMap((g) => g.actors!));
  // Removed from Files here, or in the cloud's Trash.
  return [...out.values()].filter((f) => !f.liveWorker || (!inWorkspace.has(f.liveWorker) && !hidden.has(f.liveWorker))).sort(lastOpenedFirst);
}
/** A file's name, as it shows and as it is. */
const titled = (saved: string | undefined, app: Pick<AppSummary, "name">, none = app.name): Pick<HomeFile, "title" | "saved"> => ({ title: fileName(saved) ?? none, ...(saved ? { saved } : {}) });
const lastOpenedFirst = (a: HomeFile, b: HomeFile) => (b.at ?? 0) - (a.at ?? 0) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key);

/** What a host says of a file's storage, sharing and changes, whether or not its app is on this device. */
const hostFacts = (e: LiveWorkerEntry): Pick<HomeFile, "size" | "openWeb" | "storage" | "shared" | "updated"> => ({
  ...(typeof e.size === "number" ? { size: e.size } : {}),
  ...(e.openWeb ? { openWeb: true as const } : {}),
  ...(typeof e.storage === "number" ? { storage: e.storage } : {}),
  ...(e.shared ? { shared: true as const } : {}),
  ...(typeof e.updated === "number" ? { updated: e.updated } : {}),
});

const placed = (f: HostName): Pick<HomeFile, "folder" | "path" | "draft" | "link"> => ({
  ...(f.folder ? { folder: f.folder } : {}),
  ...(f.path ? { path: f.path } : {}),
  ...(f.draft ? { draft: true as const } : {}),
  ...(f.link ? { link: true as const } : {}),
});

/** A folder on a host (the cloud's Drive). */
export interface HostFolder extends CloudFolder {
  host: FileHost;
}

/** A folder's names from its host's top (["Work", "Plans"]): none at the top or for a folder it doesn't know. */
export function folderNames(folders: readonly HostFolder[], id: string | undefined, host: FileHost = CLOUD): string[] {
  const byId = new Map(folders.filter((f) => f.host === host).map((f) => [f.id, f]));
  const names: string[] = [];
  for (let at = id, n = 0; at && n < 64; n++) {
    const f = byId.get(at);
    if (!f) break;
    names.unshift(f.name);
    at = f.parent;
  }
  return names;
}

/** One host's part of a listing, or the cloud's. `unread`: it couldn't be asked, so an empty list says nothing. */
interface Listed {
  files: HostFile[];
  /** Each installed app's LiveWorkers there, by app id. */
  actors: (readonly [string, LiveWorkerEntry[]])[];
  unread?: boolean;
  host: FileHost;
}
interface CloudListed extends Listed {
  trash: (readonly [string, TrashEntry[]])[];
  trashElsewhere: CloudTrashed[];
  sessions: TrashedSession[] | null;
  folders: HostFolder[];
  /** The apps, by DID, whose files and Trash aren't in it: their store is still being asked, or (`silent`) it didn't answer. */
  late: ReadonlySet<string>;
  silent: ReadonlySet<string>;
}

/** Runs `list` for each app that may have LiveWorkers (apps from a URL have none). */
const eachApp = (apps: AppSummary[], list: (app: AppSummary, full: ReturnType<typeof backendApp> | undefined) => Promise<unknown>) =>
  Promise.all(
    apps
      .filter((a) => !a.remote)
      .map(async (a) => {
        const full = await getApp(a.id);
        await list(a, full && backendApp(full));
      }),
  );

const NO_TREE: CloudTreeSoFar = { files: [], folders: [], trash: [], sessions: [], apps: new Set(), waiting: new Set(), silent: new Set() };

/**
 * Asks the cloud for every app's files. `now()`: what it has said so far, undefined until the person's folders are in;
 * `got` hears of each part. An app's files are in once its store has said which there are and the tree what they are called.
 */
function askCloud(apps: AppSummary[], got?: () => void): { now(): CloudListed | undefined; answer: Promise<CloudListed> } {
  const installed = new Set(apps.map((a) => a.bundleId));
  const own = new Map<string, { entries: LiveWorkerEntry[]; trash: TrashEntry[]; unread: boolean }>();
  let tree: () => CloudTreeSoFar | undefined = () => undefined;
  /** The sign-in couldn't be read. */
  let unknown = false;
  let over = false;
  const now = (): CloudListed | undefined => {
    const said = tree() ?? (over ? NO_TREE : undefined);
    if (!said) return undefined;
    // With the tree cut off on its way, what it hadn't said yet isn't known.
    const late = new Set(over ? [] : said.waiting);
    const silent = new Set([...said.silent, ...(over ? said.waiting : [])]);
    const actors: [string, LiveWorkerEntry[]][] = [];
    const trash: [string, TrashEntry[]][] = [];
    /** Files, and apps by the DID the tree has them by, of apps here that aren't in: never shown as an app's that isn't here. */
    const heldIds = new Set<string>();
    const heldApps = new Set<string>();
    for (const { id, bundleId: did } of apps.filter((a) => !a.remote)) {
      const its = own.get(id);
      // An app that moved is in the tree by its newest DID, while this device may still run it as the one before.
      const as = appIn(said, did) ?? did;
      // Files the tree hasn't named wait for it, or go with it where it can't say. With no tree at all, they show as this device knows them.
      const unnamed = !!tree() && !!its?.entries.some((e) => !said.files.some((f) => f.id === e.id)) && (said.silent.has(as) || (said.apps.has(as) ? said.waiting.has(as) : said.waiting.size > 0));
      // By the DID it has here.
      if (as !== did && late.delete(as)) late.add(did);
      if (as !== did && silent.delete(as)) silent.add(did);
      if (its && (its.unread || (unnamed && (over || said.silent.has(as))))) silent.add(did);
      if (!its || (unnamed && !silent.has(did))) late.add(did);
      if (!its || unnamed) {
        heldApps.add(as);
        for (const e of its?.entries ?? []) heldIds.add(e.id);
        continue;
      }
      actors.push([id, its.entries]);
      trash.push([id, its.trash]);
    }
    const unread = unknown || (over && !tree());
    return {
      files: said.files.filter((f) => !heldApps.has(f.app.did) && !heldIds.has(f.id)),
      actors,
      trash,
      trashElsewhere: said.trash.filter((t) => !installed.has(t.app.did)),
      sessions: said.sessions,
      folders: said.folders.map((f) => ({ ...f, host: CLOUD })),
      late,
      // None of it is known then, whatever the apps' stores said.
      silent: unread ? new Set() : silent,
      unread: unread || silent.size > 0,
      host: CLOUD,
    };
  };
  const answer = Promise.all([
    loadAccount()
      .catch(() => ({ status: "unavailable" as const, unreachable: true as const }))
      .then(async (account) => {
        if (account.status !== "signed-in") {
          unknown = account.status === "unavailable" && !!account.unreachable;
          tree = () => NO_TREE;
          return;
        }
        const read = cloudTreeSoFar(account.user.id, got);
        tree = read.now;
        await read.whole.catch(() => {});
      }),
    eachApp(apps, async (a, full) => {
      const [listed, trash] = full ? await Promise.all([listLiveWorkers(full, []), listTrash(full)]) : [{ entries: [], missing: [] }, []];
      own.set(a.id, { entries: listed.entries, trash: trash ?? [], unread: listed.missing.length > 0 || !trash });
      got?.();
    }),
  ]).then(() => {
    over = true;
    const all = now()!;
    // What was in Trash stays known while part of it can't be read.
    inTrash = new Set([...(all.unread ? inTrash : []), ...all.trash.flatMap(([, t]) => t.map((e) => e.id)), ...all.trashElsewhere.map((t) => t.id)]);
    return all;
  });
  return { now, answer };
}

/** The cloud's files once those of these keys are among them, or all are in. */
function cloudWith(keys: readonly string[], apps: AppSummary[]): Promise<CloudListed> {
  return new Promise((resolve, reject) => {
    const look = () => {
      const now = asked.now();
      if (now && keys.every((key) => now.actors.some(([, list]) => list.some((e) => e.id === key)) || now.files.some((f) => f.id === key))) resolve(now);
    };
    const asked = askCloud(apps, look);
    asked.answer.then(resolve, reject);
  });
}

/** A host that doesn't answer lists nothing, and one that doesn't for one app isn't all read; one that predates GET /files still lists each app's. */
async function listHost(host: LiveWorkerHost, apps: AppSummary[]): Promise<Listed> {
  const stop = new AbortController();
  let unread = false;
  const actors: [string, LiveWorkerEntry[]][] = [];
  const asked = eachApp(apps, async (a, full) => {
    const list = await (full ? host.list(full, stop.signal) : Promise.resolve([])).catch((e: unknown) => {
      // A refusal is an answer (its status); no answer isn't.
      unread ||= typeof (e as { status?: unknown }).status !== "number";
      return [];
    });
    actors.push([a.id, list]);
  });
  const read = async (files: HostFile[]): Promise<Listed> => (await asked, { files, actors, unread, host: host.id });
  try {
    const all = await read(await host.files(stop.signal));
    const dids = new Map(apps.map((a) => [a.id, a.bundleId]));
    await noteHostApps(host.id, [...all.files.map((f) => f.app.did), ...all.actors.flatMap(([id, list]) => (list.length ? [dids.get(id)!] : []))]).catch(() => {});
    return all;
  } catch (e) {
    if ((e as { status?: unknown }).status === 404) return read([]);
    // What is still being asked of it ends too.
    stop.abort();
    await asked;
    return { files: [], actors, unread: true, host: host.id };
  }
}

function together(apps: AppSummary[], cloud: CloudListed | undefined, hosts: Listed[]) {
  const installed = new Set(apps.map((a) => a.bundleId));
  const all = [...(cloud ? [cloud] : []), ...hosts];
  const files = all.flatMap((x) => x.files);
  const actors = new Map<string, LiveWorkerEntry[]>();
  for (const [id, entries] of all.flatMap((x) => x.actors)) actors.set(id, [...(actors.get(id) ?? []), ...entries]);
  return {
    actors,
    trash: new Map(cloud?.trash),
    trashElsewhere: cloud?.trashElsewhere ?? [],
    sessions: cloud ? cloud.sessions : [],
    others: files.filter((f) => !installed.has(f.app.did)),
    named: new Map<string, HostName>(files.filter((f) => f.title || f.folder || f.path).map((f) => [f.id, { title: f.title, folder: f.folder, path: f.path, draft: f.draft, link: f.link }])),
    // Other hosts keep no folders yet.
    folders: cloud?.folders ?? [],
  };
}

/** A host whose files aren't all in a listing: still being asked, or it couldn't be. */
export type ListingState = "loading" | "unreachable" | "signed-out";

/** How long a round's answers are kept once all are in. */
const KEPT_MS = 2_000;

/** One host's part of a round, as it comes. */
interface Part<T> {
  host: FileHost;
  answer: Promise<T>;
  /** Unset with `over`: it failed. */
  value?: T;
  over?: boolean;
}
/** One asking of every host, which filesSoFar's calls join until each has answered. */
interface Round {
  at: unknown[];
  cloud: Part<CloudListed> & { now(): CloudListed | undefined };
  hosts: Part<Listed>[];
  ended?: number;
}
let round: Round | undefined;

/** What a round is of: it is another once a file, the apps or the hosts changed. */
const roundOf = (apps: AppSummary[]): unknown[] => [cloudTreeDrops(), ...liveWorkerHosts(), ...apps.map((a) => a.id)];

/** The round going on now or just ended, if nothing changed since it began. */
function goingRound(at: unknown[]): Round | undefined {
  const had = round;
  return had && had.at.length === at.length && had.at.every((x, i) => x === at[i]) && (had.ended === undefined || Date.now() - had.ended < KEPT_MS) ? had : undefined;
}

/** That round, or a new one. */
function currentRound(apps: AppSummary[]): Round {
  const at = roundOf(apps);
  const had = goingRound(at);
  if (had) return had;
  const hosts = liveWorkerHosts();
  const part = <T extends Listed>(host: FileHost, answer: Promise<T>): Part<T> => {
    const p: Part<T> = { host, answer };
    answer.then((value) => (p.value = value)).catch(() => {}).finally(() => (p.over = true));
    return p;
  };
  const cloud = askCloud(apps);
  const r: Round = { at, cloud: Object.assign(part(CLOUD, cloud.answer), { now: cloud.now }), hosts: hosts.map((h) => part(h.id, listHost(h, apps))) };
  void Promise.allSettled([r.cloud.answer, ...r.hosts.map((h) => h.answer)]).then(() => (r.ended = Date.now()));
  return (round = r);
}

/** The cloud Trash as last listed here: opening an app never goes to a file in it. */
let inTrash = new Set<string>();

/** A URL that names a signed bundle, not a feed: a .wbn, or a host's bundle by hash. */
const bundlePath = (url: string) => /(\.wbn|\/bundles\/[^/]+\/[0-9a-f]{64})$/i.test(new URL(url).pathname);

/**
 * Gets the app a host named for one of its files: the build the host keeps, its bundle, or the newest build its update
 * feed lists. Read by range where it is served (src/lib/hosted.ts), so nothing is downloaded; else installed whole.
 * `fromLink`: a link or a file someone shared brings it here, so it isn't one the person added (first-open.ts).
 */
export async function installRef(ref: AppRef, fromLink: boolean): Promise<AppSummary> {
  // Only the app the host named: its file runs under that DID.
  if (ref.bundle && servedFrom(ref.bundle)) return installFrom(ref.bundle, { allowed: alreadyOffered(ref), did: ref.did, fromLink });
  const src = ref.src;
  if (bundlePath(src) && servedFrom(src)) return installFrom(src, { allowed: alreadyOffered(ref), did: ref.did, fromLink });
  const res = await fetch(src, { credentials: "omit" });
  if (!res.ok) throw new Error(`Couldn't get ${ref.name ?? "the app"} from ${src} (${res.status}).`);
  if ((res.headers.get("content-type") ?? "").includes("json")) {
    const newest = pickUpdate(parseUpdateManifest(await res.json(), src), undefined);
    if (!newest) throw new Error(`${src} lists no build of ${ref.name ?? "the app"}.`);
    return installBuild(newest, { allowed: alreadyOffered(ref), did: ref.did, fromLink });
  }
  const bytes = await res.arrayBuffer();
  return installFrom(src, { allowed: alreadyOffered(ref), did: ref.did, fromLink, download: async () => bytes });
}

// --- Delete

/** What Delete does to a file: "trash" (the cloud), "delete" (for good: another host, this device), or "remove" (only from Files here). */
export function deleteKind(f: HomeFile): "trash" | "delete" | "remove" {
  if (!f.liveWorker || f.workspace) return "delete";
  // Its app isn't here to delete it with.
  if (f.install || (f.role && f.role !== "owner")) return "remove";
  return f.host === CLOUD ? "trash" : "delete";
}

/** Whether the shell is signed in to a file's host. */
export async function signedInTo(host: FileHost): Promise<boolean> {
  if (host === DEVICE) return true;
  if (host === CLOUD) return (await loadAccount()).status === "signed-in";
  return liveWorkerHosts().some((h) => h.id === host);
}

/**
 * Deletes a Home file. A file on this device (or a workspace, or a live
 * file) goes from this device. A LiveWorker its user owns is deleted on its host
 * (the cloud's goes to Trash); one shared with them leaves this Home only.
 * Throws the host's refusal; the file stays.
 */
export async function deleteFile(f: HomeFile, erase: Eraser): Promise<void> {
  const kind = deleteKind(f);
  // The file the person was asked about: not a new one that took its id since.
  if (!f.liveWorker || f.workspace) return f.liveFile ? deleteLiveFile(f.liveFile.id, erase, f.liveFile.createdAt) : undefined;
  if (kind === "remove") return hideLiveWorker(f.liveWorker, erase);
  if (!(await signedInTo(f.host))) throw new Error(`Sign in to ${hostLabel(f.host)} to delete.`);
  const app = await getApp(f.app.id);
  if (!app) throw new Error("That app is gone.");
  try {
    await liveWorkerCall(backendApp(app), f.liveWorker, "_delete", { title: savedName(f) });
  } catch (e) {
    // Gone from its host already: only this device remembered it.
    if (!(e instanceof CloudError && e.code === "no-actor")) throw e;
  }
  trashWords?.postMessage(null);
  await deleteLiveWorkerLiveFiles(f.liveWorker, erase);
}

/** Whether the person can leave a file: someone else's in the Alto cloud, which they were given a role in. */
export const canLeave = (f: HomeFile): boolean => f.host === CLOUD && !!f.liveWorker && !f.workspace && !!f.role && f.role !== "owner";

/**
 * Leaves someone else's file, as the Share sheet's Leave does: the person's role goes on its host, and the file goes from
 * this device. Its app needn't be here.
 */
export async function leaveFile(f: HomeFile, erase: Eraser): Promise<void> {
  const account = await loadAccount();
  if (account.status !== "signed-in") throw new CloudError("signed-out", `Sign in to ${hostLabel(f.host)} to leave.`);
  await callByDid(f.app.bundleId, f.liveWorker!, "_members", { user: account.user.id }, "DELETE");
  dropCloudTreeCache();
  await deleteLiveWorkerLiveFiles(f.liveWorker!, erase);
}

/** Tells this browser's other tabs that Trash changed. */
const trashWords = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-trash");

/** `changed` runs when another tab moved files to Trash or out of it. Returns its end. */
export function onTrashChanged(changed: () => void): () => void {
  trashWords?.addEventListener("message", changed);
  return () => trashWords?.removeEventListener("message", changed);
}

/** A file in the cloud's Trash, or an agent session (`session`). */
export interface TrashFile {
  key: string;
  app: AppSummary;
  /** Its name as it shows, and as it is (HomeFile). */
  title: string;
  saved?: string;
  deleted: number;
  /** Its app isn't on this device: `app` is a stand-in, and Restore installs it from here first (Delete now needs no app). */
  install?: AppRef;
  /** An agent session, by its id: `app` is a stand-in, and its page in Agents shows it. `why`: it ended, though nobody ended it. */
  session?: true;
  why?: EndedWhy;
}

/** What an app not on this device is called in Trash: the cloud keeps no app names. */
const NOT_HERE = "App not on this device";

export function trashFiles(apps: AppSummary[], trash: Map<string, TrashEntry[]>, elsewhere: CloudTrashed[] = [], sessions: TrashedSession[] = []): TrashFile[] {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const out: TrashFile[] = [];
  for (const [appId, entries] of trash) {
    const app = byId.get(appId);
    if (app) for (const e of entries) out.push({ key: e.id, app, ...titled(e.title, app), deleted: e.deleted });
  }
  for (const e of elsewhere) {
    const app = { id: "", key: e.app.did, bundleId: e.app.did, name: NOT_HERE, size: 0, addedAt: 0 } as AppSummary;
    out.push({ key: e.id, app, ...titled(e.title, app, "Untitled"), deleted: e.deleted, install: e.app });
  }
  for (const s of sessions) {
    const app = { id: "", key: SESSION_APP, bundleId: SESSION_APP, name: "Agent session", icon: "/icons/agents.svg", size: 0, addedAt: 0 } as AppSummary;
    out.push({ key: s.id, app, title: s.name, deleted: s.deleted, session: true, ...(s.why ? { why: s.why } : {}) });
  }
  return out.sort((a, b) => b.deleted - a.deleted);
}

/** The installed app of a file Restore brings back: installed now when it isn't on this device (as opening one of its files does). */
async function trashApp(t: TrashFile): Promise<InstalledApp> {
  const id = t.install ? (await installRef(t.install, false)).id : t.app.id;
  if (t.install) dropCloudTreeCache();
  const app = await getApp(id);
  if (!app) throw new Error("That app is gone.");
  return app;
}

/** Restore: back in Files, with its title. */
export async function restoreFile(t: TrashFile): Promise<void> {
  if (t.session) {
    await restoreSession(t.key);
    dropCloudTreeCache();
    trashWords?.postMessage(null);
    return;
  }
  const app = await trashApp(t);
  await liveWorkerCall(backendApp(app), t.key, "_restore");
  inTrash.delete(t.key);
  trashWords?.postMessage(null);
  await createLiveFile(app, { kind: "cloud", actor: t.key, from: "home", ...(t.saved !== undefined && t.saved !== app.name ? { title: t.saved } : {}) });
}

/**
 * Deletes a file or session in Trash for good, before its 30 days. By its app's DID: no app code runs, so its app needn't be here.
 * The cloud refuses one that isn't in Trash any more ("not-in-trash"), or was put back and deleted again since `t` was
 * read ("trashed-again").
 */
async function purge(t: TrashFile): Promise<void> {
  try {
    if (t.session) {
      await purgeSession(t.key, t.deleted);
      dropCloudTreeCache();
    } else await callByDid(t.app.bundleId, t.key, "_purge", { deleted: t.deleted });
  } catch (e) {
    // Refused: Trash isn't as it was read.
    dropCloudTreeCache();
    throw e;
  }
}

/**
 * Delete now and Empty Trash: deletes each of these for good, the ones the person was asked about. One put back
 * elsewhere since stays, one deleted already is nothing to do, and the rest go on. Says so when some stayed.
 */
export async function purgeFiles(list: TrashFile[]): Promise<void> {
  const kept: TrashFile[] = [];
  try {
    for (const t of list) {
      try {
        await purge(t);
      } catch (e) {
        const code = e instanceof CloudError || e instanceof SessionError ? e.code : undefined;
        if (code === "not-in-trash" || code === "trashed-again") kept.push(t);
        else if (code !== "no-actor" && code !== "no-session") throw e;
      }
    }
  } finally {
    trashWords?.postMessage(null);
  }
  // A problem when nothing of what was asked happened.
  if (kept.length) say(kept.length === 1 ? `${kept[0]!.title} was put back elsewhere, so it wasn't deleted.` : `${kept.length} items were put back elsewhere, so they weren't deleted.`, kept.length === list.length);
}

/** This device's live file for a LiveWorker file: the one it has, or a new one. Returns the live file's id to open. */
export async function liveFileForLiveWorker(app: Pick<InstalledApp, "id" | "bundleId" | "name">, liveWorker: string, from: LiveFile["from"] = "home", title?: string): Promise<string> {
  return ((await findLiveWorkerLiveFile(app.id, liveWorker)) ?? (await createLiveFile(app, { kind: "cloud", actor: liveWorker, from, ...(title ? { title } : {}) }))).id;
}

/**
 * Opens a Home file: the live file id to navigate to. Someone else's file brings an app the person didn't add, which
 * this press counts for (first-open.ts); a file of their own, one they had.
 */
export async function openHomeFile(f: HomeFile): Promise<string> {
  if (f.liveFile) return f.liveFile.id;
  const app = f.install ? await installRef(f.install, f.role !== "owner") : f.app;
  if (f.install) await pressedInAlto(app.id);
  return liveFileForLiveWorker(app, f.liveWorker!, "home", f.saved !== app.name ? f.saved : undefined);
}

/** The class an app's new LiveWorkers are: the first its manifest declares. */
function firstClass(app: InstalledApp): string | undefined {
  try {
    return appManifest(app).backend?.classes[0];
  } catch {
    return undefined;
  }
}

/**
 * Where opening a file-based app goes: its tab when one is open, its start
 * page's or else its file's used last; else its start page, a new tab. `tabs`: the open tabs' ids.
 */
function fileAppTab(appId: string, liveFiles: readonly LiveFile[], tabs: readonly string[]): string {
  const start = startId(appId);
  if (tabs.includes(start)) return start;
  const open = liveFiles.filter((g) => g.app === appId && tabs.includes(g.id));
  const last = open.sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt))[0];
  return last?.id ?? start;
}

/**
 * What opening an app (from Home, Apps, the App Store or an install link) does: the tab id to go
 * to. A file-based app (alto.extension) goes to its open tab, else its start page (src/start), where the person picks
 * or makes a file. Any other app opens its home file (alto.home), else its last-used file or workspace, else a new one.
 * Undefined when the person said not now to a question about it (goWithout): nothing opens, and nothing went wrong.
 */
export function openApp(appId: string): Promise<string | undefined> {
  // One at a time per app: a second press while its hosts are asked neither asks the person twice nor makes two files.
  let run = openings.get(appId);
  if (!run) {
    // The person asks anew: a host that just ran out of time may be on by now.
    askHostsAgain();
    run = (async () => {
      await pressedInAlto(appId);
      const id = await whereAppOpens(appId, true);
      const app = id === undefined ? undefined : await getApp(appId);
      if (id && app && !app.extension) void sayOther(app, id).catch(() => {});
      // It is in the sidebar's Recents from now.
      if (id) noteAppOpened(appId);
      return id;
    })().finally(() => openings.delete(appId));
    openings.set(appId, run);
  }
  return run;
}
const openings = new Map<string, Promise<string | undefined>>();

/**
 * Where openApp goes when that is a file there already, without making one (undefined otherwise): what a press on the
 * app starts loading before its click (src/lib/opening.ts).
 */
export function findOpen(appId: string): Promise<string | undefined> {
  return whereAppOpens(appId, false);
}

/**
 * Whether opening the app makes a file when it has none: here (whereAppOpens), for any app but a file-based one, or on
 * the start page a file-based one opens on, which goes straight to a new draft (start/StartPane.tsx).
 */
export const openMakesFile = (app: InstalledApp): boolean => !app.extension || (!app.startPage && startsAsDraft(app));

/** How long an opening app waits for a host before it goes by what this device knows (homeAt), or the person hears of it (goWithout) and can wait on or not. */
const OPEN_WAIT_MS = 2_000;

/**
 * One opening's asking of every host for the app's files. Each is asked once, and what it says stays its answer until the
 * app is open: no later round asks it anew, or can miss what an earlier one found.
 */
interface Asking {
  /** The files by host, as known now: undefined for one that didn't answer, or hasn't OPEN_WAIT_MS after the opening began. */
  lists(): HostList[];
  /** Waits until a host has answered or been given up on since lists() was last read: at once when one has already. False when none has and none is being asked. */
  next(): Promise<boolean>;
  /** Try again: asks those that didn't answer. */
  again(): void;
}

function askHosts(app: InstalledApp): Asking {
  const answers = new Map<string, LiveWorkerEntry[] | undefined>();
  const waiting = new Map<string, Promise<LiveWorkerEntry[] | undefined>>();
  const late = new Promise<undefined>((done) => setTimeout(done, OPEN_WAIT_MS));
  /** Whether a host answered, or was given up on, since lists() was last read. */
  let unread = false;
  const ask = (lists: HostList[]) => {
    for (const { host, entries } of lists) {
      answers.delete(host);
      waiting.set(
        host,
        entries.then((said) => {
          answers.set(host, said);
          waiting.delete(host);
          unread = true;
          return said;
        }),
      );
    }
  };
  if (!app.remote) ask(liveWorkersByHost(backendApp(app)));
  const hosts = [...waiting.keys()];
  return {
    lists: () => {
      unread = false;
      return hosts.map((host) => ({ host, entries: answers.has(host) ? Promise.resolve(answers.get(host)) : Promise.race([waiting.get(host)!, late]) }));
    },
    next: async () => unread || (waiting.size > 0 && (await Promise.race(waiting.values()), true)),
    again: () => {
      const silent = [...answers].flatMap(([host, said]) => (said ? [] : [host]));
      askHostsAgain();
      ask(liveWorkersByHost(backendApp(app), liveWorkerHosts().filter((h) => silent.includes(h.id))).filter((l) => silent.includes(l.host)));
    },
  };
}

const hostOf = (liveWorker: string) => parseLiveWorkerId(liveWorker)?.host ?? CLOUD;

/**
 * The app's one home file: the default host's when it has one, without waiting for the others; else the one another host
 * has. In place of a host that doesn't answer, what this device knows: the file here that host last listed as its home
 * file (`liveFile`), and no other. `missing`: with none known, the hosts it may be on; `other`:
 * a home file on another host, while the default one may have the one that counts.
 */
async function homeAt(app: InstalledApp, hosts: Asking): Promise<{ liveFile: string } | { liveWorker?: string; missing: string[]; other?: string }> {
  const defaultHost = defaultLiveWorkerHost();
  const lists = hosts.lists();
  const homeIn = (entries: LiveWorkerEntry[] | undefined) => entries?.find((e) => e.home)?.id;
  const first = await lists.find((l) => l.host === defaultHost)?.entries;
  const own = homeIn(first);
  if (own) return { liveWorker: own, missing: [] };
  const known = (await liveFilesOf(app.id)).filter((g) => g.home && g.actor && !inTrash.has(g.actor));
  const knownOn = (hosts: string[]) => known.find((g) => hosts.includes(hostOf(g.actor!)));
  if (!first && knownOn([defaultHost])) return { liveFile: knownOn([defaultHost])!.id };
  const all = await Promise.all(lists.map(async (l) => ({ host: l.host, home: homeIn(await l.entries), missing: !(await l.entries) })));
  const missing = all.filter((l) => l.missing).map((l) => l.host);
  // While the default host may have one this device doesn't know of, another host's counts only when it was opened here.
  const sure = all.find((l) => l.home && (first || known.some((g) => g.actor === l.home)))?.home;
  if (sure) return { liveWorker: sure, missing };
  const kept = knownOn(missing);
  const other = all.find((l) => l.home)?.home;
  return kept ? { liveFile: kept.id } : { missing, ...(other && { other }) };
}

/** The hosts of `missing` that may have a file of the app: not one whose last list here had none, nor one the person went on without before. */
async function mayHold(app: InstalledApp, missing: string[]): Promise<string[]> {
  const [seen, files] = await Promise.all([appsOnHosts(), liveFilesOf(app.id)]);
  const dids = firstPartyDids(app.bundleId);
  return missing.filter((h) => !files.some((g) => g.without?.includes(h)) && (!seen[h] || dids.some((d) => seen[h]!.includes(d))));
}

/** An app with no file on the hosts that answered: the hosts that didn't, and a home file on another host than the default one, which may have the one that counts. */
interface NotFound {
  missing: string[];
  other?: string;
}

/**
 * How an app goes on without the hosts that didn't answer: with a file on `host`, once the person says so where one of
 * them may have its file (`question`). Undefined when there is nowhere to make one.
 */
async function planFor(app: InstalledApp, { missing, other }: NotFound): Promise<{ host: string; question?: WithoutQuestion } | undefined> {
  const usual = defaultLiveWorkerHost();
  if (!missing.length) return { host: usual };
  const host = other ? hostOf(other) : [usual, CLOUD].find((h) => !missing.includes(h));
  if (!host) return undefined;
  const may = await mayHold(app, missing);
  // The hosts to ask about: those that may have its file; all of them where a new one would go to another host than the person's own choice.
  const asked = may.length || other || host === usual ? may : missing;
  if (!asked.length) return { host };
  const here = !other && host === CLOUD && (await loadAccount()).status !== "signed-in";
  const place = hostInSentence(here ? DEVICE : host);
  return { host, question: { missing: asked, signedOut: asked.filter(signedOutOf), without: other ? `Open the one on ${place}` : `New file on ${place}`, ...(other && { there: place }) } };
}

/**
 * What an app with no file on the hosts that answered does. `find`: what is known now, undefined once its file is found.
 * One question at most for an opening: it stays up while hosts are asked, says what is known now, and goes once there is
 * nothing to ask (home-question.ts). Answers how the app goes on, "found", or undefined on a no; throws when nothing can
 * be done without a host that doesn't answer.
 */
async function goWithout(app: InstalledApp, hosts: Asking, find: () => Promise<NotFound | undefined>): Promise<({ host: string } & NotFound) | "found" | undefined> {
  let now = await find();
  let plan = now && (await planFor(app, now));
  while (now && !plan) {
    // Nowhere to make a file yet: they may only be slow.
    if (!(await hosts.next())) throw filesUnread(now.missing);
    now = await find();
    plan = now && (await planFor(app, now));
  }
  if (plan?.question) {
    const go = await askWithout({
      app,
      question: plan.question,
      look: async (again) => {
        if (again) hosts.again();
        if (!(await hosts.next())) return "silent";
        const next = await find();
        const then = next && (await planFor(app, next));
        // Both at once: an answer from the person goes by what the question said.
        now = next;
        plan = then ?? plan;
        return next && plan?.question;
      },
    });
    if (!go) return undefined;
  }
  return now && plan ? { host: plan.host, ...now } : "found";
}

/** The app goes on with the file `id` while `missing` didn't answer: remembered, so that they are asked once back (sayOther). */
async function wentWithout(id: string, missing: string[]): Promise<void> {
  const before = (await getLiveFile(id))?.without ?? [];
  if (missing.length) await updateLiveFile(id, { without: [...new Set([...before, ...missing])] });
}

const looking = new Set<string>();
/**
 * A host the app went on without is back: when it has a file of the app too, the person hears which one the app opens
 * (`opened`) and can open the other.
 */
async function sayOther(app: InstalledApp, opened: string): Promise<void> {
  if (looking.has(app.id)) return;
  looking.add(app.id);
  try {
    for (const g of await liveFilesOf(app.id)) {
      for (const host of g.without ?? []) {
        const list = await liveWorkersByHost(backendApp(app), liveWorkerHosts().filter((h) => h.id === host)).find((l) => l.host === host)?.entries;
        if (!list) continue;
        const there = (list.find((e) => e.home) ?? (app.home ? undefined : list[0]))?.id;
        const now = await getLiveFile(opened);
        if (there && there !== g.actor && now) {
          const other = now.actor === there ? g.actor : there;
          const at = (actor: string | undefined) => hostInSentence(actor ? hostOf(actor) : DEVICE);
          if (await tellOther({ app, opens: at(now.actor), other: at(other) })) {
            const id = other ? await liveFileForLiveWorker(app, other) : g.id;
            window.dispatchEvent(new CustomEvent("alto:open-live-file", { detail: id }));
          }
        }
        await updateLiveFile(g.id, { without: (await getLiveFile(g.id))?.without?.filter((h) => h !== host) });
      }
    }
  } finally {
    looking.delete(app.id);
  }
}

async function whereAppOpens(appId: string, make: boolean): Promise<string | undefined> {
  const app = await getApp(appId);
  if (!app) throw new Error("That app is gone.");
  // A tab left open on a file in Trash isn't where the app opens.
  if (app.extension) return fileAppTab(app.id, (await liveFilesOf(app.id)).filter((g) => !g.actor || !inTrash.has(g.actor)), getTabs());
  if (!app.home) {
    const [localFiles, hidden] = await Promise.all([liveFilesOf(app.id), hiddenLiveWorkers()]);
    const local = homeFiles([app], localFiles, new Map(), new Set([...hidden, ...inTrash]));
    // Every local live file has `at > 0` and sorts ahead of remote-only entries (`at` undefined), so it wins without a network read.
    if (local.length) return make ? openHomeFile(local[0]) : local[0].liveFile?.id;
    if (!make) return undefined;
  }
  if (app.home) {
    if (make) return homeOf(app);
    const at = await homeAt(app, askHosts(app));
    if ("liveFile" in at) return at.liveFile;
    return at.liveWorker && (await findLiveWorkerLiveFile(app.id, at.liveWorker))?.id;
  }
  const hosts = askHosts(app);
  const list = async () => {
    const all = await Promise.all(hosts.lists().map(async (l) => ({ host: l.host, entries: await l.entries })));
    const entries = all.flatMap((l) => l.entries ?? []);
    return { missing: all.filter((l) => !l.entries).map((l) => l.host), own: homeFiles([app], await liveFilesOf(app.id), new Map([[app.id, entries]]), new Set([...(await hiddenLiveWorkers()), ...inTrash])) };
  };
  for (;;) {
    const { own } = await list();
    // Newest first: the one opened last here.
    if (own.length) return openHomeFile(own[0]);
    const go = await goWithout(app, hosts, async () => {
      const now = await list();
      return now.own.length ? undefined : { missing: firstClass(app) ? now.missing : [] };
    });
    if (go === "found") continue;
    if (!go) return undefined;
    const id = await newFile(app, go.host);
    await wentWithout(id, go.missing);
    return id;
  }
}

/** A home app's one file (homeAt), made where no host has it yet; undefined on a no (goWithout). */
async function homeOf(app: InstalledApp): Promise<string | undefined> {
  const hosts = askHosts(app);
  for (;;) {
    const at = await homeAt(app, hosts);
    if ("liveFile" in at) return at.liveFile;
    let liveWorker = at.liveWorker;
    let without: string[] = [];
    if (!liveWorker) {
      // It may be on a host that didn't answer: never silently a second home file, nor another file in its place.
      const go = await goWithout(app, hosts, async () => {
        const now = await homeAt(app, hosts);
        return "liveFile" in now || now.liveWorker ? undefined : now;
      });
      if (go === "found") continue;
      if (!go) return undefined;
      without = go.missing;
      liveWorker = go.other;
      const cls = firstClass(app);
      if (!liveWorker && !cls) throw new Error(`${app.name} has no home file on any host yet.`);
      try {
        liveWorker ??= (await newLiveWorker(backendApp(app), cls!, { home: true, host: go.host })).id;
      } catch (e) {
        // No host to make the home file on (signed out of the cloud, or no cloud here): the app opens on a file on this
        // device, the one it has or a new one, as New does (newFile), and works there or says why it can't.
        if (!(e instanceof CloudError) || (e.code !== "signed-out" && e.code !== "no-cloud")) throw e;
        if (e.code === "signed-out" && keepsFilesOnHosts(app)) return startId(app.id);
        const [local] = homeFiles([app], await liveFilesOf(app.id), new Map(), new Set([...(await hiddenLiveWorkers()), ...inTrash]));
        const id = local ? await openHomeFile(local) : (await newLiveFile(app)).id;
        await wentWithout(id, without);
        return id;
      }
    }
    const id = await liveFileForLiveWorker(app, liveWorker);
    await rememberHome(app.bundleId, hostOf(liveWorker), liveWorker);
    await wentWithout(id, without);
    return id;
  }
}

/**
 * Whether the app has nowhere to keep a file without an account: its files are LiveWorkers, and it moves none in that
 * its frame kept on this device (alto.movesIn), so a file there would hold nothing. Signed out, such an app opens on its
 * start page, which says so (start/StartPane.tsx).
 */
export const keepsFilesOnHosts = (app: InstalledApp): boolean => !app.remote && !app.movesIn && !!firstClass(app);

/**
 * New: a LiveWorker on `host` (the default one) when the app has LiveWorkers, else a file on this device. Returns the live
 * file id; signed out, for an app that keeps files on hosts alone, its start page's.
 */
export async function newFile(app: InstalledApp, host?: string): Promise<string> {
  const cls = app.remote ? undefined : firstClass(app);
  if (!cls) return (await newLiveFile(app)).id;
  try {
    return await liveFileForLiveWorker(app, (await newLiveWorker(backendApp(app), cls, { host })).id, "new");
  } catch (e) {
    if (e instanceof CloudError && e.code === "signed-out" && keepsFilesOnHosts(app)) return startId(app.id);
    // No host to make it on (signed out of the cloud, or no cloud here): a file on this device, and the app says why.
    if (e instanceof CloudError && (e.code === "signed-out" || e.code === "no-cloud")) return (await newLiveFile(app)).id;
    throw e;
  }
}

/** A host that can't take a new file now: signed out, no cloud here, or it doesn't answer. */
const NO_HOST = new Set(["signed-out", "no-cloud", "unreachable", "cloud-unavailable", "unavailable", "no-host", "no-answer"]);

/** The class a file on this device becomes on a host, for an app whose files move there once the person is signed in; undefined for one whose files stay. */
export const classMovedTo = (app: InstalledApp): string | undefined => (app.remote || !app.movesIn ? undefined : firstClass(app));

/**
 * A file on this device of an app with LiveWorkers moves to a host when it opens (sandbox.ts, at the app's hello): the
 * host new files go to (the person's default host; the app has no say). A LiveWorker of the app's first class is made
 * there, as New would have made it signed in, and the live file becomes it under the same id; an app that kept data
 * for the file in its frame moves it in (frame storage is only a cache: Safari wipes it at every quit). Answers the
 * LiveWorker, or undefined when the file stays on this device: the app has no LiveWorkers, or no host can take it
 * now (signed out, offline). A file already on a host answers its own. One move per file at a time, in every window:
 * a second finds the first's.
 */
export async function moveToHost(app: InstalledApp, id: string): Promise<string | undefined> {
  const cls = classMovedTo(app);
  if (!cls || !(await canMakeOnHosts())) return undefined;
  const move = async () => {
    const g = await getLiveFile(id);
    if (!g || g.app !== app.id) return undefined;
    if (g.actor) return g.actor;
    // A file shared by link (alto.shareFile) and a workspace are already where they belong.
    if (g.kind !== "local" || g.live || g.actors) return undefined;
    const make = (once?: string) => newLiveWorker(backendApp(app), cls, { ...(g.title ? { title: g.title } : {}), once });
    let actor: string;
    try {
      // The same id every time this file is moved: the next open, after a move cut off midway, finds the LiveWorker it
      // made. The device and the time are in it because an app's first file has the app's own id, everywhere and again.
      const once = await bytesHash(new TextEncoder().encode(`${deviceId()}\n${g.id}\n${g.createdAt}`));
      // That LiveWorker is in Trash since: another one.
      actor = (await make(once).catch((e) => (e instanceof CloudError && e.code === "exists" ? make() : Promise.reject(e)))).id;
    } catch (e) {
      if (e instanceof CloudError && NO_HOST.has(e.code)) return undefined;
      throw e;
    }
    return (await moveLiveFileTo(id, actor))?.actor;
  };
  return navigator.locks ? navigator.locks.request(`alto:move-file:${id}`, move) : move();
}

/** Where New makes a file: the host the person last made or picked one of the app's files on, else the default; this device for an app without LiveWorkers or a host. */
export async function newPlace(app: InstalledApp): Promise<string> {
  if (app.remote || !classesOf(app).length || !(await canMakeOnHosts())) return DEVICE;
  return lastPlace(app.bundleId)?.host ?? newHosts()[0];
}

/**
 * New as the shell offers it (alto.newLiveFile(), an app's start page): a draft for an app whose files start as one
 * (drafts.ts) when it goes to the cloud, the one host with drafts: one of theirs left blank, else a new one; else the New dialog (host, folder, name), or a
 * file on this device when the app has no LiveWorkers or there is no host to make one on. The live file id (or what
 * newFile answers signed out), or null when the person cancelled.
 */
export async function newOf(app: InstalledApp): Promise<string | null> {
  const place = await newPlace(app);
  if (place === DEVICE) return newFile(app);
  if (place === CLOUD && startsAsDraft(app)) {
    const blank = await takeBlank(app);
    if (blank) return blank;
    const made = await newLiveWorker(backendApp(app), classesOf(app)[0], { host: CLOUD, draft: true, title: "Untitled" });
    dropCloudTreeCache();
    const id = await liveFileForLiveWorker(app, made.id, "new", "Untitled");
    noteDraft(id);
    return id;
  }
  const id = await createFile(app);
  return id ? liveFileForLiveWorker(app, id, "new") : null;
}

// --- The Files app

/** A file's address: its host's path for it, with its app's extension (for show; the path is the same without). */
export function fileUrl(f: Pick<HomeFile, "path" | "host" | "app">, origin: string): string | undefined {
  if (!f.path || f.host !== CLOUD) return undefined;
  const ext = f.app.extension;
  return `${origin}${f.path}${ext && !f.path.toLowerCase().endsWith(`.${ext}`) ? `.${ext}` : ""}`;
}

/** The shell and the host agree on which apps keep history. Only the file's owner sees it. */
export function hasHistory(f: HomeFile): boolean {
  if (!keepsHistory(f.host) || !f.liveWorker || f.role !== "owner" || f.workspace || f.install) return false;
  return keepsCopies({ did: f.app.bundleId, network: f.app.network ?? [], connections: f.app.connections });
}

/** Whether anyone but the person can open a file: people on it, a link that works, or it is someone else's. Another host's word on links isn't taken. */
export const isShared = (f: HomeFile): boolean => !!(f.liveFile?.live || f.shared || (f.host === CLOUD && f.link) || (f.role && f.role !== "owner"));

/**
 * What alto.files.all() answers: every file, read-only, and every host, this device first. `states`: the hosts whose
 * files aren't all in it, which only Browse reads (`state` on the host; apps/browse/src/files.ts), so it is in no SDK type;
 * nor is `looks`: the host keeps a folder's color and icon.
 * `people`: who is in the shared cloud files, by id, for Browse alone too.
 */
export function fileIndex(
  files: HomeFile[],
  savedHosts: string[],
  folders: HostFolder[],
  apps: Pick<AppSummary, "bundleId" | "name" | "source" | "signedHere" | "heritage">[] = [],
  states: ReadonlyMap<FileHost, ListingState> = new Map(),
  people: Record<string, FilePeople> = {},
): FileIndex {
  const ids = [DEVICE, CLOUD, ...savedHosts];
  for (const f of files) if (!ids.includes(f.host)) ids.push(f.host);
  return {
    hosts: ids.map((id) => ({ id, label: hostLabel(id), ...(id === CLOUD ? { folders: true as const, trash: true as const, looks: true } : {}), ...(states.has(id) ? { state: states.get(id) === "loading" ? "loading" : "unreachable" } : {}) })),
    folders: folders.map(({ id, host, name, parent, color, icon }) => ({ id, host, name, parent, ...(color ? { color } : {}), ...(icon ? { icon } : {}) })),
    files: files.map((f) => ({
      key: f.key,
      title: f.title,
      app: { did: f.app.bundleId, name: f.app.name, ...(f.app.icon ? { icon: f.app.icon } : {}), ...(f.app.extension ? { ext: f.app.extension } : {}) },
      host: f.host,
      hostLabel: hostLabel(f.host),
      location: fileLocation(f),
      // When it last changed: read by Browse (changedAt), in no SDK type yet.
      ...(f.updated !== undefined ? { updated: f.updated } : {}),
      // Read by alto-ui/files (isDraft), in no SDK type yet.
      ...(f.draft ? { draft: true } : {}),
      ...(f.size !== undefined ? { size: f.size } : {}),
      ...(f.at !== undefined ? { at: f.at } : {}),
      ...(isShared(f) ? { shared: true as const } : {}),
      // Read by Browse (apps/browse/src/files.ts peopleIn, hasLink), in no SDK type yet. The cloud's word alone, not another host's.
      ...(f.host === CLOUD && f.shared ? people[f.key] : {}),
      ...(f.host === CLOUD && f.link ? { link: true } : {}),
      // Its app lets other apps show its files (alto.embedFile): Browse shows it at its `url`. In no SDK type yet, too.
      ...(f.host === CLOUD && !f.draft && f.app.embeddableFiles ? { embeds: true } : {}),
      ...(f.workspace ? { workspace: f.workspace.length } : {}),
      ...(f.install ? { install: true as const } : {}),
      ...(f.openWeb ? { openWeb: true as const } : {}),
      ...(f.role ? { role: f.role } : {}),
      ...(f.folder ? { folder: f.folder } : {}),
      ...(fileUrl(f, location.origin) ? { url: fileUrl(f, location.origin) } : {}),
      ...(hasHistory(f) ? { history: true as const } : {}),
      // The installed forks of its app, for a file that can be forked (alto.files.fork).
      ...(mayFork(f) && forksOf(f.app, apps).length ? { forks: forksOf(f.app, apps).map((a) => ({ did: a.bundleId, name: a.name })) } : {}),
    })),
  };
}

/** What a listing doesn't have. */
interface Missing {
  /** The hosts whose files aren't all in it: unreachable, or still being asked (filesSoFar). */
  states: ReadonlyMap<FileHost, ListingState>;
  /** Of the cloud's, only these apps' files aren't in it, by DID: still being asked, or (`silent`) their store didn't answer. Unset while none of the cloud's are. */
  late?: ReadonlySet<string>;
  silent?: ReadonlySet<string>;
  /** The silent apps, in words: "Canvas and 1 other app". */
  silentApps?: string;
}
export interface FileTree extends Missing {
  files: HomeFile[];
  folders: HostFolder[];
  trash: TrashFile[];
  /** The agent sessions in Trash couldn't be read, and aren't in `trash`. */
  sessionsUnread?: true;
}

/** What isn't in a listing: `cloud` and `hosts` as they have answered, each `over` once it has or was given up on. */
function missingOf(apps: AppSummary[], parts: { host: FileHost; value?: Listed; over?: boolean }[], cloud: CloudListed | undefined): Missing {
  const states = new Map<FileHost, ListingState>();
  for (const { host, value, over } of parts) if (!over || !value || value.unread) states.set(host, !over ? "loading" : signedOutOf(host) ? "signed-out" : "unreachable");
  if (!cloud || !states.has(CLOUD) || (states.get(CLOUD) === "unreachable" && !cloud.silent.size)) return { states };
  const names = apps.filter((a) => cloud.silent.has(a.bundleId)).map((a) => a.name);
  // The cloud keeps no names of apps that aren't here.
  const others = [...cloud.silent].filter((did) => !apps.some((a) => a.bundleId === did)).length;
  const words = [...names, ...(others ? [`${others} ${names.length ? "other " : ""}${others > 1 ? "apps" : "app"}`] : [])];
  return { states, late: cloud.late, silent: cloud.silent, ...(words.length ? { silentApps: new Intl.ListFormat("en").format(words) } : {}) };
}

async function treeOf(all: ReturnType<typeof together>, missing: Missing): Promise<FileTree> {
  const [apps, liveFiles, hidden] = await Promise.all([listApps(), listLiveFiles(), hiddenLiveWorkers()]);
  const trash = trashFiles(apps, all.trash, all.trashElsewhere, all.sessions ?? []);
  return { ...missing, files: homeFiles(apps, liveFiles, all.actors, new Set([...hidden, ...trash.map((t) => t.key)]), all.others, all.named), folders: all.folders, trash, ...(all.sessions ? {} : { sessionsUnread: true as const }) };
}

/**
 * Every file, as the Files app lists them: this device's live files and every host's LiveWorkers, without Trash and what was
 * removed from Files; with the hosts' folders and Trash. `hosts`: the ones to ask besides the cloud. `keys`: only these
 * files matter, so it waits for none of the cloud's apps but theirs.
 */
export async function loadFileTree(hosts = liveWorkerHosts(), keys?: readonly string[]): Promise<FileTree> {
  const apps = await listApps();
  const inCloud = keys?.filter((key) => parseLiveWorkerId(key)?.host === CLOUD);
  const [cloud, ...others] = await Promise.all([inCloud ? (inCloud.length ? cloudWith(inCloud, apps) : undefined) : askCloud(apps).answer, ...hosts.map((h) => listHost(h, apps))]);
  const parts = [...(cloud ? [cloud] : []), ...others].map((value) => ({ host: value.host, value, over: value !== cloud || !cloud.late.size }));
  return treeOf(together(apps, cloud, others), missingOf(apps, parts, cloud));
}

/** What the hosts have said within a moment, `wait`. `parts`: with the files of the cloud's apps that are in, while others are asked. */
async function listedSoFar(parts: boolean, wait = SO_FAR_MS): Promise<{ listed: ReturnType<typeof together> } & Missing> {
  const apps = await listApps();
  const { cloud, hosts, ...asked } = currentRound(apps);
  const all = [cloud, ...hosts];
  if (asked.ended === undefined) await Promise.race([Promise.allSettled(all.map((p) => p.answer)), new Promise((done) => setTimeout(done, wait))]);
  const now = cloud.value ?? (parts ? cloud.now() : undefined);
  return { listed: together(apps, now, hosts.flatMap((h) => h.value ?? [])), ...missingOf(apps, all, now) };
}

/** loadFileTree as far as it is known within a moment (listedSoFar): `states` has each host whose files aren't all in it. Ask again for those. */
export async function filesSoFar(parts = true, wait?: number): Promise<FileTree> {
  const { listed, ...missing } = await listedSoFar(parts, wait);
  return treeOf(listed, missing);
}

/** A store of the cloud's that didn't answer is asked again after this long, then after twice that, and so on, this often. */
const AGAIN_MS = 5_000;
const AGAIN_TIMES = 5;

/** What `read` says as the hosts answer: `got` hears it at once and again until each has answered or been given up on, or until it says false. */
async function follow<T extends Missing>(read: () => Promise<T>, got: (now: T) => boolean): Promise<void> {
  for (let tries = 0; ; ) {
    const now = await read();
    const loading = [...now.states.values()].includes("loading");
    // While a store is asked again, what was said stays.
    if (!(loading && tries) && !got(now)) return;
    if (loading) continue;
    if (!now.silent?.size || tries === AGAIN_TIMES) return;
    await new Promise((done) => setTimeout(done, AGAIN_MS * 2 ** tries++));
  }
}
export const followFiles = (got: (tree: FileTree) => boolean): Promise<void> => follow(filesSoFar, got);
/** The same, for Home: each app's LiveWorkers and Trash by app id, and the files of apps not on this device (together). */
export const followListed = (got: (now: Awaited<ReturnType<typeof listedSoFar>>) => boolean): Promise<void> => follow(() => listedSoFar(true), got);

/** Whether an app's files on a host are still being asked for. */
export const stillComing = (tree: Missing, host: FileHost, did: string): boolean => tree.states.get(host) === "loading" && (host !== CLOUD || !tree.late || tree.late.has(did));

/** `next`, with what was listed before (`was`) and is still being asked for again: it stays until its host or its app's store has answered or been given up on, unless it went from here since. */
export function keepingFiles(next: FileTree, was: FileTree | undefined): FileTree {
  const files = (was?.files ?? []).filter((f) => stillComing(next, f.host, f.app.bundleId) && !wentFromHere(f.liveWorker));
  const folders = (was?.folders ?? []).filter((d) => next.states.get(d.host) === "loading" && !(d.host === CLOUD && next.late));
  if (!files.length && !folders.length) return next;
  const kept = new Set(files.map((f) => f.key));
  return { ...next, files: [...next.files.filter((f) => !kept.has(f.key)), ...files].sort(lastOpenedFirst), folders: [...next.folders, ...folders] };
}

/** What to say of the files a tree couldn't be given: the hosts out of reach, and the cloud's apps that didn't answer. Undefined when none. `did`: of this app's alone. */
export function unlisted(tree: Missing | undefined, did?: string): string | undefined {
  const hosts = [...(tree?.states ?? [])].flatMap(([host, state]) => (state !== "loading" && !(host === CLOUD && tree!.silent?.size) ? [host] : []));
  const apps = did === undefined ? tree?.silentApps : tree?.silent?.has(did) && "this app";
  return [hosts.length && filesUnread(hosts).message, apps && `Alto couldn't list the files of ${apps}.`].filter(Boolean).join(" ") || undefined;
}

/** Said with what is in Trash when the agent sessions there couldn't be read. */
export const SESSIONS_UNREAD = "Alto couldn't read your agent sessions in Trash. Try again in a moment.";

/**
 * The cloud's Trash, from the round filesSoFar has going, else from the cloud alone: no other host keeps one.
 * `sessionsUnread`: the agent sessions in it couldn't be read, and only its files are here.
 */
export async function loadTrash(): Promise<Pick<FileTree, "trash" | "sessionsUnread">> {
  const apps = await listApps();
  const { trash, trashElsewhere, sessions, unread } = await (goingRound(roundOf(apps))?.cloud ?? askCloud(apps)).answer;
  if (unread) throw filesUnread();
  // The next read asks for them again, and isn't the listing kept for a moment.
  if (!sessions) dropCloudTreeCache();
  return { trash: trashFiles(apps, new Map(trash), trashElsewhere, sessions ?? []), ...(sessions ? {} : { sessionsUnread: true as const }) };
}

/**
 * The file with this key, asking only the cloud and the host the key names: another that is slow or off isn't waited for.
 * Throws filesUnread when it isn't found and its host didn't answer.
 */
export async function findFile(named: unknown): Promise<HomeFile | undefined> {
  // One that was on this device alone when it was listed may have moved to a host since: its live file here says where.
  const key = (typeof named === "string" && !parseLiveWorkerId(named) && (await getLiveFile(named))?.actor) || named;
  const tree = await loadFileTree(hostsOf(key), typeof key === "string" ? [key] : undefined);
  const file = tree.files.find((f) => f.key === key);
  if (!file) mustAnswer(tree, key);
  return file;
}

/** Throws filesUnread while the host of the file `key` names didn't answer for it: what it is now isn't known. */
export function mustAnswer(tree: FileTree, key: unknown): void {
  const host = typeof key === "string" ? parseLiveWorkerId(key)?.host : undefined;
  if (!host || !tree.states.has(host)) return;
  const app = host === CLOUD && tree.late ? tree.files.find((f) => f.key === key)?.app.bundleId : undefined;
  if (!app || tree.late!.has(app) || tree.silent!.has(app)) throw filesUnread([host]);
}

/** The host a file's key names, if it is one besides the cloud. */
export function hostsOf(key: unknown): LiveWorkerHost[] {
  const host = typeof key === "string" ? parseLiveWorkerId(key)?.host : undefined;
  return liveWorkerHosts().filter((h) => h.id === host);
}
