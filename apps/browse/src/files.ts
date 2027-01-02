// What Browse shows, from alto.files.all(): Library, which is everything the person has, a folder of it, or Trash. The files are their hosts': a name and a folder are what the host keeps. Never a file's data.
import { alto, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "@alto-os/sdk";
import { shownEnding } from "alto-ui/file-kinds";
import { findByName } from "alto-ui/find";
import { byName, canMove, dropMoves, fileAt, folderAt, folderOf, isDraft, moveTargets as targetsOn, pathTo, sharedHow, sharesAgain, silentDids, stateOf, unlisted as unlistedOn, type BackTo } from "alto-ui/files";
import { answerWith, type From, type ListedApp, type Told } from "alto-ui/app-info/says";

answerWith((key) => alto.files.openInApp(key));

const listNames = new Intl.ListFormat("en");

/** Where the pane is: Library, which is everything, Trash, or a folder on a host ("" is the host's top). */
export type Place = { at: "library" } | { at: "trash" } | { at: "folder"; host: string; folder: string };
export type Host = FileIndex["hosts"][number];
type FolderPlace = Extract<Place, { at: "folder" }>;

/** The apps here. Undefined from an older shell, which says neither them nor what is on Home. */
export const appsOf = (index: FileIndex) => (index as { apps?: ListedApp[] }).apps;
export const fromOf = (entry: Entry): From | undefined => (entry.kind === "draft" ? "draft" : entry.kind === "app" ? entry.app.from : undefined);
/** Whether the lists that say where the apps here are from are still being read (the shell's `otherAppsComing`). */
export const othersComing = (index: FileIndex) => (index as { otherAppsComing?: true }).otherAppsComing === true;
/** Whether any of these says where it is from, or may yet. */
export const saysFrom = (index: FileIndex, entries: Entry[]) => !entries.length || othersComing(index) || entries.some(fromOf);
/** Whether an app's icon can be put on Home, or taken off. */
export const homeable = (index: FileIndex, app: ListedApp) => movesAppsHome(index) && !app.tucked;
/** An app being made here (the shell's `drafts`, in no SDK type yet). */
interface ListedDraft {
  /** What alto.files.openInApp() opens it by. */
  key: string;
  name: string;
  icon?: string;
  /** When it was last changed. */
  edited: number;
  /** It was added to Alto, so it is among the apps too. */
  added?: true;
}
/** The drafts here. Undefined from an older shell, which doesn't say. */
const draftsOf = (index: FileIndex) => (index as { drafts?: ListedDraft[] }).drafts;
/** Whether files from the person's computer can be put here (its `uploads`, in no SDK type yet). */
export const takesUploads = (index: FileIndex) => (index as { uploads?: true }).uploads === true;
/** Puts one there, under `id`, which the two below ask about while it goes. Answers its key. */
export const upload = async (id: string, file: File, host: string, folder: string) =>
  (await alto.files.openInApp({ upload: id, file, host, folder })).key;
export const uploadShare = async (id: string) => (await alto.files.openInApp(`uploading:${id}`)).share;
export const stopUpload = (id: string) => alto.files.openInApp(`stop-upload:${id}`);
/** Whether Alto's New app dialog opens from here (the shell's `newApp`, in no SDK type yet): an older shell has no way to it. */
export const makesApps = (index: FileIndex) => (index as { newApp?: true }).newApp === true;
/**
 * The account the person is in Alto with, and the host it is on: the Alto cloud's, else the first other host's, whose
 * name may be just that host's address. Null for a guest, undefined while the shell can't say (its `account`, in no SDK type yet).
 */
const accountIn = (index: FileIndex) => (index as { account?: { name: string; image?: string; host?: string } | null }).account;
/** The same, where it is `host`'s. */
export const accountOn = (index: FileIndex, host: string) => {
  const account = accountIn(index);
  return account?.host === host ? account : undefined;
};
/** Whether the shell takes a file or a folder off Home for Browse (its `offHome`, in no SDK type yet). */
export const takesOffHome = (index: FileIndex) => (index as { offHome?: true }).offHome === true;
/** Whether the shell exports a file's data to this device (its `downloads`, in no SDK type yet). */
export const downloadsFiles = (index: FileIndex) => (index as { downloads?: true }).downloads === true;
/** Whether it does for this one: not for an app that works with an outside service (its row's `noExport`). An older shell says so only once asked. */
export const exportable = (index: FileIndex, file: IndexedFile) => !appsOf(index)?.find((a) => a.did === file.app.did)?.noExport;
/** The same for an app (its `appsHome`, in no SDK type yet), which it puts back there too. */
export const movesAppsHome = (index: FileIndex) => (index as { appsHome?: true }).appsHome === true;
/** What the person pinned, by the ids of entries, the oldest first (the shell's `favorites`, in no SDK type yet). Undefined from an older shell, which keeps none. */
export const pinsIn = (index: FileIndex) => (index as { favorites?: string[] }).favorites;
/** `index` with it pinned, or not: what is shown until the shell lists again. */
export const withPin = (index: FileIndex, id: string, on: boolean): FileIndex => ({ ...index, favorites: [...(pinsIn(index) ?? []).filter((x) => x !== id), ...(on ? [id] : [])] }) as FileIndex;
/** Whether the shell opens a file in this page to use (its `opensHere`, in no SDK type yet), and not only to see (seenAt). */
export const opensHere = (index: FileIndex) => (index as { opensHere?: true }).opensHere === true;
/** Whether the shell deletes several files, or removes several apps, after one question (its `several`, in no SDK type yet). */
const dropsSeveral = (index: FileIndex) => (index as { several?: true }).several === true;
/** Whether the shell says what tools an app's files give agents (its `tools`, in no SDK type yet). */
export const saysTools = (index: FileIndex) => (index as { tools?: true }).tools === true;
/** Whether the shell says it of any app. */
export const says = (what: Told, index: FileIndex) => (index as { [what in Told]?: true })[what] === true;
/** Whether a location can be added from here (the shell's `newLocation`, in no SDK type yet). */
export const addsLocations = (index: FileIndex) => (index as { newLocation?: true }).newLocation === true;
/** Whether the shell says a thing is on Home (its `onHome`, in no SDK type yet). */
export const onHome = (thing: object) => (thing as { onHome?: true }).onHome === true;

/** One thing in the pane. Its id is its place in the selection. */
export type Entry =
  /** A host, as the folder that is its top. */
  | { id: string; kind: "location"; name: string; folder: IndexedFolder }
  | { id: string; kind: "folder"; name: string; folder: IndexedFolder }
  | { id: string; kind: "app"; name: string; app: ListedApp }
  | { id: string; kind: "draft"; name: string; draft: ListedDraft }
  | { id: string; kind: "file"; name: string; file: IndexedFile }
  | { id: string; kind: "trashed"; name: string; file: TrashedFile };

export type FileEntry = Extract<Entry, { kind: "file" }>;

export const samePlace = (a: Place, b: Place) => a.at === b.at && (a.at !== "folder" || (b.at === "folder" && a.host === b.host && a.folder === b.folder));


/** A folder's id in the selection, or its host's, for the top. */
export const folderId = (host: string, id: string) => (id ? `folder:${host}:${id}` : `location:${host}`);

// An entry holds only its own record. Paths, counts and pins come from the current index.
function entryFor<T extends object>(make: (item: T) => Entry) {
  const entries = new WeakMap<T, Entry>();
  return (item: T): Entry => {
    let entry = entries.get(item);
    if (!entry) entries.set(item, (entry = make(item)));
    return entry;
  };
}

const locationEntry = entryFor<Host>((h) => ({ id: folderId(h.id, ""), kind: "location", name: h.label, folder: { id: "", host: h.id, name: h.label, parent: "" } }));
const locationEntries = (index: FileIndex) => index.hosts.map(locationEntry);
const folderEntry = entryFor<IndexedFolder>((folder) => ({ id: folderId(folder.host, folder.id), kind: "folder", name: folder.name, folder }));
export const fileEntry = entryFor<IndexedFile>((file) => ({ id: `file:${file.key}`, kind: "file", name: file.title, file }));
const appEntry = entryFor<ListedApp>((app) => ({ id: app.key, kind: "app", name: app.name, app }));
const draftEntry = entryFor<ListedDraft>((draft) => ({ id: draft.key, kind: "draft", name: draft.name, draft }));
const trashEntry = entryFor<TrashedFile>((file) => ({ id: `trash:${file.key}`, kind: "trashed", name: file.title, file }));
const hostsThat = (index: FileIndex, state: "loading" | "unreachable") => index.hosts.filter((h) => stateOf(index, h.id) === state);

/** Whether who is in the shared files is still being asked (the shell's `peopleComing`, in no SDK type yet): the files are all here. */
export const peopleComing = (index: FileIndex) => (index as { peopleComing?: true }).peopleComing === true;

/** Whether a place, or a search, shows a host's files: a folder its own host's, else every host's. Trash is read apart from them (trashUnread). */
const shows = (place: Place, query: string, host: string) => place.at !== "trash" && (!!query || place.at === "library" || host === place.host);

/** Whether there is a Trash here: a guest has none. */
export const hasTrash = (index: FileIndex) => index.hosts.some((h) => h.trash);
/** What the shell says with what is in Trash when some of it couldn't be read (on the array itself, in no SDK type yet). */
export const trashUnread = (trash: TrashedFile[]) => (trash as { sessionsUnread?: string }).sessionsUnread;

/**
 * What of the Alto cloud isn't in the index while the rest is (the shell's, in no SDK type yet): the apps, by DID, whose store
 * is still being asked (`filesComing`). `kept`: the hosts still being asked whose files were all here before.
 */
type CloudParts = { filesComing?: string[]; kept?: string[] };
const partsOf = (index: FileIndex) => index as CloudParts;
export const filesComing = (index: FileIndex) => partsOf(index).filesComing ?? [];

/** Whether a host's files were all here when it was last asked, or are now. */
const isWhole = (index: FileIndex, host: string) => partsOf(index).kept?.includes(host) || (!stateOf(index, host) && !(host === "cloud" && filesComing(index).length));
const isAsked = (index: FileIndex, host: string) => stateOf(index, host) === "loading" || (host === "cloud" && filesComing(index).length > 0);

/** The hosts of what a place, or a search, shows that may have more than is here: it isn't empty, nor to be counted. One asked again keeps its files till it answers (keepingWhile). */
export const awaited = (index: FileIndex, place: Place, query: string) => index.hosts.filter((h) => isAsked(index, h.id) && !isWhole(index, h.id) && shows(place, query, h.id));
/** Whether all there is on a host is here to be counted. */
export function isCounted(index: FileIndex, host: string): boolean {
  const place: Place = { at: "folder", host, folder: "" };
  return !awaited(index, place, "").length && !unlisted(index, place, "");
}

/** What to say of the files that couldn't be listed of what a place, or a search, shows. Undefined when none. */
export const unlisted = (index: FileIndex, place: Place, query: string) => unlistedOn(index, (host) => shows(place, query, host));

/** The same two for one app's files, wherever each is: whether some may still come, and what to say of those that couldn't be listed. */
export const appAwaited = (index: FileIndex, did: string) =>
  index.hosts.some((h) => !isWhole(index, h.id) && (stateOf(index, h.id) === "loading" || (h.id === "cloud" && filesComing(index).includes(did))));
export function appUnlisted(index: FileIndex, did: string): string | undefined {
  const hosts = hostsThat(index, "unreachable").map((h) => h.label);
  if (hosts.length) return `Couldn't list the files on ${listNames.format(hosts)}.`;
  return silentDids(index).includes(did) ? "Couldn't list its files." : undefined;
}

/** `next`, with what was listed before (`was`) of the hosts, and of the cloud's apps, still being asked again: their files stay until they have answered or been given up on. */
export function keepingWhile(next: FileIndex, was: FileIndex | undefined): FileIndex {
  if (!was) return next;
  const asked = new Set(hostsThat(next, "loading").map((h) => h.id));
  const coming = filesComing(next);
  // One that didn't answer before still hasn't while it is asked again.
  const silent = [...new Set([...silentDids(next), ...silentDids(was).filter((did) => coming.includes(did) || asked.has("cloud"))])];
  if (!asked.size && !coming.length) return next;
  const files = was.files.filter((f) => asked.has(f.host) || (f.host === "cloud" && coming.includes(f.app.did)));
  const keys = new Set(files.map((f) => f.key));
  const kept = next.hosts.map((h) => h.id).filter((h) => isAsked(next, h) && isWhole(was, h));
  const { notDrawn } = next as { notDrawn?: string[] };
  const { notDrawn: before } = was as { notDrawn?: string[] };
  return {
    ...next,
    silentDids: silent,
    // `next` names only the apps of its own files.
    ...((notDrawn || before) && { notDrawn: [...(notDrawn ?? []), ...(before ?? []).filter((did) => files.some((f) => f.app.did === did))] }),
    ...(kept.length ? { kept } : {}),
    files: [...next.files.filter((f) => !keys.has(f.key)), ...files],
    folders: [...next.folders.filter((d) => !asked.has(d.host)), ...was.folders.filter((d) => asked.has(d.host))],
  } as FileIndex;
}

/** What came late while the person looked, by its id, and with which answer. On the index as Browse keeps it. */
export const cameOf = (index: FileIndex) => (index as { came?: ReadonlyMap<string, number> }).came;
/** Whether some host, or an app's store, is still being asked for its files. */
export const isComing = (index: FileIndex) => hostsThat(index, "loading").length > 0 || filesComing(index).length > 0;
/** Whether every host and every app's store answered: what isn't in the index then is gone. */
export const allAnswered = (index: FileIndex) => !isComing(index) && !hostsThat(index, "unreachable").length && !silentDids(index).length;
/** Whether what a host has, of one app in the cloud, wasn't in the index: it was still being asked for, or didn't answer. Not one asked again, whose files stayed (`kept`). */
function lacked(index: FileIndex, host: string, did?: string): boolean {
  const kept = partsOf(index).kept?.includes(host);
  if (!kept && stateOf(index, host)) return true;
  return host === "cloud" && did !== undefined && (silentDids(index).includes(did) || (!kept && filesComing(index).includes(did)));
}

/** What the person made here themselves, which is never late, until it is listed (unlistedOf): by id, a copy by its app and the name it got, and a new file by when it was opened. */
export interface Made {
  ids: string[];
  copies: { did: string; title: string }[];
  since: number;
}
/** A copy goes on the Alto cloud. */
const isCopy = (f: IndexedFile, { did, title }: Made["copies"][number]) => f.host === "cloud" && f.app.did === did && f.title === title;
/** What of `made` isn't in `index` yet. What is has its place, and is like any other once its host drops out and comes back. */
export const unlistedOf = (made: Made, index: FileIndex): Made => ({
  ...made,
  ids: made.ids.filter((id) => !entryOf(index, id)),
  copies: made.copies.filter((c) => !index.files.some((f) => isCopy(f, c))),
});

/** The shell sends fresh copies. Compare the whole record, including fields newer than the SDK. */
function unchanged<T extends object>(next: T[], was: T[] | undefined, key: (item: T) => string): T[] {
  if (!was) return next;
  const old = new Map(was.map((item) => [key(item), item]));
  return next.map((item) => {
    const before = old.get(key(item));
    return before && (before === item || JSON.stringify(before) === JSON.stringify(item)) ? before : item;
  });
}

/** Trash arrives separately, with any listing error on the array itself. */
export function joiningTrash(next: TrashedFile[], was: TrashedFile[] | "failed" | undefined): TrashedFile[] {
  if (!Array.isArray(was)) return next;
  return Object.assign(unchanged(next, was, (file) => file.key), { sessionsUnread: trashUnread(next) });
}

/**
 * `next`, which knows what of it came late: a file or folder whose own host, or app's store, wasn't in what the person looks at
 * (`was`). Those go after what is there already, whatever the order (inOrder), so nothing on the page moves, and stay there
 * until the list is put in order again (settled). Anything else new goes to its place at once.
 */
export function joining(next: FileIndex, was: FileIndex | undefined, made: Made): FileIndex {
  if (!was) return next;
  const apps = appsOf(next);
  const drafts = draftsOf(next);
  next = {
    ...next,
    hosts: unchanged(next.hosts, was.hosts, (h) => h.id),
    folders: unchanged(next.folders, was.folders, (d) => folderId(d.host, d.id)),
    files: unchanged(next.files, was.files, (f) => f.key),
    ...(apps && { apps: unchanged(apps, appsOf(was), (app) => app.key) }),
    ...(drafts && { drafts: unchanged(drafts, draftsOf(was), (draft) => draft.key) }),
  };
  const seen = new Set([...was.folders.map((d) => folderId(d.host, d.id)), ...was.files.map((f) => `file:${f.key}`)]);
  const late = [
    ...next.folders.filter((d) => lacked(was, d.host)).map((d) => folderId(d.host, d.id)),
    ...next.files.filter((f) => lacked(was, f.host, f.app.did) && !made.copies.some((c) => isCopy(f, c)) && !((f.at ?? 0) >= made.since)).map((f) => `file:${f.key}`),
  ].filter((id) => !seen.has(id) && !made.ids.includes(id));
  const had = cameOf(was);
  if (!had && !late.length) return next;
  const answer = Math.max(0, ...(had?.values() ?? [])) + 1;
  return { ...next, came: new Map([...(had ?? []), ...late.map((id) => [id, answer] as const)]) } as FileIndex;
}
/** `index` all in the order chosen: the person went somewhere, chose an order, or it is read again. */
export function settled(index: FileIndex | undefined): FileIndex | undefined {
  if (!index || !cameOf(index)) return index;
  const { came: _, ...rest } = index as FileIndex & { came?: unknown };
  return rest;
}

/** Whether a host keeps a folder's color and icon (the shell's `looks`, in no SDK type yet): an older shell drops them. */
export const keepsLooks = (index: FileIndex, host: string) => (index.hosts.find((h) => h.id === host) as { looks?: true } | undefined)?.looks === true;

/** The apps here. */
const appEntries = (index: FileIndex) => (appsOf(index) ?? []).map(appEntry);
const draftEntries = (index: FileIndex) => (draftsOf(index) ?? []).map(draftEntry);
const counts = new WeakMap<FileIndex, Map<string, number>>();
function count(index: FileIndex, key: string) {
  let sizes = counts.get(index);
  if (!sizes) {
    const totals = new Map<string, number>();
    const add = (id: string) => totals.set(id, (totals.get(id) ?? 0) + 1);
    for (const d of index.folders) add(folderId(d.host, d.parent));
    for (const f of index.files) {
      add(folderId(f.host, folderOf(index, f)));
      add(`app:${f.app.did}`);
    }
    counts.set(index, totals);
    sizes = totals;
  }
  return sizes.get(key) ?? 0;
}

/** How many files an app has. */
export const filesOf = (index: FileIndex, app: ListedApp) => count(index, `app:${app.did}`);

/** What a folder holds. */
export const folderEntries = (index: FileIndex, host: string, folder: string): Entry[] => [
  ...index.folders.filter((d) => d.host === host && d.parent === folder).map(folderEntry),
  ...index.files.filter((f) => f.host === host && folderOf(index, f) === folder).map(fileEntry),
];

/** What a place holds, in no order (inOrder). Library is every location, folder, app, draft and file, wherever each is. */
export const entriesIn = (index: FileIndex, trash: TrashedFile[], place: Place): Entry[] =>
  place.at === "folder" ? folderEntries(index, place.host, place.folder) : place.at === "trash" ? trash.map(trashEntry) : [...locationEntries(index), ...index.folders.map(folderEntry), ...appEntries(index), ...draftEntries(index), ...index.files.map(fileEntry)];

/** Whether apps are listed there, so a table has a column for what is said of them. */
export const listsApps = (place: Place, query: string) => place.at !== "trash" && (!!query || place.at === "library");

/** Whether what is shown comes from folders everywhere, so where each file is says more than what it is. */
export const gathers = (place: Place, query: string) => place.at !== "trash" && (!!query || place.at === "library");

/** Search in Trash: what is there, by its name alone. */
export const trashSearch = (index: FileIndex, trash: TrashedFile[]) => (query: string) => findByName(entriesIn(index, trash, { at: "trash" }).sort((a, b) => byName(a.name, b.name)), query, (e) => e.name, () => undefined);

/** Search: the hosts, the apps and drafts here, and the person's own folders and the files on every host, whose name has `query` in it, best match first. Names only, a file's with its ending or without. */
export function entrySearch(index: FileIndex) {
  const entries = [...locationEntries(index), ...appEntries(index), ...draftEntries(index), ...index.folders.map(folderEntry), ...index.files.map(fileEntry)].sort((a, b) => byName(a.name, b.name));
  return (query: string) => findByName(entries, query, (e) => e.name, (e) => (e.kind === "file" ? shownEnding(e.file.app, e.name) : undefined));
}

/** Where each of these is, for the folders and files that go by one name among them, by id: where only names are shown, that tells them apart. */
export function namesakes(index: FileIndex, entries: Entry[]): ReadonlyMap<string, string> {
  const shown = (e: Entry) => (e.kind === "folder" ? `${e.name}/` : e.kind === "file" ? e.name + (shownEnding(e.file.app, e.name) ?? "") : undefined);
  const all = new Map<string, Entry[]>();
  for (const e of entries) {
    const name = shown(e);
    if (name === undefined) continue;
    const group = all.get(name);
    if (group) group.push(e);
    else all.set(name, [e]);
  }
  return new Map([...all.values()].filter((same) => same.length > 1).flatMap((same) => same.map((e) => [e.id, whereIs(index, holderOf(index, e)!)] as const)));
}

export const hostLabel = (index: FileIndex, host: string) => index.hosts.find((h) => h.id === host)?.label ?? host;

/** The key a file had while it was on this device alone, before Alto moved it to a host (the shell's `was`, in no SDK type yet). */
const wasKey = (f: IndexedFile) => (f as { was?: string }).was;
/** The folder, app, draft or file with this id, wherever it is: a file by the one it had before it moved, too. */
export const entryOf = (index: FileIndex, id: string): Entry | undefined => {
  const folder = index.folders.find((d) => folderId(d.host, d.id) === id);
  const file = index.files.find((f) => fileEntry(f).id === id || (wasKey(f) && `file:${wasKey(f)}` === id));
  return folder ? folderEntry(folder) : file ? fileEntry(file) : [...locationEntries(index), ...appEntries(index), ...draftEntries(index)].find((e) => e.id === id);
};

/** A place's name: the folder's, or its host's at the top. */
export function placeName(index: FileIndex | undefined, place: Place): string {
  if (place.at !== "folder") return place.at === "trash" ? "Trash" : "Library";
  if (!index) return "";
  return place.folder ? (index.folders.find((d) => d.host === place.host && d.id === place.folder)?.name ?? "") : hostLabel(index, place.host);
}

/** What Put back does besides, for these things in Trash (sharesAgain): the shell says who each lets in, in no SDK type. */
export const backTo = (entries: Entry[]): string | undefined => sharesAgain(entries.flatMap((e) => (e.kind === "trashed" ? [e.file as BackTo] : [])));
/** Whether a thing in Trash can be opened there, to read (the shell's `opens`, in no SDK type yet): an agent session. No file can. */
export const opensInTrash = (entry: Entry): boolean => entry.kind === "trashed" && (entry.file as { opens?: true }).opens === true;

/** What takes a thing away, in the word Alto's own question has for it. Undefined for what isn't taken away here: a location, a draft, or an app with an older shell. */
export function dropWord(entry: Entry): "Delete" | "Delete forever" | "Leave" | "Remove" | undefined {
  if (entry.kind === "trashed") return "Delete forever";
  if (entry.kind === "folder") return "Delete";
  if (entry.kind === "location" || entry.kind === "draft") return undefined;
  // Someone else's file is left, or goes from this device's lists alone (the shell's `drop`, in no SDK type yet).
  const drop = (entry.kind === "app" ? entry.app : (entry.file as { drop?: "leave" | "remove" })).drop;
  return drop === "leave" ? "Leave" : drop === "remove" ? "Remove" : entry.kind === "file" ? "Delete" : undefined;
}

/** The folder a file is shown in. */
export const placeOf = (index: FileIndex, f: IndexedFile): FolderPlace => ({ at: "folder", host: f.host, folder: folderOf(index, f) });
/** The same for any thing that is in one: a file or a folder. */
export const holderOf = (index: FileIndex, entry: Entry): FolderPlace | undefined =>
  entry.kind === "file" ? placeOf(index, entry.file) : entry.kind === "folder" ? { at: "folder", host: entry.folder.host, folder: entry.folder.parent } : undefined;

/** A folder, as a path of names: "Alto cloud › Work › Plans". */
export const whereIs = (index: FileIndex, { host, folder }: FolderPlace) => [hostLabel(index, host), ...pathTo(index, host, folder).map((d) => d.name)].join(" › ");

/** A place that went away (its host signed out, its folder deleted): the nearest one still there. A host still being asked may have it yet. */
export function nearest(index: FileIndex, place: Place): Place {
  if (place.at === "trash" && !hasTrash(index)) return { at: "library" };
  if (place.at !== "folder") return place;
  if (!index.hosts.some((h) => h.id === place.host)) return { at: "library" };
  return place.folder && stateOf(index, place.host) !== "loading" && !index.folders.some((d) => d.host === place.host && d.id === place.folder) ? { ...place, folder: "" } : place;
}


/** The same for several things: the one word they share, where they go together. Leaving is one file at a time, and apps go apart from files. */
export function dropWordOf(index: FileIndex, entries: Entry[]): "Delete" | "Delete forever" | "Remove" | undefined {
  const [word, ...others] = new Set(entries.map(dropWord));
  if (!word || others.length || word === "Leave") return undefined;
  const kinds = new Set(entries.map((e) => e.kind));
  if (kinds.has("app") && kinds.size > 1) return undefined;
  return kinds.has("app") || kinds.has("file") ? (dropsSeveral(index) ? word : undefined) : word;
}

/** Why these can't be deleted at once (dropWordOf), in a few words. */
export function dropsNot(entries: Entry[]): string {
  if (entries.some((e) => e.kind === "location")) return "A location can't be deleted here";
  if (entries.some((e) => e.kind === "draft")) return "A draft app can't be deleted here";
  if (entries.length > 1 && entries.some((e) => dropWord(e) === "Leave")) return "One of these is someone else's: leave it on its own";
  const apps = entries.filter((e) => e.kind === "app").length;
  if (apps && apps < entries.length) return "Apps and files are deleted separately";
  return entries.length > 1 ? "These can't be deleted together" : "This can't be deleted";
}
/** The shared host of a movable selection, or why it cannot move. No destinations are needed to show the action. */
export function moveSelection(index: FileIndex, entries: Entry[]): { host: string } | string {
  if (entries.some((e) => e.kind !== "file" && e.kind !== "folder")) return "Only files and folders can move";
  const hosts = new Set<string>();
  for (const e of entries) {
    if (e.kind === "folder") hosts.add(e.folder.host);
    if (e.kind === "file") {
      if (!canMove(index, e.file)) return `${e.name} can't be moved`;
      hosts.add(e.file.host);
    }
  }
  const [host] = hosts;
  return host && hosts.size === 1 ? { host } : "These are in different locations";
}

export function sharedTargets(index: FileIndex, entries: Entry[]): { host: string; targets: ReturnType<typeof moveTargets> } | undefined {
  const selection = moveSelection(index, entries);
  if (typeof selection === "string") return undefined;
  const { host } = selection;
  // Never into one of the folders that move, or under it.
  const excluded = new Set(entries.flatMap((e) => (e.kind === "folder" ? [e.folder.id] : [])));
  return { host, targets: moveTargets(index, host, excluded) };
}

/** What goes when `entries` move to a folder of their host: a folder takes what is in it along, and nothing goes into a folder that moves, or under it. */
export function going<T extends { kind: "file" | "folder"; key: string }>(index: FileIndex, things: T[], host: string, into: string, via: "drop" | "menu"): T[] {
  const folders = new Set(things.flatMap((t) => (t.kind === "folder" ? [t.key] : [])));
  const within = (folder: string) => pathTo(index, host, folder).some((d) => folders.has(d.id));
  if (within(into)) return [];
  return things.filter((t) => {
    const file = t.kind === "file" ? fileAt(index, t.key) : undefined;
    const parent = file ? folderOf(index, file) : folderAt(index, host, t.key)?.parent;
    if (parent && within(parent)) return false;
    // Only a menu choice saves a draft at its current location.
    return dropMoves(index, t, host, into) || (via === "menu" && !!file && isDraft(file));
  });
}

/** "2 files, 1 folder". */
export const countOf = (entries: Entry[]) =>
  (["app", "draft", "folder", "file", "trashed", "location"] as const)
    .flatMap((kind) => {
      const n = entries.filter((e) => e.kind === kind).length;
      const word = kind === "trashed" ? "file" : kind;
      return n ? [`${n} ${n === 1 ? word : `${word}s`}`] : [];
    })
    .join(", ");

/** Where something on a host may move to (alto-ui/files moveTargets): its top by the host's name, a folder by its path. */
export const moveTargets = (index: FileIndex, host: string, except?: string | ReadonlySet<string>): { value: string; label: string; folder?: IndexedFolder }[] =>
  targetsOn(index, host, except).map((t) => ({ value: t.id, label: t.path.length ? t.path.join(" › ") : hostLabel(index, host), folder: folderAt(index, host, t.id) }));

const BY_LINK = "shared by link";
/** Whether a link opens the file for whoever has it: one shared by link alone, or the person's own with a share link that works now (the shell's `link`, in no SDK type yet). */
export const hasLink = (f: IndexedFile): boolean => sharedHow(f) === BY_LINK || (f as { link?: true }).link === true;

/**
 * Whether the shell draws the app's files at all (its `notDrawn`, in no SDK type yet): of the others there is nothing to see but the app's icon.
 * One whose app isn't here it draws where it is the person's own (its `brings`); opening someone else's is what brings that app.
 */
const isDrawn = (index: FileIndex, f: IndexedFile) => (!f.install || ((index as { brings?: true }).brings && f.role === "owner")) && !(index as { notDrawn?: string[] }).notDrawn?.includes(f.app.did);

/** What the shell shows the file by, only to see (alto.embedFile; its `previews`, in no SDK type yet). */
export const seenAt = (index: FileIndex, f: IndexedFile): string | undefined => ((index as { previews?: true }).previews && isDrawn(index, f) ? `see:${f.key}` : undefined);

/** The same, small, as one of many: a picture of the file as it is now, which no press reaches (its `pictures`), behind this page where the shell can (its `picturesUnder`). */
export const picturedAt = (index: FileIndex, f: IndexedFile): string | undefined => ((index as { pictures?: true }).pictures && isDrawn(index, f) ? `${(index as { picturesUnder?: true }).picturesUnder ? "under" : "pic"}:${f.key}` : undefined);

/** When a file last changed, when its host says (the shell's `updated`, in no SDK type yet). */
export const changedAt = (f: IndexedFile) => (f as { updated?: number }).updated;

/** Someone in a shared file: their account's name and picture, and what they may do in it. */
interface Person {
  name: string;
  image?: string;
  role: "owner" | "editor" | "viewer";
  /** The person looking. */
  you?: true;
}
/** Who is in a shared file, its owner first: the first few, and how many there are. Undefined where its host doesn't say, or the shell is older. */
export function peopleIn(f: IndexedFile): { people: Person[]; count: number } | undefined {
  const { people, peopleCount } = f as { people?: Person[]; peopleCount?: number };
  return people?.length ? { people, count: peopleCount ?? people.length } : undefined;
}

/** The name of the host a file, a folder or what is in Trash is on. Undefined for what is on none, and for a host itself. */
export const hostOf = (index: FileIndex, entry: Entry): string | undefined =>
  entry.kind === "folder" ? hostLabel(index, entry.folder.host) : entry.kind === "file" || entry.kind === "trashed" ? hostLabel(index, entry.file.host) : undefined;

/** How many things a folder holds. */
export function countIn(index: FileIndex, d: IndexedFolder): number {
  return count(index, folderId(d.host, d.id));
}

export const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
