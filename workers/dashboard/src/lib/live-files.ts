// Live files: the user's files on this device. A live file is one
// instance of an app: a file on this device, or a LiveWorker on one of the
// user's hosts that this device has opened. It references the app's code
// (the signed bundle in `apps`). Home lists every file (src/lib/files.ts):
// these, and the LiveWorkers every host lists.
//
// Every live file of an app runs on the app's one origin (label(DID)), so local
// live files share its storage. Apps keep them apart with appos.liveFile().id; the
// app's first live file (`primary`) owns what the origin held before live files.
import { listApps, removeApp, type AppSummary, type InstalledApp } from "./apps";
import { LIVE_FILES, META, REMOVED_PREFIX, req, store } from "./db";
import { tabMemo } from "./tab-memo";

export interface LiveFile {
  id: string;
  /** The app record (`apps` store) holding its code. */
  app: string;
  /** The app's DID. */
  did: string;
  /** "local": on this device only. "cloud": a LiveWorker, on any host (its id names it). */
  kind: "local" | "cloud";
  /** Cloud live files: the LiveWorker's id. */
  actor?: string;
  /** A workspace (apps with appos.multiple): the LiveWorkers it names, on any hosts. Home shows it instead of them. */
  actors?: string[];
  /** Local live files made from a file link (/a/<did>/<name>#d=…): the link's name. */
  link?: string;
  /**
   * A live file in the appOS cloud (/f/<id>#k=<key>): its data lives there and
   * syncs with everyone who has the link. No owner; the key is the capability.
   */
  live?: { id: string; key: string };
  /** Shown on Home and in the tab; the app's name when missing. */
  title?: string;
  /** How it got here. */
  from: "home" | "link" | "file" | "new";
  /** The app's first live file: it owns the origin's data from before live files. */
  primary?: boolean;
  createdAt: number;
  openedAt?: number;
  /** SHA-512 of the build it last ran (the inner .wbn, like share links). */
  hash?: string;
}

const HIDDEN = "home-hidden";
const liveFilesMemo = tabMemo("live-files", async () => (await req((await store("readonly", LIVE_FILES)).getAll())) as LiveFile[]);

const invalidateLiveFilesCache = liveFilesMemo.invalidate;

/** After live files or Home change: every shell tab's list reads afresh and onLiveFilesChanged runs. */
const notifyLiveFilesChanged = liveFilesMemo.notify;

/** Calls `fn` whenever live files or Home change, in any shell tab. */
export const onLiveFilesChanged = liveFilesMemo.onChange;

/** All live files on this device, memoized in memory until a live-file record changes in any tab. */
export const listLiveFiles = liveFilesMemo.get;

async function putLiveFile(g: LiveFile) {
  await req((await store("readwrite", LIVE_FILES)).put(g));
  invalidateLiveFilesCache();
}

export async function getLiveFile(id: string): Promise<LiveFile | undefined> {
  return req((await store("readonly", LIVE_FILES)).get(id));
}

/** An app's live files, most recently opened first. */
export async function liveFilesOf(appId: string): Promise<LiveFile[]> {
  return sortRecent((await listLiveFiles()).filter((g) => g.app === appId));
}

function sortRecent(liveFiles: LiveFile[]): LiveFile[] {
  return [...liveFiles].sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt));
}

/** The title to show: the live file's own, else the app's name. */
export function liveFileTitle(g: Pick<LiveFile, "title">, app: Pick<AppSummary, "name"> | undefined): string {
  return g.title || app?.name || "Untitled";
}

type NewLiveFile = {
  kind?: "local" | "cloud";
  actor?: string;
  actors?: string[];
  link?: string;
  live?: { id: string; key: string };
  from: LiveFile["from"];
  title?: string;
};

/** Makes a live file of `app`. The first live file of an app takes the app's id. */
export function createLiveFile(app: Pick<InstalledApp, "id" | "bundleId" | "name">, opts: NewLiveFile): Promise<LiveFile> {
  return findOrCreateLiveFile(app, () => undefined, opts);
}

/**
 * The app's live file `pick` finds among its files (most recently opened first), else a new one as createLiveFile
 * makes it. One transaction for both: two opens of one link at once (two tabs, or React's development double
 * effect) find one file, never one each.
 */
export async function findOrCreateLiveFile(
  app: Pick<InstalledApp, "id" | "bundleId" | "name">,
  pick: (files: LiveFile[]) => LiveFile | undefined,
  opts: NewLiveFile,
): Promise<LiveFile> {
  const files = await store("readwrite", LIVE_FILES);
  const all = (await req(files.getAll())) as LiveFile[];
  const existing = sortRecent(all.filter((g) => g.app === app.id));
  const found = pick(existing);
  if (found) return found;
  const first = existing.length === 0 && !all.some((g) => g.id === app.id);
  const kind = opts.kind ?? "local";
  const liveFile: LiveFile = {
    id: first ? app.id : crypto.randomUUID(),
    app: app.id,
    did: app.bundleId,
    kind,
    ...(kind === "cloud" ? (opts.actors ? { actors: [...opts.actors] } : { actor: opts.actor }) : opts.link ? { link: opts.link } : {}),
    ...(kind === "local" && opts.live ? { live: { id: opts.live.id, key: opts.live.key } } : {}),
    ...(opts.title ? { title: opts.title } : !first && opts.from === "new" ? { title: nextName(app.name, existing) } : {}),
    from: opts.from,
    ...(first ? { primary: true } : {}),
    createdAt: Date.now(),
  };
  await req(files.put(liveFile));
  invalidateLiveFilesCache();
  // Opened again (a share link, the picker): back on Home.
  if (liveFile.actor) await unhide(liveFile.actor);
  notifyLiveFilesChanged();
  return liveFile;
}

/** New's name for an app's next file: "<app> <n>", the first n from its count up that none of its files has. */
function nextName(name: string, files: LiveFile[]): string {
  const taken = new Set(files.map((g) => (g.title || name).toLowerCase()));
  let n = files.length + 1;
  while (taken.has(`${name} ${n}`.toLowerCase())) n++;
  return `${name} ${n}`;
}

/** The app's live file for a LiveWorker, if this device has one. */
export async function findLiveWorkerLiveFile(appId: string, liveWorker: string): Promise<LiveFile | undefined> {
  return (await listLiveFiles()).find((g) => g.app === appId && g.kind === "cloud" && g.actor === liveWorker);
}

export async function updateLiveFile(id: string, patch: Partial<Pick<LiveFile, "title" | "openedAt" | "hash" | "live">>) {
  const g = await getLiveFile(id);
  if (!g) return;
  await putLiveFile({ ...g, ...patch });
  // Home sorts by when a file was opened.
  notifyLiveFilesChanged();
}

/**
 * A file on this device moved to a host (files.ts moveToHost): from now on it is LiveWorker `actor`, under the same
 * id, so its app finds what its frame kept for it and moves that in. Answers the file as it is now.
 */
export async function moveLiveFileTo(id: string, actor: string): Promise<LiveFile | undefined> {
  const g = await getLiveFile(id);
  if (!g || g.kind !== "local" || g.live || g.actors) return g;
  const { link: _link, ...rest } = g;
  const moved: LiveFile = { ...rest, kind: "cloud", actor };
  await putLiveFile(moved);
  notifyLiveFilesChanged();
  return moved;
}

/** A new file on this device. New (on Home, or appos.newLiveFile()) makes a LiveWorker instead when the app has them (src/lib/files.ts). */
export function newLiveFile(app: Pick<InstalledApp, "id" | "bundleId" | "name">) {
  return createLiveFile(app, { from: "new" });
}

// --- Removing

/** Erases an app origin's own data (localStorage, IndexedDB, caches, OPFS). Rejects with what it couldn't erase. */
export type Eraser = (app: AppSummary) => Promise<void>;

/**
 * Deletes a live file and its data. Local data: when it was the app's last local
 * live file, the app origin's storage is erased first, and an erase that fails
 * keeps the file and throws, so no one is told data went that didn't; otherwise
 * the app is told at its next launch (appos.onLiveFileRemoved), since live files
 * share the origin. A cloud live file leaves this device; the LiveWorker stays on
 * its host. `created`: the createdAt of the file the person was asked about; a new file that took its id since (an
 * app's first file takes the app's id) is not it, and stays.
 */
export async function deleteLiveFile(id: string, erase: Eraser, created?: number): Promise<void> {
  const g = await getLiveFile(id);
  if (!g) return;
  if (created !== undefined && g.createdAt !== created) throw new Error("That file is gone, and a new one has its place. Nothing was deleted.");
  const rest = (await listLiveFiles()).filter((o) => o.app === g.app && o.id !== g.id);
  const app = (await listApps()).find((a) => a.id === g.app);
  const last = g.kind === "local" && app && !rest.some((o) => o.kind === "local");
  if (last) await erase(app).catch((e: unknown) => {
    throw new Error(`Couldn't delete ${app.name}'s data on this device: ${e instanceof Error ? e.message : String(e)}`);
  });
  await req((await store("readwrite", LIVE_FILES)).delete(id));
  invalidateLiveFilesCache();
  if (g.kind === "local" && app && !last) await noteRemoved(g.app, g.id);
  notifyLiveFilesChanged();
}

/**
 * Separates a workspace: each LiveWorker it names becomes a file of its own on this
 * device (the one there is, or a new one), and the workspace goes. Nothing
 * changes on the LiveWorkers' hosts. Answers the LiveWorkers.
 */
export async function separateWorkspace(id: string, erase: Eraser): Promise<string[]> {
  const ws = await getLiveFile(id);
  if (!ws?.actors) throw new Error("That file isn't a workspace.");
  const app = (await listApps()).find((a) => a.id === ws.app);
  for (const liveWorker of ws.actors) {
    if (!(await findLiveWorkerLiveFile(ws.app, liveWorker))) await createLiveFile({ id: ws.app, bundleId: ws.did, name: app?.name ?? "" }, { kind: "cloud", actor: liveWorker, from: "file" });
  }
  await deleteLiveFile(ws.id, erase);
  return ws.actors;
}

/**
 * The one confirm before removeAppWithFiles (Home's Remove, an app that can no longer open): its data on this device
 * always goes, with any files here; files on hosts stay.
 */
export async function removeAppConfirm(app: { id: string; name: string }): Promise<{ title: string; text: string; action: string; local: string[] }> {
  const files = await liveFilesOf(app.id);
  const local = localIds(files);
  const here = local.length;
  const text = [
    here === 0 ? "Its data on this device is deleted." : here === 1 ? "Its file on this device and its data are deleted." : `Its ${here} files on this device and its data are deleted.`,
    files.length > here ? "Its files on your hosts stay there." : "",
  ];
  return { title: `Remove ${app.name}?`, text: text.filter(Boolean).join(" "), action: "Remove", local };
}

const localIds = (files: LiveFile[]) => files.filter((f) => f.kind === "local").map((f) => f.id).sort();

/**
 * Removes an app (Apps → Remove): its files on this device, their data and its code. LiveWorkers stay on their hosts.
 * `confirmed`: the files on this device the confirm counted (removeAppConfirm's `local`); when they changed since (a
 * file made in another window), nothing is removed, so the person is asked again.
 */
export async function removeAppWithFiles(appId: string, erase: Eraser, confirmed?: string[]): Promise<void> {
  const app = (await listApps()).find((a) => a.id === appId);
  if (confirmed && localIds(await liveFilesOf(appId)).join("\n") !== [...confirmed].sort().join("\n")) {
    throw Object.assign(new Error(`${app?.name ?? "The app"}'s files on this device changed since you were asked. Nothing was removed; remove it again to see what goes.`), { code: "files-changed" });
  }
  // Its data first, once: if that fails, nothing is gone. Then its files' rows, and the note of removed files that
  // only the app itself would have read.
  if (app) {
    await erase(app).catch((e: unknown) => {
      // The erase's code goes with it (sandbox.ts eraseOrigin): a timeout or the sandbox's refusal.
      const code = (e as { code?: unknown } | null)?.code;
      throw Object.assign(new Error(`Couldn't delete ${app.name}'s data on this device, so it wasn't removed: ${e instanceof Error ? e.message : String(e)}`, { cause: e }), { code: typeof code === "string" ? code : "erase" });
    });
  }
  const ids = (await liveFilesOf(appId)).map((g) => g.id);
  const files = await store("readwrite", LIVE_FILES);
  await Promise.all(ids.map((id) => req(files.delete(id))));
  invalidateLiveFilesCache();
  await req((await store("readwrite", META)).delete(REMOVED_PREFIX + appId));
  if (app) await removeApp(appId);
  notifyLiveFilesChanged();
}

/** LiveWorkers removed from Home on this device (Remove from Home: shared files the user doesn't own). */
export async function hiddenLiveWorkers(): Promise<Set<string>> {
  return new Set(((await req((await store("readonly", META)).get(HIDDEN))) as string[] | undefined) ?? []);
}

/** Remove from Home: the LiveWorker stays on its host for its owner and members; this device stops showing it. */
export async function hideLiveWorker(liveWorker: string, erase: Eraser): Promise<void> {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HIDDEN))) as string[] | undefined) ?? [];
  await req(s.put([...new Set([...list, liveWorker])].slice(-1000), HIDDEN));
  await deleteLiveWorkerLiveFiles(liveWorker, erase);
}

async function unhide(liveWorker: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HIDDEN))) as string[] | undefined) ?? [];
  if (list.includes(liveWorker)) await req(s.put(list.filter((a) => a !== liveWorker), HIDDEN));
}

/** Deletes this device's live files of a LiveWorker (it was deleted on its host, or removed from Home). */
export async function deleteLiveWorkerLiveFiles(liveWorker: string, erase: Eraser): Promise<void> {
  for (const g of await listLiveFiles()) if (g.actor === liveWorker) await deleteLiveFile(g.id, erase);
  notifyLiveFilesChanged();
}

/** At most this many removed files wait for an app (the oldest go first): a launch hands them all over. */
const REMOVED_MAX = 5000;

async function noteRemoved(appId: string, liveFileId: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  await req(s.put([...new Set([...list, liveFileId])].slice(-REMOVED_MAX), REMOVED_PREFIX + appId));
}

/** Live files of this app deleted since it last ran, without clearing them (used by `<head>` `appos:hello` preflight). */
export async function peekRemoved(appId: string): Promise<string[]> {
  const s = await store("readonly", META);
  return ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
}

/** Forgets removed files the app says it deleted the data of (appos:removed-done, from an SDK that says so). */
export async function ackRemoved(appId: string, ids: readonly string[]): Promise<void> {
  const done = new Set(ids);
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  const left = list.filter((id) => !done.has(id));
  if (left.length === list.length) return;
  if (left.length) await req(s.put(left, REMOVED_PREFIX + appId));
  else await req(s.delete(REMOVED_PREFIX + appId));
}

/** Live files of this app deleted since it last ran; cleared once the app has them (an older SDK, which says nothing back). */
export async function takeRemoved(appId: string): Promise<string[]> {
  if (!(await peekRemoved(appId)).length) return [];
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  if (list.length) await req(s.delete(REMOVED_PREFIX + appId));
  return list;
}
