// Live files: the user's files on this device. A live file is one
// instance of an app: a file on this device, or a LiveWorker on one of the
// user's hosts that this device has opened. It references the app's code
// (the signed bundle in `apps`). The Files app lists every file (src/lib/files.ts):
// these, and the LiveWorkers every host lists.
//
// Every live file of an app runs on the app's one origin (label(DID)), so local
// live files share its storage. Apps keep them apart with alto.liveFile().id; the
// app's first live file (`primary`) owns what the origin held before live files.
import { keysOf, listApps, removeApp, replaced, sameInstall, type AppSummary, type InstalledApp } from "./apps";
import { ROLE_WORD, assistantNow } from "./assistant";
import { accountNow } from "./cloud";
import { LIVE_FILES, META, REMOVED_PREFIX, committed, done, req, store } from "./db";
import { parseLiveWorkerId } from "./live-workers/model";
import { movePin, setPinned } from "./pinned";
import { CHAT_ENTRY, mayListFiles } from "./public-apps";
import { fileName } from "./shown-name";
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
  /** A workspace (apps with alto.multiple): the LiveWorkers it names, on any hosts. Home shows it instead of them. */
  actors?: string[];
  /**
   * A live file in the Alto cloud (/f/<id>#k=<key>): its data lives there and
   * syncs with everyone who has the link. No owner; the key is the capability.
   */
  live?: { id: string; key: string };
  /** Shown in Files and in the tab; the app's name when missing. */
  title?: string;
  /** Its title is its owner's name for it, someone else's: only the cloud's listing changes it (pages/AppView.tsx). */
  theirs?: boolean;
  /** How it got here. */
  from: "home" | "link" | "file" | "new";
  /** The app's first live file: it owns the origin's data from before live files. */
  primary?: boolean;
  /** The app's home file (alto.home) on its host, as that host last listed it: known here while the host doesn't answer. */
  home?: true;
  /** The hosts that didn't answer when the app went on with this file, and may have one too (files.ts sayOther). */
  without?: string[];
  createdAt: number;
  openedAt?: number;
  /** A draft whose tab was closed here then (ms), which New may hand out again once (drafts.ts takeBlank). */
  spare?: number;
  /** SHA-512 of the build it last ran (the inner .wbn, like share links). */
  hash?: string;
}

/** The list Home's icons off it are in too (apps.ts HIDDEN_KEY): neither drops the other's. */
const HIDDEN = "home-hidden";
const liveFilesMemo = tabMemo("live-files", async () => (await req((await store("readonly", LIVE_FILES)).getAll())) as LiveFile[]);

const invalidateLiveFilesCache = liveFilesMemo.invalidate;

/** After live files or Home change: every shell tab's list reads afresh and onLiveFilesChanged runs. */
export const notifyLiveFilesChanged = liveFilesMemo.notify;

/** Calls `fn` whenever live files or Home change, in any shell tab. */
export const onLiveFilesChanged = liveFilesMemo.onChange;

/** All live files on this device, memoized in memory until a live-file record changes in any tab. */
export const listLiveFiles = liveFilesMemo.get;

async function putLiveFile(g: LiveFile) {
  await committed((await store("readwrite", LIVE_FILES)).put(g));
  invalidateLiveFilesCache();
}

export async function getLiveFile(id: string): Promise<LiveFile | undefined> {
  return req((await store("readonly", LIVE_FILES)).get(id));
}

/** An app moved to another DID (src/lib/did-moves.ts): its live files name the new one. */
export async function moveLiveFiles(appId: string, did: string): Promise<void> {
  const files = await store("readwrite", LIVE_FILES);
  for (const g of (await req(files.getAll())) as LiveFile[]) if (g.app === appId && g.did !== did) files.put({ ...g, did });
  await done(files.transaction);
  notifyLiveFilesChanged();
}

/** An app's live files, most recently opened first. */
export async function liveFilesOf(appId: string): Promise<LiveFile[]> {
  return sortRecent((await listLiveFiles()).filter((g) => g.app === appId));
}

function sortRecent(liveFiles: LiveFile[]): LiveFile[] {
  return [...liveFiles].sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt));
}

/** The title to show: the live file's own (fileName), else the app's name. */
export function liveFileTitle(g: Pick<LiveFile, "title">, app: Pick<AppSummary, "name"> | undefined): string {
  return fileName(g.title) ?? (app?.name || "Untitled");
}

/** On this device alone: no host's, no workspace, and not shared by link. */
const onDevice = (g: LiveFile) => !g.actor && !g.actors && !g.live;

/**
 * Whether live file `g` of `app` is the app itself, and no file of the person's: its home file, or what an app with no
 * file type (alto.extension) runs in here. Such an app may still keep files (Riff's recordings), so with more than one
 * on this device, each is a file. `all`: this device's live files. The sidebar's Recents and the tabs tell them so.
 */
export const isAppItself = (app: Pick<AppSummary, "extension">, g: LiveFile, all: LiveFile[]): boolean =>
  !!g.home || (!app.extension && onDevice(g) && !all.some((o) => o.app === g.app && o.id !== g.id && onDevice(o)));

type NewLiveFile = {
  kind?: "local" | "cloud";
  actor?: string;
  actors?: string[];
  live?: { id: string; key: string };
  from: LiveFile["from"];
  title?: string;
  /** The id it takes, for a file Home knows before it is made (apps.ts WELCOME_FILE): never the app's first, which takes the app's id. */
  id?: string;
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
  const first = !opts.id && existing.length === 0 && !all.some((g) => g.id === app.id);
  const kind = opts.kind ?? "local";
  const liveFile: LiveFile = {
    id: opts.id ?? (first ? app.id : crypto.randomUUID()),
    app: app.id,
    did: app.bundleId,
    kind,
    ...(kind === "cloud" ? (opts.actors ? { actors: [...opts.actors] } : { actor: opts.actor }) : {}),
    ...(kind === "local" && opts.live ? { live: { id: opts.live.id, key: opts.live.key } } : {}),
    ...(opts.title ? { title: opts.title } : !first && opts.from === "new" ? { title: nextName(app.name, existing) } : {}),
    from: opts.from,
    ...(first ? { primary: true } : {}),
    createdAt: Date.now(),
  };
  await committed(files.put(liveFile));
  invalidateLiveFilesCache();
  // Opened again (a share link, the picker): back in Files.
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

export async function updateLiveFile(id: string, patch: Partial<Pick<LiveFile, "title" | "theirs" | "openedAt" | "hash" | "live" | "spare" | "without">>) {
  // One transaction: a change made between a read and a write of its own (takeSpare) would be undone.
  const files = await store("readwrite", LIVE_FILES);
  const g = (await req(files.get(id))) as LiveFile | undefined;
  if (!g) return;
  await committed(files.put({ ...g, ...patch }));
  invalidateLiveFilesCache();
  // Home sorts by when a file was opened.
  notifyLiveFilesChanged();
}

/** Keeps which of an app's files here is its home file on `host`, as the host just said (`home`: its LiveWorker; none there when undefined). */
export async function rememberHome(did: string, host: string, home: string | undefined): Promise<void> {
  const changed = (g: LiveFile) => g.did === did && !!g.actor && parseLiveWorkerId(g.actor)?.host === host && !!g.home !== (g.actor === home);
  if (!(await listLiveFiles()).some(changed)) return;
  const files = await store("readwrite", LIVE_FILES);
  for (const g of ((await req(files.getAll())) as LiveFile[]).filter(changed)) {
    const { home: _was, ...rest } = g;
    files.put(g.actor === home ? { ...rest, home: true } : rest);
  }
  await done(files.transaction);
  invalidateLiveFilesCache();
}

/** Takes the draft `id` closed at `spare`: true for one asker alone, in any window (one transaction finds it and takes it). */
export async function takeSpare(id: string, spare: number): Promise<boolean> {
  const files = await store("readwrite", LIVE_FILES);
  const g = (await req(files.get(id))) as LiveFile | undefined;
  if (g?.spare !== spare) return false;
  const { spare: _, ...taken } = g;
  await committed(files.put(taken));
  notifyLiveFilesChanged();
  return true;
}

/** The meta key of the apps (DIDs) with files on each host besides the cloud, as it last listed them to this device. */
const HOST_APPS = "host-apps";
export const appsOnHosts = async () => ((await req((await store("readonly", META)).get(HOST_APPS))) as Record<string, string[]> | undefined) ?? {};

/** Keeps what `host` just listed: every app with files there, or (`did`) whether that one has any, on a host that listed them all before. */
export async function noteHostApps(host: string, listed: Iterable<string> | { did: string; any: boolean }): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(HOST_APPS))) as Record<string, string[]> | undefined) ?? {};
  const had = all[host];
  let now: string[] | undefined;
  if (!("did" in listed)) now = [...new Set(listed)].sort();
  else if (had && had.includes(listed.did) !== listed.any) now = listed.any ? [...had, listed.did].sort() : had.filter((d) => d !== listed.did);
  if (now && now.join() !== had?.join()) await committed(s.put({ ...all, [host]: now }, HOST_APPS));
}

/**
 * A file on this device moved to a host (files.ts moveToHost): from now on it is LiveWorker `actor`, under the same
 * id, so its app finds what its frame kept for it and moves that in. Answers the file as it is now.
 */
export async function moveLiveFileTo(id: string, actor: string): Promise<LiveFile | undefined> {
  const g = await getLiveFile(id);
  if (!g || g.kind !== "local" || g.live || g.actors) return g;
  const moved: LiveFile = { ...g, kind: "cloud", actor };
  await putLiveFile(moved);
  // Home and Favorites find it by its id here too (files-app.ts); the sidebar's Pinned by its key alone.
  movePin(id, actor);
  notifyLiveFilesChanged();
  return moved;
}

/** A new file on this device. New (on Home, or alto.newLiveFile()) makes a LiveWorker instead when the app has them (src/lib/files.ts). */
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
 * the app is told at its next launch (alto.onLiveFileRemoved), since live files
 * share the origin. A cloud live file leaves this device; the LiveWorker stays on
 * its host. `created`: the createdAt of the file the person was asked about; a new file that took its id since (an
 * app's first file takes the app's id) is not it, and stays. A file that goes is pinned no more, here and below.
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
  await committed((await store("readwrite", LIVE_FILES)).delete(id));
  invalidateLiveFilesCache();
  setPinned(g.id, false);
  if (g.kind === "local" && app && !last) await noteRemoved(g.app, g.id);
  notifyLiveFilesChanged();
}

/**
 * The one confirm before removeAppWithFiles: its data on this device always goes, with any files here; files on hosts
 * stay, and so does the cloud copy of a file shared by link.
 */
export async function removeAppConfirm(app: { id: string; name: string; bundleId?: string }): Promise<{ title: string; text: string; action: string; local: string[] }> {
  const { local, ...ask } = await removeAppsConfirm([app]);
  return { ...ask, local: local[0]! };
}

/**
 * Remove's question for one app or several (Home's picked apps), in the same words: what goes on this device, counted
 * now, and `local`, each app's files there, which the removal checks against (removeAppWithFiles).
 */
export async function removeAppsConfirm(apps: { id: string; name: string; bundleId?: string }[]): Promise<{ title: string; text: string; action: string; local: string[][] }> {
  const each = await Promise.all(apps.map((a) => liveFilesOf(a.id)));
  const local = each.map(localIds);
  const here = local.reduce((n, l) => n + l.length, 0);
  const [Its, its] = apps.length === 1 ? ["Its", "its"] : ["Their", "their"];
  const text = [
    here === 0 ? `${Its} data on this device is deleted.` : here === 1 ? `${Its} file on this device and ${its} data are deleted.` : `${Its} ${here} files on this device and ${its} data are deleted.`,
    each.some((files, i) => files.length > local[i]!.length) ? `${Its} files on your hosts stay there.` : "",
    // A file shared by link (`live`) is a row here, but its data stays in the Alto cloud for whoever has the link.
    each.some((files) => files.some((f) => f.kind === "local" && f.live)) ? "Files shared by link stay open to anyone with the link." : "",
    // Files and Browse show every file there is, so it is said that none goes with them.
    ...apps.filter((a) => mayListFiles(a.bundleId)).map((a) => `The files ${a.name} lists stay where they are.`),
  ];
  // The assistant (assistant.ts): its place goes back to Alto's chat.
  const now = assistantNow();
  const assistant = apps.find((a) => a.id === now?.app?.id);
  const role = !assistant ? "" : now!.chat ? " Ask Alto adds it again." : ` ${assistant.name} is your ${ROLE_WORD}. After this, ${CHAT_ENTRY ? CHAT_ENTRY.name : "Alto's own chat"} is.`;
  const title = apps.length === 1 ? `Remove ${apps[0]!.name}?` : `Remove ${apps.length} apps?`;
  const everywhere = accountNow().status === "signed-in" ? ` ${apps.length === 1 ? "It leaves" : "They leave"} Home on all your devices.` : "";
  // Alone, one has nothing here but its view of them.
  const lister = apps.length === 1 && mayListFiles(apps[0]!.bundleId);
  return { title, text: (lister ? "Its settings on this device are deleted. Your files stay where they are." : text.filter(Boolean).join(" ")) + everywhere + role, action: "Remove", local };
}

const localIds = (files: LiveFile[]) => files.filter((f) => f.kind === "local").map((f) => f.id).sort();

/**
 * Removes an app (Apps → Remove): its files on this device, their data and its code. LiveWorkers stay on their hosts.
 * `asked`: the install it was asked for; the app installed again since, at any moment of this, stays (apps.ts replaced).
 * `confirmed`: the files on this device the confirm counted (removeAppConfirm's `local`); when there are others now
 * (a file made in another window), nothing is removed, so the person is asked again. Fewer is no reason to stop: a
 * removal that was cut short and goes on finds the ones it deleted gone. `begunBefore`: an earlier try, cut short, may have
 * erased some of the data already.
 */
export async function removeAppWithFiles(appId: string, erase: Eraser, asked: { install: string | undefined }, confirmed?: string[], begunBefore = false): Promise<void> {
  const app = (await listApps()).find((a) => a.id === appId);
  if (app && !sameInstall(app, asked)) throw replaced(app.name);
  if (confirmed && localIds(await liveFilesOf(appId)).some((id) => !confirmed.includes(id))) {
    throw Object.assign(new Error(`${app?.name ?? "The app"}'s files on this device changed since you were asked. ${begunBefore ? "Some of its data may already be gone" : "Nothing was removed"}; remove it again to see what goes.`), { code: "files-changed", unfinished: begunBefore });
  }
  // Everything a removal reads comes before the first thing that can't be undone: one that can't finish doesn't start.
  let begun = begunBefore;
  try {
    const keys = app ? await keysOf(app) : [];
    // Its data, where its frames ran. Then its files' rows, its record and its keys, together.
    if (app) await erase(app);
    begun = true;
    await removeApp(appId, asked, keys);
  } catch (e) {
    const { code, begun: erasing } = (e as { code?: unknown; begun?: unknown } | null) ?? {};
    begun ||= erasing === true;
    if (code === "replaced" && !begun) throw e;
    const name = app?.name ?? "the app";
    const why = e instanceof Error ? e.message : String(e);
    // The error's code goes with it: a timeout or the sandbox's refusal (sandbox.ts eraseOrigin).
    throw Object.assign(new Error(begun ? `Couldn't finish removing ${name}. Some of its data on this device may already be gone. Remove it again to finish. ${why}` : `Couldn't delete ${name}'s data on this device, so it wasn't removed: ${why}`, { cause: e }), {
      code: typeof code === "string" ? code : "erase",
      unfinished: begun,
    });
  }
  invalidateLiveFilesCache();
  notifyLiveFilesChanged();
}

/** LiveWorkers removed from Files on this device (Remove from Files: shared files the user doesn't own). */
export async function hiddenLiveWorkers(): Promise<Set<string>> {
  return new Set(((await req((await store("readonly", META)).get(HIDDEN))) as string[] | undefined) ?? []);
}

/** Remove from Files: the LiveWorker stays on its host for its owner and members; this device stops showing it. */
export async function hideLiveWorker(liveWorker: string, erase: Eraser): Promise<void> {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HIDDEN))) as string[] | undefined) ?? [];
  await committed(s.put([...new Set([...list, liveWorker])], HIDDEN));
  await deleteLiveWorkerLiveFiles(liveWorker, erase);
}

async function unhide(liveWorker: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HIDDEN))) as string[] | undefined) ?? [];
  if (list.includes(liveWorker)) await committed(s.put(list.filter((a) => a !== liveWorker), HIDDEN));
}

/** The LiveWorkers that went from this page's lists, each by the one way there is (below): a list from before doesn't bring one back. */
const went = new Set<string>();
export const wentFromHere = (liveWorker: string | undefined): boolean => liveWorker !== undefined && went.has(liveWorker);

/** Deletes this device's live files of a LiveWorker (it was deleted on its host, left, or removed from Files). */
export async function deleteLiveWorkerLiveFiles(liveWorker: string, erase: Eraser): Promise<void> {
  went.add(liveWorker);
  for (const g of await listLiveFiles()) if (g.actor === liveWorker) await deleteLiveFile(g.id, erase);
  setPinned(liveWorker, false);
  notifyLiveFilesChanged();
}

/** At most this many removed files wait for an app (the oldest go first): a launch hands them all over. */
const REMOVED_MAX = 5000;

async function noteRemoved(appId: string, liveFileId: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  await committed(s.put([...new Set([...list, liveFileId])].slice(-REMOVED_MAX), REMOVED_PREFIX + appId));
}

/** Live files of this app deleted since it last ran, without clearing them (used by `<head>` `alto:hello` preflight). */
export async function peekRemoved(appId: string): Promise<string[]> {
  const s = await store("readonly", META);
  return ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
}

/** Forgets removed files the app says it deleted the data of (alto:removed-done, from an SDK that says so). */
export async function ackRemoved(appId: string, ids: readonly string[]): Promise<void> {
  const done = new Set(ids);
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  const left = list.filter((id) => !done.has(id));
  if (left.length === list.length) return;
  if (left.length) await committed(s.put(left, REMOVED_PREFIX + appId));
  else await committed(s.delete(REMOVED_PREFIX + appId));
}

/** Live files of this app deleted since it last ran; cleared once the app has them (an older SDK, which says nothing back). */
export async function takeRemoved(appId: string): Promise<string[]> {
  if (!(await peekRemoved(appId)).length) return [];
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  if (list.length) await committed(s.delete(REMOVED_PREFIX + appId));
  return list;
}
