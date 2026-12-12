// The user's files (01-spec/01-app-files.md): every LiveWorker the user has on
// every host the shell is signed in to, and the files on this device
// (live files). Home shows apps (app-centric, decision 26); the files are in each
// app's App info, in Recent files on Home, and in the Files app. A file opens
// its app bound to it. A file-based app (appos.extension) opened without a file
// opens on its start page (src/start), where the person picks or makes one.
// Any other app follows the home rule: an app with appos.home opens its home
// file on the default host, made on first open; others open their last-used
// file (or workspace), or a new one.
import { CLOUD, parseLiveWorkerId, type Role } from "./live-workers/model";
import { liveWorkerHosts, defaultLiveWorkerHost, type LiveWorkerEntry, type AppRef, type HostFile } from "./live-workers/hosts";
import { fetchBundle, getApp, installBundle, listApps, type AppSummary, type InstalledApp } from "./apps";
import { liveWorkerCall, backendApp, listLiveWorkers, listTrash, newLiveWorker, type TrashEntry } from "./backend";
import { CloudError, cloudTree, loadAccount, type CloudFolder } from "./cloud";
import { createLiveFile, deleteLiveWorkerLiveFiles, deleteLiveFile, findLiveWorkerLiveFile, liveFilesOf, hiddenLiveWorkers, hideLiveWorker, listLiveFiles, newLiveFile, type Eraser, type LiveFile } from "./live-files";
import { isSigned, parseSignedBundle } from "./swbn/integrity";
import { appManifest, installHosted, servedFrom } from "./hosted";
import { parseUpdateManifest, pickUpdate } from "./swbn/updates";
import { canMakeOnHosts, classesOf, createFile } from "./picker";
import { getTabs } from "./tabs";
import { startId } from "../terminal/bridge";

/** Where a file lives, for Home: "device", "cloud" or a host's name. */
export type FileHost = string;
export const DEVICE = "device";

export interface HomeFile {
  /** Its LiveWorker's id, or its live file's id for a file on this device. */
  key: string;
  app: AppSummary;
  title: string;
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
  /** The folder it is in on its host, by id (at the top when absent). */
  folder?: string;
  /** Its address on its host, /<owner's handle>/<folders>/<name>. */
  path?: string;
  /** When it last changed, when its host says. */
  updated?: number;
}

/** What a host says of a file besides its entry: its name there, its folder and its address. */
export type HostName = Pick<HostFile, "title" | "folder" | "path">;

export const hostLabel = (host: FileHost) => (host === DEVICE ? "This device" : host === CLOUD ? "appOS cloud" : host);

/** Where a file is stored, in words: its host, and how it is shared. */
export function fileLocation(f: Pick<HomeFile, "host" | "role" | "liveFile" | "workspace">): string {
  if (f.workspace) return `Workspace on ${hostLabel(DEVICE).toLowerCase()} · ${f.workspace.length} files`;
  if (f.liveFile?.live) return `${hostLabel(CLOUD)} · shared by link`;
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
    out.set(f.id, { key: f.id, app, title: f.title || app.name, host: ref.host, liveWorker: f.id, role: f.role, ...(f.home ? { home: true as const } : {}), install: f.app, ...placed(f) });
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
    out.set(key, { key, app, title: g.title || app.name, host, ...(g.actor ? { liveWorker: g.actor } : {}), ...(g.actors ? { workspace: g.actors } : {}), liveFile: g, at });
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
        title: n?.title || had?.liveFile?.title || app.name,
        host: ref.host,
        liveWorker: e.id,
        role: e.role,
        ...(had?.liveFile ? { liveFile: had.liveFile, at: had.at } : {}),
        ...(e.home ? { home: true as const } : {}),
        ...(typeof e.size === "number" ? { size: e.size } : {}),
        ...(e.openWeb ? { openWeb: true as const } : {}),
        ...(typeof e.storage === "number" ? { storage: e.storage } : {}),
        ...(e.shared ? { shared: true as const } : {}),
        ...(typeof e.updated === "number" ? { updated: e.updated } : {}),
        ...placed(n ?? {}),
      });
    }
  }
  // A workspace's LiveWorkers show as the workspace.
  const inWorkspace = new Set(liveFiles.filter((g) => g.actors && byId.has(g.app)).flatMap((g) => g.actors!));
  // Removed from Home here, or in the cloud's Trash.
  return [...out.values()].filter((f) => !f.liveWorker || (!inWorkspace.has(f.liveWorker) && !hidden.has(f.liveWorker))).sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
}

const placed = (f: HostName): Pick<HomeFile, "folder" | "path"> => ({ ...(f.folder ? { folder: f.folder } : {}), ...(f.path ? { path: f.path } : {}) });

/** A folder on a host (the cloud's Drive). */
export interface HostFolder extends CloudFolder {
  host: FileHost;
}

/**
 * Every installed app's LiveWorkers and its cloud Trash, by app id (apps from a
 * URL have none), `others`: every host's files of apps not on this device, and
 * `named` and `folders`: each file's name and folder on its host, and the hosts' folders.
 */
export async function listAllLiveWorkers(): Promise<{
  actors: Map<string, LiveWorkerEntry[]>;
  trash: Map<string, TrashEntry[]>;
  others: HostFile[];
  named: Map<string, HostName>;
  folders: HostFolder[];
}> {
  const apps = await listApps();
  const installed = new Set(apps.map((a) => a.bundleId));
  // A host that doesn't answer (or predates GET /files) lists nothing.
  const listed = Promise.all([
    loadAccount()
      .then((a) => (a.status === "signed-in" ? cloudTree() : { files: [], folders: [] }))
      .catch(() => ({ files: [] as HostFile[], folders: [] as CloudFolder[] })),
    ...liveWorkerHosts().map((h) => h.files().then((files) => ({ files, folders: [] as CloudFolder[] }), () => ({ files: [] as HostFile[], folders: [] as CloudFolder[] }))),
  ]);
  const others = listed.then((l) => l.flatMap((x) => x.files).filter((f) => !installed.has(f.app.did)));
  const lists = await Promise.all(
    apps
      .filter((a) => !a.remote)
      .map(async (a) => {
        const full = await getApp(a.id);
        const b = full && backendApp(full);
        return [a.id, b ? await listLiveWorkers(b) : [], b ? await listTrash(b) : []] as const;
      }),
  );
  const all = await listed;
  const named = new Map(all.flatMap((x) => x.files).filter((f) => f.title || f.folder || f.path).map((f) => [f.id, { title: f.title, folder: f.folder, path: f.path }]));
  // The cloud's are the first list; other hosts keep no folders yet.
  const folders = all[0]!.folders.map((f) => ({ ...f, host: CLOUD }));
  return { actors: new Map(lists.map(([id, l]) => [id, l])), trash: new Map(lists.map(([id, , t]) => [id, t])), others: await others, named, folders };
}

/** A URL that names a signed bundle, not a feed: a .swbn, or a host's bundle by hash. */
const bundlePath = (url: string) => /(\.swbn|\/bundles\/[^/]+\/[0-9a-f]{128})$/i.test(new URL(url).pathname);

/**
 * Gets the app a host named for one of its files: the build the host keeps, its bundle, or the newest build its update
 * feed lists. Read by range where it is served (src/lib/hosted.ts), so nothing is downloaded; else installed whole.
 */
export async function installRef(ref: AppRef): Promise<AppSummary> {
  const source = (value: string) => ({ kind: "url" as const, value });
  const hosted = (url: string) => (servedFrom(url) ? installHosted(url, source(url), ref.did) : Promise.resolve(null));
  const kept = ref.bundle && (await hosted(ref.bundle));
  if (kept) return kept;
  let src = ref.src;
  if (bundlePath(src)) {
    const got = await hosted(src);
    if (got) return got;
  }
  const res = await fetch(src, { credentials: "omit" });
  if (!res.ok) throw new Error(`Couldn't get ${ref.name ?? "the app"} from ${src} (${res.status}).`);
  let bytes: ArrayBuffer;
  if ((res.headers.get("content-type") ?? "").includes("json")) {
    const newest = pickUpdate(parseUpdateManifest(await res.json(), src), undefined);
    if (!newest) throw new Error(`${src} lists no build of ${ref.name ?? "the app"}.`);
    src = newest.src;
    const got = await hosted(src);
    if (got) return got;
    bytes = await fetchBundle(src);
  } else bytes = await res.arrayBuffer();
  // Only the app the host named: its file runs under that DID.
  if (!isSigned(new Uint8Array(bytes)) || parseSignedBundle(new Uint8Array(bytes)).webBundleId !== ref.did) {
    throw new Error(`${src} isn't ${ref.name ?? ref.did}.`);
  }
  return installBundle(bytes, { kind: "url", value: src });
}

// --- Delete (01-spec/01-app-files.md, "Delete")

/** What Delete does to a file: "trash" (the cloud), "delete" (for good: another host, this device), or "remove" (only from Home here). */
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
  if (!f.liveWorker || f.workspace) return f.liveFile ? deleteLiveFile(f.liveFile.id, erase) : undefined;
  if (kind === "remove") return hideLiveWorker(f.liveWorker, erase);
  if (!(await signedInTo(f.host))) throw new Error(`Sign in to ${hostLabel(f.host)} to delete.`);
  const app = await getApp(f.app.id);
  if (!app) throw new Error("That app is gone.");
  try {
    await liveWorkerCall(backendApp(app), f.liveWorker, "_delete", { title: f.title });
  } catch (e) {
    // Gone from its host already: only this device remembered it.
    if (!(e instanceof CloudError && e.code === "no-actor")) throw e;
  }
  await deleteLiveWorkerLiveFiles(f.liveWorker, erase);
}

/** A file in the cloud's Trash. */
export interface TrashFile {
  key: string;
  app: AppSummary;
  title: string;
  deleted: number;
}

export function trashFiles(apps: AppSummary[], trash: Map<string, TrashEntry[]>): TrashFile[] {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const out: TrashFile[] = [];
  for (const [appId, entries] of trash) {
    const app = byId.get(appId);
    if (app) for (const e of entries) out.push({ key: e.id, app, title: e.title || app.name, deleted: e.deleted });
  }
  return out.sort((a, b) => b.deleted - a.deleted);
}

/** Restore: back on Home, with its title. */
export async function restoreFile(t: TrashFile): Promise<void> {
  const app = await getApp(t.app.id);
  if (!app) throw new Error("That app is gone.");
  await liveWorkerCall(backendApp(app), t.key, "_restore");
  await createLiveFile(app, { kind: "cloud", actor: t.key, from: "home", ...(t.title !== app.name ? { title: t.title } : {}) });
}

/** Delete now: gone for good, before its 30 days. */
export async function purgeFile(t: TrashFile): Promise<void> {
  const app = await getApp(t.app.id);
  if (!app) throw new Error("That app is gone.");
  await liveWorkerCall(backendApp(app), t.key, "_purge");
}

/** This device's live file for a LiveWorker file: the one it has, or a new one. Returns the live file's id to open. */
export async function liveFileForLiveWorker(app: Pick<InstalledApp, "id" | "bundleId" | "name">, liveWorker: string, from: LiveFile["from"] = "home", title?: string): Promise<string> {
  return ((await findLiveWorkerLiveFile(app.id, liveWorker)) ?? (await createLiveFile(app, { kind: "cloud", actor: liveWorker, from, ...(title ? { title } : {}) }))).id;
}

/** Opens a Home file: the live file id to navigate to. */
export async function openHomeFile(f: HomeFile): Promise<string> {
  if (f.liveFile) return f.liveFile.id;
  const app = f.install ? await installRef(f.install) : f.app;
  return liveFileForLiveWorker(app, f.liveWorker!);
}

export interface HomeDeps {
  /** The app's LiveWorkers on every host. */
  list(): Promise<LiveWorkerEntry[]>;
  /** Its home file on the default host: the one there is, or a new one. */
  create(): Promise<{ id: string }>;
  /** "cloud" or a host's name. */
  defaultHost: string;
}

/**
 * The home rule: the app's one home file. The default host's when it has
 * one, else the one another host has; made on the default host only when no
 * host has one yet (or, when the default host can't make it, the error).
 * Returns the LiveWorker id.
 */
export async function homeFile(deps: HomeDeps): Promise<string> {
  const homes = (await deps.list()).filter((e) => e.home);
  const here = homes.find((e) => parseLiveWorkerId(e.id)?.host === deps.defaultHost) ?? homes[0];
  if (here) return here.id;
  return (await deps.create()).id;
}

/** The class an app's new LiveWorkers are: the first its manifest declares. */
function firstClass(app: InstalledApp): string | undefined {
  try {
    return Object.keys(appManifest(app).actors ?? {})[0];
  } catch {
    return undefined;
  }
}

/**
 * Where opening a file-based app goes (01-spec/01-app-files.md, "Apps and files"): its tab when one is open, its start
 * page's or else its file's used last; else its start page, a new tab. `tabs`: the open tabs' ids.
 */
export function fileAppTab(appId: string, liveFiles: readonly LiveFile[], tabs: readonly string[]): string {
  const start = startId(appId);
  if (tabs.includes(start)) return start;
  const open = liveFiles.filter((g) => g.app === appId && tabs.includes(g.id));
  const last = open.sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt))[0];
  return last?.id ?? start;
}

/**
 * What opening an app (from Home, Apps, the canvas launcher, the App Store or an install link) does: the tab id to go
 * to. A file-based app (appos.extension) goes to its open tab, else its start page (src/start), where the person picks
 * or makes a file. Any other app opens its home file (appos.home), else its last-used file or workspace, else a new one.
 */
export async function openApp(appId: string): Promise<string> {
  return (await whereAppOpens(appId, true))!;
}

/**
 * Where openApp goes when that is a file there already, without making one (undefined otherwise): what a press on the
 * app starts loading before its click (src/lib/opening.ts).
 */
export function findOpen(appId: string): Promise<string | undefined> {
  return whereAppOpens(appId, false);
}

async function whereAppOpens(appId: string, make: boolean): Promise<string | undefined> {
  const app = await getApp(appId);
  if (!app) throw new Error("That app is gone.");
  if (app.extension) return fileAppTab(app.id, await liveFilesOf(app.id), getTabs());
  const b = backendApp(app);
  const liveWorkers = app.remote ? [] : await listLiveWorkers(b);
  if (app.home) {
    const cls = firstClass(app);
    const home = liveWorkers.some((e) => e.home);
    if (!make && !home) return undefined;
    const liveWorker = await homeFile({
      list: async () => liveWorkers,
      create: () => (cls ? newLiveWorker(b, cls, { home: true }) : Promise.reject(new Error(`${app.name} has no home file on any host yet.`))),
      defaultHost: defaultLiveWorkerHost(),
    });
    return make ? liveFileForLiveWorker(app, liveWorker) : (await findLiveWorkerLiveFile(app.id, liveWorker))?.id;
  }
  const own = homeFiles([app], await liveFilesOf(app.id), new Map([[app.id, liveWorkers]]), await hiddenLiveWorkers());
  // Newest first: the one opened last here.
  if (own.length) return make ? openHomeFile(own[0]) : own[0].liveFile?.id;
  return make ? newFile(app) : undefined;
}

/** New: a LiveWorker on the default host when the app has LiveWorkers, else a file on this device. Returns the live file id. */
export async function newFile(app: InstalledApp): Promise<string> {
  const cls = app.remote ? undefined : firstClass(app);
  if (!cls) return (await newLiveFile(app)).id;
  try {
    return await liveFileForLiveWorker(app, (await newLiveWorker(backendApp(app), cls)).id, "new");
  } catch (e) {
    // No host to make it on (signed out of the cloud, or no cloud here): a file on this device, and the app says why.
    if (e instanceof CloudError && (e.code === "signed-out" || e.code === "unavailable")) return (await newLiveFile(app)).id;
    throw e;
  }
}

/**
 * New as the shell offers it (appos.newLiveFile(), an app's start page): the New dialog (host, folder, name) when the
 * app has LiveWorkers and a host to make one on, else a file on this device. The live file id, or null when the
 * person cancelled.
 */
export async function newFromDialog(app: InstalledApp): Promise<string | null> {
  if (app.remote || !classesOf(app).length || !(await canMakeOnHosts())) return newFile(app);
  const id = await createFile(app);
  return id ? liveFileForLiveWorker(app, id, "new") : null;
}

// --- The Files app (01-spec/01-app-files.md, "The Files app")

/** One file as the Files app sees it: where it is and what it is, never its data. */
export interface IndexedFile {
  /** Its LiveWorker's id, or its live file's id: what appos.files.openInApp() takes. */
  key: string;
  title: string;
  app: { did: string; name: string; icon?: string; ext?: string };
  host: FileHost;
  hostLabel: string;
  /** Where it is stored, in words ("appOS cloud · shared with you"). */
  location: string;
  size?: number;
  /** When it was last opened here. */
  at?: number;
  shared?: true;
  /** A workspace: how many files it names. */
  workspace?: number;
  /** Its app isn't on this device yet: opening the file gets it. */
  install?: true;
  /** Open to the web; the Files app closes it with appos.files.closeOpenWeb(key). */
  openWeb?: true;
  /** The user's role in it, when its host says (owner: they rename, move, share and delete it). */
  role?: Role;
  /** The folder it is in on its host, by id; at the top when absent. */
  folder?: string;
  /** Its address, for whoever may open it: <host>/<owner's handle>/<folders>/<name>.<extension> (Copy link). */
  url?: string;
}

/** A folder on a host. `parent` is "" at the top. */
export interface IndexedFolder {
  id: string;
  host: FileHost;
  name: string;
  parent: string;
}

export interface FileIndex {
  /**
   * Every place files can be: this device, the appOS cloud, then each saved host. `folders`: the host keeps
   * folders and names (the cloud); `trash`: deleting there moves a file to Trash.
   */
  hosts: { id: FileHost; label: string; folders?: true; trash?: true }[];
  files: IndexedFile[];
  folders: IndexedFolder[];
}

/** What appos.files.all() answers: every file, read-only, and every host, this device first. */
/** A file's address: its host's path for it, with its app's extension (for show; the path is the same without). */
export function fileUrl(f: Pick<HomeFile, "path" | "host" | "app">, origin: string): string | undefined {
  if (!f.path || f.host !== CLOUD) return undefined;
  const ext = f.app.extension;
  return `${origin}${f.path}${ext && !f.path.toLowerCase().endsWith(`.${ext}`) ? `.${ext}` : ""}`;
}

export function fileIndex(files: HomeFile[], savedHosts: string[], folders: HostFolder[] = [], origin = globalThis.location?.origin ?? ""): FileIndex {
  const ids = [DEVICE, CLOUD, ...savedHosts];
  for (const f of files) if (!ids.includes(f.host)) ids.push(f.host);
  return {
    hosts: ids.map((id) => ({ id, label: hostLabel(id), ...(id === CLOUD ? { folders: true as const, trash: true as const } : {}) })),
    folders: folders.map((f) => ({ id: f.id, host: f.host, name: f.name, parent: f.parent })),
    files: files.map((f) => ({
      key: f.key,
      title: f.title,
      app: { did: f.app.bundleId, name: f.app.name, ...(f.app.icon ? { icon: f.app.icon } : {}), ...(f.app.extension ? { ext: f.app.extension } : {}) },
      host: f.host,
      hostLabel: hostLabel(f.host),
      location: fileLocation(f),
      ...(f.size !== undefined ? { size: f.size } : {}),
      ...(f.at !== undefined ? { at: f.at } : {}),
      ...(f.liveFile?.live || f.shared || (f.role && f.role !== "owner") ? { shared: true as const } : {}),
      ...(f.workspace ? { workspace: f.workspace.length } : {}),
      ...(f.install ? { install: true as const } : {}),
      ...(f.openWeb ? { openWeb: true as const } : {}),
      ...(f.role ? { role: f.role } : {}),
      ...(f.folder ? { folder: f.folder } : {}),
      ...(fileUrl(f, origin) ? { url: fileUrl(f, origin) } : {}),
    })),
  };
}

/**
 * Every file, as Home lists them: this device's live files and every host's LiveWorkers, without Trash and what was
 * removed from Home; with the hosts' folders and Trash.
 */
export async function loadFileTree(): Promise<{ files: HomeFile[]; folders: HostFolder[]; trash: TrashFile[] }> {
  const [apps, liveFiles, hidden, all] = await Promise.all([listApps(), listLiveFiles(), hiddenLiveWorkers(), listAllLiveWorkers()]);
  const trash = trashFiles(apps, all.trash);
  return { files: homeFiles(apps, liveFiles, all.actors, new Set([...hidden, ...trash.map((t) => t.key)]), all.others, all.named), folders: all.folders, trash };
}

export async function loadAllFiles(): Promise<HomeFile[]> {
  return (await loadFileTree()).files;
}
