// The shell's Open and New dialogs (the frame protocol, "Files & storage"): an app asks with
// alto.files.open() or alto.files.create() (and alto.newLiveFile()); the shell shows its own dialog, so a
// sandboxed app never sees the file tree. Open browses a host's folders and this app's files there (of `kind`,
// one of the app's LiveWorker classes, when given); New picks a host, a folder (or makes one) and a name. Both
// start where the user last made or picked a file of the app. The app gets only what the user picked or made.
// Apps with alto.multiple may pick several: the shell saves them as a workspace, a file on this device that
// names them. The Files app's New uses the same dialog, with the app to pick too.
// One request at a time; FilePicker answers it.
import { getApp, listApps } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { CLOUD, CLOUD_NAME, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { hostsToList } from "../../runtime/live-workers/saved-hosts";
import { askHostsAgain, liveWorkerHosts, defaultLiveWorkerHost, type LiveWorkerEntry, type Sending } from "../../runtime/live-workers/hosts";
import { backendApp } from "../../runtime/backend/app";
import { onPersonHere, personHere } from "../../account/person-here";
import { createLiveFile, mustBeHere } from "../livefile/create";
import { findLiveWorkerLiveFile, liveFilesOf, updateLiveFile, type LiveFile } from "../livefile/records";
import { appManifest } from "../../apps/bundles/manifest";
import { mayListFiles } from "../../apps/catalog/public-apps";
import { dropTryFile } from "../trying/try-list";
import { CloudError } from "../../platform/cloud/request";
import { loadAccount } from "../../account/session";
import { filesUnread } from "../listing/unread";
import { type CloudFolder, filesOfApp, WHOLE } from "../listing/cloud-tree";
import { appListing, ownCloudFile, ownCloudTree, type AppListing } from "../listing/own-cloud";
import { driveChange, dropCloudTreeCache } from "../listing/cloud-cache";
import { workersOnHost } from "../../runtime/live-workers/listing";
import { fileTitle, newLiveWorker } from "../../runtime/live-workers/files";

export interface PickRequest {
  id: number;
  /** Whose files it is about: who was here as it was asked (personHere). */
  who: string | null | undefined;
  /** "open" (the Open dialog, which can switch to New), "new" (New alone), or "save" (place an existing draft on its host). */
  mode: "open" | "new" | "save";
  /** The app whose files these are; none in the Files app's New, where the user picks it. */
  app?: InstalledApp;
  /** Where New or Save starts: a host and a folder there. In "save" mode the host is fixed (no cross-host migration). */
  at?: { host: string; folder: string };
  multiple: boolean;
  /** One of the app's LiveWorker classes: the sheet lists and makes only files of it. */
  kind?: string;
  /** Save mode: the existing LiveWorker being placed on Drive, its suggested name, and an optional custom heading. */
  save?: { liveWorker: string; name?: string; heading?: string };
  /**
   * The ids picked or made (or saved), the app they are of (the one the Files app's New picked), the name New/Save
   * gave it or the one picked file's name as the dialog showed it, whether New made it, and the folder Save chose.
   */
  resolve: (ids: string[] | null, app?: InstalledApp, name?: string, made?: boolean, folder?: string) => void;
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

/** Shows the dialog: the LiveWorker ids the user picked, made or saved, the app they are of, the name, and whose they are, or null when they cancelled. Throws "signed-out" when somebody else, or nobody, is here by the answer: it is of no use to them. */
async function ask(
  app: InstalledApp | undefined,
  {
    multiple = false,
    kind,
    mode = "open",
    at,
    save,
  }: { multiple?: boolean; kind?: string; mode?: "open" | "new" | "save"; at?: { host: string; folder: string }; save?: PickRequest["save"] },
): Promise<{ ids: string[]; app?: InstalledApp; name?: string; made?: true; folder?: string; who: string | null | undefined } | null> {
  await loadAccount();
  const who = personHere();
  const answer = await new Promise<{ ids: string[]; app?: InstalledApp; name?: string; made?: true; folder?: string } | null>((resolve) => {
    const done = (ids: string[] | null, of?: InstalledApp, name?: string, made?: boolean, folder?: string) =>
      resolve(ids ? { ids, ...(of ? { app: of } : {}), ...(name ? { name } : {}), ...(made ? { made: true as const } : {}), ...(folder !== undefined ? { folder } : {}) } : null);
    queue.push({ id: ++seq, who, mode, ...(app ? { app } : {}), ...(at ? { at } : {}), ...(save ? { save } : {}), multiple: multiple && app?.multiple === true, ...(kind ? { kind } : {}), resolve: done });
    if (!current) next();
  });
  mustBeHere(who);
  return answer && { ...answer, who };
}

// A dialog shows the files of who asked: it goes with them.
onPersonHere(() => {
  for (const pick of queue.splice(0)) pick.who === personHere() ? queue.push(pick) : pick.resolve(null);
  if (!current || current.who === personHere()) return;
  current.resolve(null);
  next();
});

function next() {
  current = queue.shift();
  changed();
}

/** The picker's answer (FilePicker calls it once), with the app the files are of; `made`: New made the file. */
export function answerPick(id: number, ids: string[] | null, app?: InstalledApp, name?: string, made?: boolean, folder?: string) {
  if (current?.id !== id) return;
  current.resolve(ids && ids.length ? ids : null, app, name, made, folder);
  next();
}

/** The hosts New can make a file on: the cloud and every host the shell is signed in to; the default first. */
export function newHosts(): string[] {
  const all = [CLOUD, ...liveWorkerHosts().map((h) => h.id)];
  const def = defaultLiveWorkerHost();
  return [def, ...all.filter((h) => h !== def)];
}

/** The app's declared LiveWorker classes, in manifest order. */
export function classesOf(app: Pick<InstalledApp, "manifest" | "bundle">): string[] {
  try {
    return appManifest(app).backend?.classes ?? [];
  } catch {
    return [];
  }
}

/** The class an app's new LiveWorkers are: the first its manifest declares. */
export function firstClass(app: InstalledApp): string | undefined {
  return classesOf(app)[0];
}

/** The class a file on this device becomes on a host, for an app whose files move there once the person is signed in; undefined for one whose files stay. */
export const classMovedTo = (app: InstalledApp): string | undefined => (app.remote || !app.movesIn ? undefined : firstClass(app));

/** What says how an app is tried: its record here, or its build's manifest for one that isn't here (sandboxOf). */
export type Tried = Pick<InstalledApp, "bundleId" | "remote" | "movesIn" | "needsAccount" | "placement" | "manifest" | "bundle">;
/**
 * Whether the app has nowhere to keep a new file without an account: its files are LiveWorkers, and it moves none in that
 * its frame kept on this device (alto.movesIn), or only those from before (alto.needsAccount), so a new file there would hold
 * nothing. Signed out, such an app opens on its start page, which says so (apps/start/start-pane.tsx).
 */
export const keepsFilesOnHosts = (app: Tried): boolean => !app.remote && (!app.movesIn || !!app.needsAccount) && !!classesOf(app).length;
/**
 * Whether the app runs on a file on this device with no LiveWorker behind it: it keeps its files there
 * (keepsFilesOnHosts). Never an app from a URL, whose server keeps what is done in it, nor
 * Files or Browse, which show the person's own files wherever they run.
 */
export const sandboxed = (app: Tried): boolean => !app.remote && !mayListFiles(app.bundleId) && !keepsFilesOnHosts(app);

/** The file an app runs on in its sandbox: nobody's, on this device only and in none of the person's lists. What the app keeps of it goes as it closes (InstalledApp.tried), and it makes no other file. */
export const sandboxFile = (app: InstalledApp): LiveFile => ({ id: "sandbox", tried: true, app: app.id, did: app.bundleId, kind: "local", title: "Sandbox", from: "new", createdAt: 0 });

/** Throws unless `kind` is one of the app's LiveWorker classes (none given: fine). */
function checkKind(app: InstalledApp, kind: string | undefined) {
  if (kind !== undefined && !classesOf(app).includes(kind)) throw new CloudError("bad-request", `${app.name} has no kind of file named ${kind}.`);
}

/**
 * This app's LiveWorkers (of `kind` when given) for the picker, by host: undefined for one that didn't answer, and one
 * still being asked isn't in it. `got` hears the files known so far, even when `showTree` has no names or folders for them.
 */
export async function pickable(
  app: InstalledApp,
  kind: string | undefined,
  got: (byHost: ReadonlyMap<string, LiveWorkerEntry[] | undefined>) => void,
  showTree: (tree: Awaited<ReturnType<typeof pickTree>> | undefined) => void,
): Promise<void> {
  askHostsAgain();
  const show = ({ tree, answered }: AppListing) => {
    if (answered.has(CLOUD)) showTree(tree);
    got(kind ? new Map([...answered].map(([host, entries]) => [host, entries?.filter((f) => f.name === kind)])) : answered);
  };
  show(await appListing(backendApp(app), show));
}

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
 * Whether a file New makes of `cls` on `host` is the app's home file there:
 * for an app with alto.home, a file of its home class (its first) on a host where it has no home file yet, among the
 * app's files on that host (`files`). So a home app's home file can be on the host the user picks in New, and Home
 * and Apps find it there once the default host has none.
 */
function marksHome(app: Pick<InstalledApp, "home">, classes: readonly string[], cls: string, host: string, files: readonly LiveWorkerEntry[]): boolean {
  return !!app.home && cls === classes[0] && !files.some((f) => f.home && parseLiveWorkerId(f.id)?.host === host);
}

/** A new file of the app on `host`: of `kind`, else its first declared LiveWorker class, named and placed when the host keeps names (the cloud). `exact`: a person typed the name, so a taken one is refused, not numbered. `once`: createLiveWorker's. */
export async function newOnHost(app: InstalledApp, host: string, kind?: string, { name, folder, exact, once, sending }: { name?: string; folder?: string; exact?: boolean; once?: string; sending?: Sending } = {}): Promise<string> {
  const classes = classesOf(app);
  const cls = kind ?? classes[0];
  if (!cls) throw new CloudError("no-class", `${app.name} has no files on hosts.`);
  const home = app.home ? marksHome(app, classes, cls, host, (await workersOnHost(backendApp(app), host)) ?? []) : false;
  // New makes a file: never the home file there is, whatever an older list said (home "if-free").
  return (await newLiveWorker(backendApp(app), cls, { host, ...(home && { home: "if-free" as const }), ...(name ? { title: name } : {}), ...(folder ? { folder } : {}), ...(exact && { exact }), ...(once && { once }), sending })).id;
}

/** What the dialog browses: the cloud's folders and each file's name and folder there; signed out, none (and `signedIn` false). Throws filesUnread while the cloud can't be read. `did`: the one app whose files it is about. */
export async function pickTree(did?: string): Promise<{ folders: CloudFolder[]; named: Map<string, { title?: string; folder?: string; draft?: true }>; signedIn: boolean }> {
  const { folders, named, signedIn, unread } = await ownCloudTree(did === undefined ? WHOLE : filesOfApp(did));
  if (unread) throw filesUnread();
  return { folders, named, signedIn };
}

/** Saves a draft into `folder` under `name`, in the cloud, the one host that has drafts. */
export async function saveOnHost(app: InstalledApp, liveWorker: string, { name, folder }: { name: string; folder: string }): Promise<{ name: string; folder: string }> {
  const res = await driveChange({ op: "save", app: app.bundleId, id: liveWorker, name, folder });
  // Saved from its app's sandbox: the person's file now.
  dropTryFile(liveWorker);
  dropCloudTreeCache();
  const savedName = res.file.name;
  const savedFolder = res.file.folder;
  const existing = await findLiveWorkerLiveFile(app.id, liveWorker);
  if (existing) await updateLiveFile(existing.id, { title: savedName });
  return { name: savedName, folder: savedFolder };
}

async function fileToSave(liveWorker: string) {
  if (parseLiveWorkerId(liveWorker)?.host !== CLOUD) return;
  const { file, unread } = await ownCloudFile(liveWorker);
  if (unread) throw filesUnread();
  return file;
}

export async function isCloudDraft(liveWorker: string): Promise<boolean> {
  return (await fileToSave(liveWorker))?.draft === true;
}

/**
 * Save (⌘S, Canvas's Save, Share on a draft): a draft's name and folder are asked, in the cloud, where it is; null when
 * the person cancelled. Any other file is saved already: nothing is asked and nothing changes, its name and folder are
 * the answer.
 */
export async function saveFile(
  app: InstalledApp,
  liveWorker: string,
  { name, heading }: { name?: string; heading?: string } = {},
): Promise<{ name: string; folder: string } | null> {
  const f = await fileToSave(liveWorker);
  if (!f?.draft) {
    return { name: f?.title ?? name ?? app.name, folder: f?.folder ?? "" };
  }
  const last = lastPlace(app.bundleId);
  const at = { host: CLOUD, folder: last?.host === CLOUD ? last.folder : "" };
  const saved = await ask(app, { mode: "save", at, save: { liveWorker, ...(name ? { name } : {}), ...(heading ? { heading } : {}) } });
  if (!saved) return null;
  return { name: saved.name ?? name ?? app.name, folder: saved.folder ?? "" };
}

/** Where in a host the dialog is: `folder` "" is its top. */
export interface Place {
  host: string;
  folder: string;
}

const PLACES = "alto:picker-places";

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

/**
 * The apps the Files app's New can make a file of, by name: the person's with LiveWorkers, the ones only their other devices
 * have too, which Home shows as well (appsElsewhere). `now` hears the ones here first, where there are any.
 */
export async function newableApps(now: (apps: InstalledApp[]) => void): Promise<void> {
  const makers = (apps: (InstalledApp | undefined)[]) => apps.filter((a): a is InstalledApp => !!a && classesOf(a).length > 0).sort((a, b) => a.name.localeCompare(b.name));
  const here = makers(await Promise.all((await listApps()).filter((a) => !a.remote).map((a) => getApp(a.id))));
  if (here.length) now(here);
  const { appsElsewhere } = await import("../../apps/catalog/other-apps");
  now(makers([...here, ...(await appsElsewhere().catch(() => []))]));
}

/** Whether New can make a file on a host here: signed in to the cloud, or to another host. */
export async function canMakeOnHosts(): Promise<boolean> {
  return (await hostsToList()).length > 0 || (await loadAccount()).status === "signed-in";
}

/**
 * The Files app's New, at a host and folder: the user picks the app, where and the name. The file made there its
 * app (the caller opens it in its app) and whose it is, or null when they cancelled, and for a button pressed again
 * before the dialog covered it.
 */
export async function createAnyFile(at: { host: string; folder: string }): Promise<{ id: string; app: InstalledApp; title?: string; who: string | null | undefined } | null> {
  if (makingAny) return null;
  makingAny = true;
  try {
    const made = await ask(undefined, { mode: "new", at });
    return made?.app ? { id: made.ids[0], app: made.app, who: made.who, ...titled(made.app, made.name) } : null;
  } finally {
    makingAny = false;
  }
}
let makingAny = false;

/** The name typed in New as the file's title on this device, so the app sees it (alto.liveFile()); none when it is the app's own. */
const titled = (app: Pick<InstalledApp, "name">, name?: string): { title?: string } => (name && name !== app.name ? { title: name } : {});

/** What an app that keeps its files on hosts alone (keepsFilesOnHosts) says to someone signed out, beside Sign in. */
export const accountNeeded = (app: Pick<InstalledApp, "name">) =>
  liveWorkerHosts().length ? `${app.name} needs an ${CLOUD_NAME} account for this.` : `${app.name} keeps its files in your account. Sign in or create one.`;

/** Whether the person has nowhere to have a file but this device: no account and no host. */
export const noHosts = async (): Promise<boolean> => !(await hostsToList()).length && (await loadAccount()).status === "signed-out";

/** The dialogs are of hosts' files alone: with none there is nothing in them, and the app hears why (the sandbox tells the person). */
async function mustHaveHosts(app: InstalledApp) {
  if (await noHosts()) throw new CloudError("signed-out", accountNeeded(app));
}

/**
 * The New dialog for `app` (alto.files.create(), alto.newLiveFile()): the file the user made there, now a file on
 * this device too (on Home), or null when they cancelled.
 */
export async function createFile(app: InstalledApp, { kind }: { kind?: string } = {}): Promise<string | null> {
  checkKind(app, kind);
  await mustHaveHosts(app);
  const made = await ask(app, { mode: "new", ...(kind ? { kind } : {}) });
  if (!made) return null;
  if (!(await findLiveWorkerLiveFile(app.id, made.ids[0]))) await createLiveFile(app, { kind: "cloud", actor: made.ids[0], from: "new", who: made.who, ...titled(app, made.name) });
  return made.ids[0];
}

/**
 * What alto.files.open() answers: the ids, each now a file on this device
 * too (so it is on Home), and with several, the workspace that names them.
 */
export async function pickFiles(app: InstalledApp, { multiple = false, kind }: { multiple?: boolean; kind?: string } = {}): Promise<{ ids: string[]; workspace?: string } | null> {
  checkKind(app, kind);
  await mustHaveHosts(app);
  const picked = await ask(app, { multiple, kind });
  if (!picked) return null;
  const { ids } = picked;
  if (ids.length === 1) {
    // Named as the dialog showed it or New named it; only a file New made is numbered when it has no name of its own.
    if (!(await findLiveWorkerLiveFile(app.id, ids[0]))) await createLiveFile(app, { kind: "cloud", actor: ids[0], from: picked.made ? "new" : "home", who: picked.who, ...titled(app, picked.name) });
    return { ids };
  }
  return { ids, workspace: (await saveWorkspace(app, ids, picked.who)).id };
}

/** A workspace: a file on this device naming several LiveWorkers of the app; the same set reuses the one there is. */
async function saveWorkspace(app: Pick<InstalledApp, "id" | "bundleId" | "name">, liveWorkers: string[], who: string | null | undefined): Promise<LiveFile> {
  const key = [...liveWorkers].sort().join(" ");
  const had = (await liveFilesOf(app.id)).find((g) => g.actors && [...g.actors].sort().join(" ") === key);
  return had ?? createLiveFile(app, { kind: "cloud", actors: liveWorkers, from: "new", who, title: `${app.name} workspace` });
}
