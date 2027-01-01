// Live files: the user's files on this device. A live file is one
// instance of an app: a file on this device, or a LiveWorker on one of the
// user's hosts that this device has opened. It references the app's code
// (the signed bundle in `apps`). The Files app lists every file (src/files/listing/tree.ts):
// these, and the LiveWorkers every host lists.
//
// Every live file of an app runs on the app's one origin (label(DID)), so local
// live files share its storage. Apps keep them apart with alto.liveFile().id; the
// app's first live file (`primary`) owns what the origin held before live files.
import { loadAccount } from "../../account/session";
import { LIVE_FILES, META, HOME_HIDDEN, committed, done, req, store } from "../../platform/storage/db";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { onPersonHere, onlyPersonHere, personHere, personKnown } from "../../account/person-here";
import { signingIn } from "../../account/sign-in/sign-in";
import { tabMemo } from "../../shell/tabs/tab-memo";
import { getTabPath } from "../../shell/tabs/tabs";
import { listingCurrent } from "../../runtime/live-workers/cache";
import { DRIVE_CHANGED } from "../listing/cloud-cache";
import { cloudTree, WHOLE } from "../listing/cloud-tree";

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
  /**
   * A file of the Alto cloud: the account it is here from, "" when it was opened with nobody signed in. Only while they
   * are signed in is it shown (whose). None: kept from before Dec 27, 2026; every one written since has it (owned).
   */
  of?: string;
  /** With `of` "": written before it was known who is signed in, so it isn't known whose it is either, until one who was here alone or the cloud's list says so. */
  unread?: true;
  /** A draft made without an account (guest.ts): this browser's alone, until somebody signs in here or it is deleted. */
  guest?: true;
  /**
   * It was one, or began in its page (`unmade`), and is `of`'s now: its pages may keep here what the file doesn't have yet. When
   * that goes: account/sign-in/left-in-apps.ts forgetUnsent. As `of` signs out they are told of it first.
   */
  drafted?: true;
  /**
   * Of a file on this device: it began in its page, and is made at the first change to it (files/move-to-host.ts makeBegun).
   * "untouched": with nobody signed in, and there was no change yet, so the home file of who signs in may take its place
   * (files/opening/open-app.ts homeInstead). With `of`: somebody signed in began it while the cloud couldn't be asked
   * (files/create.ts begunInstead). It is theirs alone, with what its page keeps of it here: shown and made only while they are signed in.
   */
  unmade?: true | "untouched";
  /** No record's: what a copy of the app to try runs on, made for that frame alone (InstalledApp.tried). */
  tried?: true;
  /** Of one New began while the cloud couldn't be asked: what its create was sent under, if it went out at all, so that the one at its first change finds a file that made (makeBegun); and the folder picked for it. Gone once it is made. */
  once?: string;
  folder?: string;
  /** Shown in Files and in the tab; the app's name when missing. */
  title?: string;
  /** Of a file on this device: a person gave it its title (in New, or a rename), so its app doesn't change it (alto.setTitle). The cloud keeps the same of its files itself. */
  named?: true;
  /** Its title is its owner's name for it, someone else's: only the cloud's listing changes it (AppPane). */
  theirs?: boolean;
  /** Someone else's (`theirs`) that the cloud no longer lists to the person: its owner put it in Trash, or they are off it. In no list of files until it is listed again (noteListed). */
  unlisted?: true;
  /** How it got here. */
  from: "home" | "link" | "file" | "new";
  /** The app's first live file: it owns the origin's data from before live files. */
  primary?: boolean;
  /** The app's home file (alto.home) on its host, as that host last listed it: known here while the host doesn't answer. */
  home?: true;
  /** The hosts that didn't answer when the app went on with this file, and may have one too (files/opening/hosts.ts sayOther). */
  without?: string[];
  createdAt: number;
  openedAt?: number;
  /** A draft whose tab was closed here then (ms), which New may hand out again once (drafts.ts takeBlank). */
  spare?: number;
  /** The hash of the build it last ran (swbn/integrity.ts bytesHash), as share links name it. */
  hash?: string;
}

const liveFilesMemo = tabMemo("live-files", async () => {
  const all = (await req((await store("readonly", LIVE_FILES)).getAll())) as LiveFile[];
  // Once in a page, and before the list is shown: what it changes is read again (tabMemo).
  const some = () => all.some((g) => g.kind === "local" && !g.actor && (g.title || getTabPath(g.id)));
  await (unnamed ??= some() ? import("./drop-blank").then((m) => m.unnameBlanks(all)).catch(() => {}) : Promise.resolve());
  return all;
});
let unnamed: Promise<void> | undefined;

export const invalidateLiveFilesCache = liveFilesMemo.invalidate;

/** After live files or Home change: every shell tab's list reads afresh and onLiveFilesChanged runs. */
export const notifyLiveFilesChanged = liveFilesMemo.notify;

/** Calls `fn` whenever live files or Home change, in any shell tab. */
export const onLiveFilesChanged = liveFilesMemo.onChange;
// A change to the person's cloud files, by whoever asked for it: no caller of driveChange tells the lists itself.
if (typeof window !== "undefined") window.addEventListener(DRIVE_CHANGED, (e) => (e as CustomEvent).detail && notifyLiveFilesChanged());

/** Every live file on this device, whoever's: for what is done to the device. What is shown is listLiveFiles. */
export const allLiveFiles = liveFilesMemo.get;

export const inCloud = (g: Pick<LiveFile, "actor" | "actors">) => [g.actor, ...(g.actors ?? [])].some((id) => id && parseLiveWorkerId(id)?.host === CLOUD);
/** Those this page wrote so (`unread`), by id: who opened them sees them, and they are theirs once it is known who that is (ownEarly). */
const early = new Set<string>();
/** It isn't known whose it is. */
export const unowned = (g: LiveFile) => g.of === undefined || !!g.unread;
/**
 * The drafts made without an account that this page has seen while nobody was signed in, by id. Another tab that signs in
 * makes them the account's before this one hears of the sign-in: they stay here until it does.
 */
const drafts = new Set<string>();
/** The people whose every file the cloud has listed since the page loaded: what it didn't list to them, and had no owner, isn't theirs. */
const listed = new Set<string>();

/**
 * Whether a file here is for who is signed in, by whose it is (`of`):
 *
 *                      its account   another account   nobody              not known yet
 *   an account         ours          others            others              as whoever was here last; none: ours
 *   "", no account's   ours          ours              ours                ours
 *   not known: none    ours when no other account was ever here, else:
 *   (from before) or   unsure until the cloud has listed all of theirs, then ours or others
 *   `unread`                                           others              ours or unsure
 *
 * A draft made without an account (`guest`) is everybody's while nobody is signed in, and nobody's who is: theirs once they took it.
 *
 * As it is known now: read the files after it, never before, or one the list has just given its owner is taken for another's.
 * One somebody signed in began that isn't made yet (`unmade` with `of`) is theirs alone: "others" for anybody else and for nobody.
 *
 * Only "ours" is listed. Only "others", once it is known who is signed in, is put away or refused (shownHere, AppHost);
 * such an unmade file also before that is known.
 */
export async function whose(): Promise<(g: LiveFile) => "ours" | "others" | "unsure"> {
  const user = personHere();
  const all = personKnown() && (user === null || (!!user && listed.has(user)));
  const only = user === undefined || (await onlyPersonHere(user));
  if (user) drafts.clear();
  return (g) => {
    // Begun by somebody signed in, and not made yet: nobody else's, nor a visitor's.
    if (g.unmade && g.of) return g.of === user ? "ours" : "others";
    if (g.guest && user === null) drafts.add(g.id);
    if (user === null && drafts.has(g.id)) return "ours";
    // Somebody is signed in, and hasn't taken it.
    if (g.guest && user) return "others";
    if (user === undefined || !inCloud(g) || early.has(g.id)) return "ours";
    if (!unowned(g)) return g.of === "" || g.of === user ? "ours" : "others";
    if (only) return "ours";
    return all ? "others" : "unsure";
  };
}

/** The live files here for who is signed in, from memory until a record or the person changes. */
export async function listLiveFiles(): Promise<LiveFile[]> {
  const is = await whose();
  const all = await allLiveFiles();
  return all.filter((g) => is(g) === "ours");
}

/** The ids of the files here that are another account's, now that it is known who is signed in. Of one with no owner the cloud is asked. */
export async function filesOfOthers(): Promise<Set<string>> {
  if (!personKnown()) return new Set();
  const is = await whose();
  const all = await allLiveFiles();
  if (all.some((g) => is(g) === "unsure")) void askWhose().catch(() => {});
  return new Set(all.flatMap((g) => (is(g) === "others" ? [g.id] : [])));
}

/** Has the cloud say which files are the signed-in person's. Rejects when it can't: then it stays unsure. */
async function askWhose(): Promise<void> {
  const user = personHere();
  if (!user || listed.has(user)) return;
  const current = listingCurrent(user);
  const { files, trash } = await cloudTree(user, WHOLE);
  if (!current()) return;
  await claimFiles(user, new Set([...files, ...trash].map((f) => f.id)), current);
  if (!current()) return;
  listed.add(user);
  liveFilesMemo.tell();
}

/** It is known who is signed in: what this page wrote before is theirs, and what an earlier one did, where nobody else was ever here. */
async function ownEarly(): Promise<void> {
  const alone = (await allLiveFiles()).some((g) => g.unread) && (await onlyPersonHere(personHere() ?? null));
  if (!early.size && !alone) return;
  const files = await store("readwrite", LIVE_FILES);
  for (const g of (await req(files.getAll())) as LiveFile[]) if (early.has(g.id) || (alone && g.unread)) files.put(owned(g));
  await done(files.transaction);
  early.clear();
  invalidateLiveFilesCache();
}
onPersonHere(() => void ownEarly().catch(() => {}).then(liveFilesMemo.tell));

/**
 * `g` as it is written: a file of the cloud says whose it is, always, or that it isn't known (`unread`). Where nobody was
 * signed in last and no sign-in is on its way, it is known to be nobody's.
 */
export function owned({ unread: _, ...g }: LiveFile): LiveFile {
  if (!inCloud(g)) return g;
  if (personKnown()) return { ...g, of: personHere() ?? "" } satisfies LiveFile & { of: string };
  early.add(g.id);
  return { ...g, of: "", ...(personHere() === null && !signingIn() ? {} : { unread: true as const }) } satisfies LiveFile & { of: string };
}

/** The cloud lists these LiveWorkers to `user`: the ones here that nobody had are theirs. */
export async function claimFiles(user: string, listed: ReadonlySet<string>, current: () => boolean): Promise<void> {
  const free = (g: LiveFile) => !g.of && inCloud(g) && [g.actor, ...(g.actors ?? [])].every((id) => !id || listed.has(id) || parseLiveWorkerId(id)?.host !== CLOUD);
  if (!(await allLiveFiles()).some(free)) return;
  const files = await store("readwrite", LIVE_FILES);
  const rows = (await req(files.getAll())) as LiveFile[];
  if (!current()) return;
  for (const g of rows.filter(free)) files.put({ ...g, of: user, unread: undefined, guest: undefined });
  await done(files.transaction);
  notifyLiveFilesChanged();
}

/**
 * All the cloud lists to `user` of `apps` (by app id): each LiveWorker, and whether it is someone else's. Someone else's that it
 * listed before and doesn't now is `unlisted`, until it is listed again; nothing of it is erased. Only for a list read whole.
 * A file it never listed (one opened by its address alone) and what began on this device say nothing here.
 */
export async function noteListed(user: string, listed: ReadonlyMap<string, boolean>, apps: ReadonlySet<string>, current: () => boolean): Promise<void> {
  const now = (g: LiveFile): LiveFile => {
    if (g.of !== user || !g.actor || !inCloud(g) || !apps.has(g.app) || g.guest || g.drafted || g.unmade) return g;
    const theirs = listed.get(g.actor) ?? !!g.theirs;
    const unlisted = theirs && !listed.has(g.actor);
    return theirs === !!g.theirs && unlisted === !!g.unlisted ? g : { ...g, theirs, unlisted: unlisted || undefined };
  };
  if ((await allLiveFiles()).every((g) => now(g) === g)) return;
  const files = await store("readwrite", LIVE_FILES);
  const rows = (await req(files.getAll())) as LiveFile[];
  if (!current()) return;
  for (const g of rows) if (now(g) !== g) files.put(now(g));
  await done(files.transaction);
  notifyLiveFilesChanged();
}

export async function putLiveFile(g: LiveFile) {
  await committed((await store("readwrite", LIVE_FILES)).put(g));
  invalidateLiveFilesCache();
}

export async function getLiveFile(id: string): Promise<LiveFile | undefined> {
  return shownHere((await req((await store("readonly", LIVE_FILES)).get(id))) as LiveFile | undefined);
}
/**
 * `g`, asked for by its id, unless it is another account's. That has to be known: whatever can't be read refuses nobody.
 * But for a file somebody began that isn't made yet (`unmade` with `of`): refused to anybody else also while it can't be
 * read who is signed in. Its owner may be refused so for a moment; the files are told as changed once they are known.
 */
export async function shownHere(g: LiveFile | undefined): Promise<LiveFile | undefined> {
  // Its name may be one that goes (drop-blank.ts unnameBlanks).
  if (g?.title && g.kind === "local") {
    await allLiveFiles();
    g = ((await req((await store("readonly", LIVE_FILES)).get(g.id))) as LiveFile | undefined) ?? g;
  }
  if (!g || (await whose())(g) === "ours") return g;
  if (!personKnown()) await loadAccount();
  let is = await whose();
  if (is(g) === "unsure") {
    await askWhose().catch(() => {});
    is = await whose();
  }
  g = ((await req((await store("readonly", LIVE_FILES)).get(g.id))) as LiveFile | undefined) ?? g;
  // It is on this device alone, where nothing else refuses it.
  if (g.unmade && g.of && is(g) === "others") return undefined;
  return personKnown() && is(g) === "others" ? undefined : g;
}

/** An app moved to another DID (src/apps/moves/did-moves.ts): its live files name the new one. */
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

export function sortRecent(liveFiles: LiveFile[]): LiveFile[] {
  return [...liveFiles].sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt));
}

/** The app's live file for a LiveWorker, if this device has one. */
export async function findLiveWorkerLiveFile(appId: string, liveWorker: string): Promise<LiveFile | undefined> {
  return (await listLiveFiles()).find((g) => g.app === appId && g.kind === "cloud" && g.actor === liveWorker);
}

export async function updateLiveFile(id: string, patch: Partial<Pick<LiveFile, "title" | "named" | "theirs" | "openedAt" | "hash" | "live" | "spare" | "without" | "unmade">>) {
  // One transaction: a change made between a read and a write of its own (takeSpare) would be undone.
  const files = await store("readwrite", LIVE_FILES);
  const g = (await req(files.get(id))) as LiveFile | undefined;
  if (!g) return;
  await committed(files.put({ ...g, ...patch }));
  invalidateLiveFilesCache();
  // Home sorts by when a file was opened.
  notifyLiveFilesChanged();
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

/** LiveWorkers removed from Files on this device (Remove from Files: shared files the user doesn't own). */
export async function hiddenLiveWorkers(): Promise<Set<string>> {
  return new Set(((await req((await store("readonly", META)).get(HOME_HIDDEN))) as string[] | undefined) ?? []);
}

export async function unhide(liveWorker: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HOME_HIDDEN))) as string[] | undefined) ?? [];
  if (list.includes(liveWorker)) await committed(s.put(list.filter((a) => a !== liveWorker), HOME_HIDDEN));
}
