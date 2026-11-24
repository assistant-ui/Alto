// The shell's file picker (01-spec/01-app-files.md, "Open and New"): an
// app asks with appos.files.open(); the shell shows its one Open sheet with
// this app's files on every host the shell is signed in to, and New on a
// host (the default one picked). `kind` narrows both to one of the app's
// LiveWorker classes. Each file shows the name it gives itself (its title()).
// The app gets only what the user picked or made there. Apps with appos.multiple may pick several: the shell saves
// them as a workspace, a file on this device that names them.
// One request at a time; FilePicker (src/components) answers it.
import type { InstalledApp } from "./apps";
import { CLOUD } from "./live-workers/model";
import { liveWorkerHosts, defaultLiveWorkerHost } from "./live-workers/hosts";
import { backendApp, fileTitle, listLiveWorkers, newLiveWorker } from "./backend";
import { createLiveFile, findLiveWorkerLiveFile, liveFilesOf, type LiveFile } from "./live-files";
import { innerBundle } from "./swbn/integrity";
import { readManifest } from "./swbn/manifest";
import { CloudError } from "./cloud";

export interface PickRequest {
  id: number;
  app: InstalledApp;
  multiple: boolean;
  /** One of the app's LiveWorker classes: the sheet lists and makes only files of it. */
  kind?: string;
  resolve: (ids: string[] | null) => void;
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

/** Shows the picker for `app`; the LiveWorker ids the user picked or made, or null when they cancelled. */
export function requestPick(app: InstalledApp, { multiple = false, kind }: { multiple?: boolean; kind?: string } = {}): Promise<string[] | null> {
  return new Promise((resolve) => {
    queue.push({ id: ++seq, app, multiple: multiple && app.multiple === true, ...(kind ? { kind } : {}), resolve });
    if (!current) next();
  });
}

function next() {
  current = queue.shift();
  changed();
}

/** The picker's answer (FilePicker calls it once). */
export function answerPick(id: number, ids: string[] | null) {
  if (current?.id !== id) return;
  current.resolve(ids && ids.length ? ids : null);
  next();
}

/** The hosts New can make a file on: the cloud and every host the shell is signed in to; the default first. */
export function newHosts(): string[] {
  const all = [CLOUD, ...liveWorkerHosts().map((h) => h.id)];
  const def = defaultLiveWorkerHost();
  return [def, ...all.filter((h) => h !== def)];
}

/** The app's declared LiveWorker classes, in manifest order. */
function classesOf(app: InstalledApp): string[] {
  try {
    return Object.keys(readManifest(innerBundle(new Uint8Array(app.bundle))).actors ?? {});
  } catch {
    return [];
  }
}

/** Throws unless `kind` is one of the app's LiveWorker classes (none given: fine). */
export function checkKind(app: InstalledApp, kind: string | undefined) {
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

/** A new file of the app on `host`: of `kind`, else its first declared LiveWorker class. */
export async function newOnHost(app: InstalledApp, host: string, kind?: string): Promise<string> {
  const cls = kind ?? classesOf(app)[0];
  if (!cls) throw new CloudError("no-class", `${app.name} has no files on hosts.`);
  return (await newLiveWorker(backendApp(app), cls, { host })).id;
}

/**
 * What appos.files.open() answers: the ids, each now a file on this device
 * too (so it is on Home), and with several, the workspace that names them.
 */
export async function pickFiles(app: InstalledApp, { multiple = false, kind }: { multiple?: boolean; kind?: string } = {}): Promise<{ ids: string[]; workspace?: string } | null> {
  checkKind(app, kind);
  const ids = await requestPick(app, { multiple, kind });
  if (!ids) return null;
  if (ids.length === 1) {
    if (!(await findLiveWorkerLiveFile(app.id, ids[0]))) await createLiveFile(app, { kind: "cloud", actor: ids[0], from: "new" });
    return { ids };
  }
  return { ids, workspace: (await saveWorkspace(app, ids)).id };
}

/** A workspace: a file on this device naming several LiveWorkers of the app; the same set reuses the one there is. */
export async function saveWorkspace(app: Pick<InstalledApp, "id" | "bundleId" | "name">, liveWorkers: string[]): Promise<LiveFile> {
  const key = [...liveWorkers].sort().join(" ");
  const had = (await liveFilesOf(app.id)).find((g) => g.actors && [...g.actors].sort().join(" ") === key);
  return had ?? createLiveFile(app, { kind: "cloud", actors: liveWorkers, from: "new", title: `${app.name} workspace` });
}
