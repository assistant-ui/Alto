// The shell's Open and New dialogs (01-spec/01-app-files.md, "Open and New"): an app asks with
// appos.files.open() or appos.files.create() (and appos.newLiveFile()); the shell shows its own dialog, so a
// sandboxed app never sees the file tree. Open browses a host's folders and this app's files there (of `kind`,
// one of the app's LiveWorker classes, when given); New picks a host, a folder (or makes one) and a name. Both
// start where the user last made or picked a file of the app. The app gets only what the user picked or made.
// Apps with appos.multiple may pick several: the shell saves them as a workspace, a file on this device that
// names them. The Files app's New uses the same dialog, with the app to pick too.
// One request at a time; FilePicker (src/components) answers it.
import { getApp, listApps, type InstalledApp } from "./apps";
import { CLOUD, parseLiveWorkerId } from "./live-workers/model";
import { liveWorkerHosts, defaultLiveWorkerHost, type LiveWorkerEntry } from "./live-workers/hosts";
import { backendApp, fileTitle, listLiveWorkers, newLiveWorker } from "./backend";
import { createLiveFile, findLiveWorkerLiveFile, liveFilesOf, type LiveFile } from "./live-files";
import { appManifest } from "./hosted";
import { CloudError, cloudTree, driveChange, loadAccount, type CloudFolder } from "./cloud";

export interface PickRequest {
  id: number;
  /** "open" (the Open dialog, which can switch to New) or "new" (New alone). */
  mode: "open" | "new";
  /** The app whose files these are; none in the Files app's New, where the user picks it. */
  app?: InstalledApp;
  /** Where New starts: a host and a folder there (the Files app's view). */
  at?: { host: string; folder: string };
  multiple: boolean;
  /** One of the app's LiveWorker classes: the sheet lists and makes only files of it. */
  kind?: string;
  /**
   * The ids picked or made, the app they are of (the one the Files app's New picked), the name New gave it or the one
   * picked file's name as the dialog showed it, and whether New made it.
   */
  resolve: (ids: string[] | null, app?: InstalledApp, name?: string, made?: boolean) => void;
}

let current: PickRequest | undefined;
const queue: PickRequest[] = [];
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
let seq = 0;

export const currentPick = () => current;
export function onPicks(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Shows the dialog: the LiveWorker ids the user picked or made, the app they are of and the name, or null when they cancelled. */
function ask(
  app: InstalledApp | undefined,
  { multiple = false, kind, mode = "open", at }: { multiple?: boolean; kind?: string; mode?: "open" | "new"; at?: { host: string; folder: string } },
): Promise<{ ids: string[]; app?: InstalledApp; name?: string; made?: true } | null> {
  return new Promise((resolve) => {
    const done = (ids: string[] | null, of?: InstalledApp, name?: string, made?: boolean) =>
      resolve(ids ? { ids, ...(of ? { app: of } : {}), ...(name ? { name } : {}), ...(made ? { made: true as const } : {}) } : null);
    queue.push({ id: ++seq, mode, ...(app ? { app } : {}), ...(at ? { at } : {}), multiple: multiple && app?.multiple === true, ...(kind ? { kind } : {}), resolve: done });
    if (!current) next();
  });
}

function next() {
  current = queue.shift();
  changed();
}

/** The picker's answer (FilePicker calls it once), with the app the files are of; `made`: New made the file. */
export function answerPick(id: number, ids: string[] | null, app?: InstalledApp, name?: string, made?: boolean) {
  if (current?.id !== id) return;
  current.resolve(ids && ids.length ? ids : null, app, name, made);
  next();
}

/** The hosts New can make a file on: the cloud and every host the shell is signed in to; the default first. */
export function newHosts(): string[] {
  const all = [CLOUD, ...liveWorkerHosts().map((h) => h.id)];
  const def = defaultLiveWorkerHost();
  return [def, ...all.filter((h) => h !== def)];
}

/** The app's declared LiveWorker classes, in manifest order. */
export function classesOf(app: InstalledApp): string[] {
  try {
    return Object.keys(appManifest(app).actors ?? {});
  } catch {
    return [];
  }
}

/** Throws unless `kind` is one of the app's LiveWorker classes (none given: fine). */
function checkKind(app: InstalledApp, kind: string | undefined) {
  if (kind !== undefined && !classesOf(app).includes(kind)) throw new CloudError("bad-request", `${app.name} has no kind of file named ${kind}.`);
}

/** This app's LiveWorkers on every host (of `kind` when given), for the picker. */
export const pickable = async (app: InstalledApp, kind?: string) => {
  const all = await listLiveWorkers(backendApp(app));
  return kind ? all.filter((f) => f.name === kind) : all;
};

/**
 * Each file's name for the picker, as it arrives: what the file says (its LiveWorker's title()), else its title on
 * Home here. Files with neither stay unnamed (the picker shows the app's name).
 */
export async function pickTitles(app: InstalledApp, ids: string[], got: (id: string, title: string) => void): Promise<void> {
  const home = new Map((await liveFilesOf(app.id)).flatMap((g) => (g.actor && g.title ? [[g.actor, g.title] as const] : [])));
  for (const [id, title] of home) if (ids.includes(id)) got(id, title);
  const b = backendApp(app);
  await Promise.all(ids.map(async (id) => {
    const title = await fileTitle(b, id);
    if (title) got(id, title);
  }));
}

/**
 * Whether a file New makes of `cls` on `host` is the app's home file there (01-spec/01-app-files.md, "Home files"):
 * for an app with appos.home, a file of its home class (its first) on a host where it has no home file yet, among the
 * app's files on every host (`files`). So a home app's home file can be on the host the user picks in New, and Home
 * and Apps find it there once the default host has none.
 */
function marksHome(app: Pick<InstalledApp, "home">, classes: readonly string[], cls: string, host: string, files: readonly LiveWorkerEntry[]): boolean {
  return !!app.home && cls === classes[0] && !files.some((f) => f.home && parseLiveWorkerId(f.id)?.host === host);
}

/** A new file of the app on `host`: of `kind`, else its first declared LiveWorker class, named and placed when the host keeps names (the cloud). */
export async function newOnHost(app: InstalledApp, host: string, kind?: string, { name, folder }: { name?: string; folder?: string } = {}): Promise<string> {
  const classes = classesOf(app);
  const cls = kind ?? classes[0];
  if (!cls) throw new CloudError("no-class", `${app.name} has no files on hosts.`);
  const home = app.home ? marksHome(app, classes, cls, host, await listLiveWorkers(backendApp(app))) : false;
  return (await newLiveWorker(backendApp(app), cls, { host, ...(home && { home }), ...(name ? { title: name } : {}), ...(folder ? { folder } : {}) })).id;
}

/** What the dialog browses: the cloud's folders and each file's name and folder there; signed out, none (and `signedIn` false). */
export async function pickTree(): Promise<{ folders: CloudFolder[]; named: Map<string, { title?: string; folder?: string }>; signedIn: boolean }> {
  if ((await loadAccount()).status !== "signed-in") return { folders: [], named: new Map(), signedIn: false };
  const t = await cloudTree().catch(() => ({ files: [], folders: [] }));
  return { folders: t.folders, named: new Map(t.files.map((f) => [f.id, { title: f.title, folder: f.folder }])), signedIn: true };
}

/** New folder in the dialog: a folder in the cloud in `parent` ("" the top), under a free name ("untitled folder 2"). */
export async function newCloudFolder(name: string, parent: string): Promise<CloudFolder> {
  const { folder } = await driveChange({ op: "mkdir", name, parent });
  if (!folder) throw new CloudError("error", "The folder wasn't made.");
  return folder;
}

/** Where in a host the dialog is: `folder` "" is its top. */
export interface Place {
  host: string;
  folder: string;
}

const PLACES = "appos:picker-places";

const readPlaces = (): Record<string, Place & { def?: string }> => {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(PLACES) ?? "{}");
    return all && typeof all === "object" ? (all as Record<string, Place & { def?: string }>) : {};
  } catch {
    return {};
  }
};

/**
 * Where the dialog starts for an app (by DID): where the user last made or picked one of its files here, while that
 * host is still one of theirs and the default host is the one it was then (a new default in Settings wins). The
 * folder may be gone since; the dialog checks.
 */
export function lastPlace(did: string): Place | undefined {
  const p = readPlaces()[did];
  if (!p || typeof p.host !== "string" || typeof p.folder !== "string") return undefined;
  if (p.def !== defaultLiveWorkerHost() || !newHosts().includes(p.host)) return undefined;
  return { host: p.host, folder: p.folder };
}

export function rememberPlace(did: string, { host, folder }: Place) {
  try {
    localStorage.setItem(PLACES, JSON.stringify({ ...readPlaces(), [did]: { host, folder, def: defaultLiveWorkerHost() } }));
  } catch {
    // Private mode or full: the dialog starts at the default host next time.
  }
}

/** The apps the Files app's New can make a file of: those with LiveWorkers, by name. */
export async function newableApps(): Promise<InstalledApp[]> {
  const all = await Promise.all((await listApps()).filter((a) => !a.remote).map((a) => getApp(a.id)));
  return all.filter((a): a is InstalledApp => !!a && classesOf(a).length > 0).sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether New can make a file on a host here: signed in to the cloud, or to another host. */
export async function canMakeOnHosts(): Promise<boolean> {
  return liveWorkerHosts().length > 0 || (await loadAccount()).status === "signed-in";
}

/**
 * The Files app's New, at a host and folder: the user picks the app, where and the name. The file made there and its
 * app (the caller opens it in its app), or null when they cancelled.
 */
export async function createAnyFile(at: { host: string; folder: string }): Promise<{ id: string; app: InstalledApp; title?: string } | null> {
  const made = await ask(undefined, { mode: "new", at });
  return made?.app ? { id: made.ids[0], app: made.app, ...titled(made.app, made.name) } : null;
}

/** The name typed in New as the file's title on this device, so the app sees it (appos.liveFile()); none when it is the app's own. */
const titled = (app: Pick<InstalledApp, "name">, name?: string): { title?: string } => (name && name !== app.name ? { title: name } : {});

/**
 * The New dialog for `app` (appos.files.create(), appos.newLiveFile()): the file the user made there, now a file on
 * this device too (on Home), or null when they cancelled.
 */
export async function createFile(app: InstalledApp, { kind }: { kind?: string } = {}): Promise<string | null> {
  checkKind(app, kind);
  const made = await ask(app, { mode: "new", ...(kind ? { kind } : {}) });
  if (!made) return null;
  if (!(await findLiveWorkerLiveFile(app.id, made.ids[0]))) await createLiveFile(app, { kind: "cloud", actor: made.ids[0], from: "new", ...titled(app, made.name) });
  return made.ids[0];
}

/**
 * What appos.files.open() answers: the ids, each now a file on this device
 * too (so it is on Home), and with several, the workspace that names them.
 */
export async function pickFiles(app: InstalledApp, { multiple = false, kind }: { multiple?: boolean; kind?: string } = {}): Promise<{ ids: string[]; workspace?: string } | null> {
  checkKind(app, kind);
  const picked = await ask(app, { multiple, kind });
  if (!picked) return null;
  const { ids } = picked;
  if (ids.length === 1) {
    // Named as the dialog showed it or New named it; only a file New made is numbered when it has no name of its own.
    if (!(await findLiveWorkerLiveFile(app.id, ids[0]))) await createLiveFile(app, { kind: "cloud", actor: ids[0], from: picked.made ? "new" : "home", ...titled(app, picked.name) });
    return { ids };
  }
  return { ids, workspace: (await saveWorkspace(app, ids)).id };
}

/** A workspace: a file on this device naming several LiveWorkers of the app; the same set reuses the one there is. */
async function saveWorkspace(app: Pick<InstalledApp, "id" | "bundleId" | "name">, liveWorkers: string[]): Promise<LiveFile> {
  const key = [...liveWorkers].sort().join(" ");
  const had = (await liveFilesOf(app.id)).find((g) => g.actors && [...g.actors].sort().join(" ") === key);
  return had ?? createLiveFile(app, { kind: "cloud", actors: liveWorkers, from: "new", title: `${app.name} workspace` });
}
