// What Browse shows, from alto.files.all(): Library, which is everything the person has, a folder of it, or Trash. The files are their hosts': a name and a folder are what the host keeps. Never a file's data.
import { alto, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "@alto-os/sdk";
import { shownEnding } from "alto-ui/file-kinds";
import { findByName } from "alto-ui/find";
import { byName, canMove, folderOf, moveTargets as targetsOn, pathTo, sharedHow, sharesAgain, type BackTo } from "alto-ui/files";
import { answerWith, FROMS, saidOf, startsOn, toolCount, type AppUpdates, type From, type ListedApp, type Said, type Told } from "alto-ui/app-info/says";

answerWith((key) => alto.files.openInApp(key));

/** Where the pane is: Library, which is everything, Trash, or a folder on a host ("" is the host's top). */
export type Place = { at: "library" } | { at: "trash" } | { at: "folder"; host: string; folder: string };
export type FolderPlace = Extract<Place, { at: "folder" }>;
export type SortBy = "name" | "kind" | "from" | "author" | "category" | "size" | "date";
/** What things are in order of. Sizes and dates run from the largest and the newest; `back`: the other way. */
export interface Order {
  by: SortBy;
  back: boolean;
}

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
export interface ListedDraft {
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
export const draftsOf = (index: FileIndex) => (index as { drafts?: ListedDraft[] }).drafts;
/** Whether files from the person's computer can be put here (its `uploads`, in no SDK type yet). */
export const takesUploads = (index: FileIndex) => (index as { uploads?: true }).uploads === true;
/** Puts one there, under `id`, which the two below ask about while it goes. Answers its key. */
export const upload = async (id: string, file: File, host: string, folder: string) =>
  ((await alto.files.openInApp({ upload: id, file, host, folder } as unknown as string)) as unknown as { key: string }).key;
export const uploadShare = async (id: string) => ((await alto.files.openInApp(`uploading:${id}`)) as unknown as { share: number }).share;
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
const locationEntries = (index: FileIndex) => index.hosts.map((h): Entry => ({ id: folderId(h.id, ""), kind: "location", name: h.label, folder: { id: "", host: h.id, name: h.label, parent: "" } }));
const folderEntry = (folder: IndexedFolder): Entry => ({ id: folderId(folder.host, folder.id), kind: "folder", name: folder.name, folder });
/**
 * What the shell says of a host whose files aren't all in the index: it is still being asked ("loading"), or it couldn't
 * be. Undefined for one that answered, and from a shell that says nothing of it (it waits for every host).
 */
export const stateOf = (index: FileIndex, host: string) => (index.hosts.find((h) => h.id === host) as { state?: "loading" | "unreachable" } | undefined)?.state;
export const hostsThat = (index: FileIndex, state: "loading" | "unreachable") => index.hosts.filter((h) => stateOf(index, h.id) === state);

/** Whether who is in the shared files is still being asked (the shell's `peopleComing`, in no SDK type yet): the files are all here. */
export const peopleComing = (index: FileIndex) => (index as { peopleComing?: true }).peopleComing === true;

/** The same for what a place, or a search, shows: a folder's host alone, else every host. Trash is read apart from them (trashUnread). */
export const missingFrom = (index: FileIndex, place: Place, query: string, state: "loading" | "unreachable") => hostsThat(index, state).filter((h) => shows(place, query, h.id));
const shows = (place: Place, query: string, host: string) => place.at !== "trash" && (!!query || place.at === "library" || host === place.host);

/** Whether there is a Trash here: a guest has none. */
export const hasTrash = (index: FileIndex) => index.hosts.some((h) => h.trash);
/** What the shell says with what is in Trash when some of it couldn't be read (on the array itself, in no SDK type yet). */
export const trashUnread = (trash: TrashedFile[]) => (trash as { sessionsUnread?: string }).sessionsUnread;

/**
 * What of the Alto cloud isn't in the index while the rest is (the shell's, in no SDK type yet): the apps, by DID, whose store
 * is still being asked (`filesComing`), and the ones whose store didn't answer (`silentDids`). `kept`: the hosts still being asked whose files were all here before.
 */
type CloudParts = { filesComing?: string[]; silentDids?: string[]; kept?: string[] };
const partsOf = (index: FileIndex) => index as CloudParts;
export const filesComing = (index: FileIndex) => partsOf(index).filesComing ?? [];
const silentDids = (index: FileIndex) => partsOf(index).silentDids ?? [];
/** The cloud's apps that didn't answer, in words: "Canvas and 1 other app". Undefined when all did. */
export function silentApps(index: FileIndex): string | undefined {
  const dids = silentDids(index);
  const names = (appsOf(index) ?? []).filter((a) => dids.includes(a.did)).map((a) => a.name);
  const others = dids.length - names.length;
  return dids.length ? new Intl.ListFormat("en").format([...names, ...(others > 0 ? [`${others} ${names.length ? "other " : ""}${others > 1 ? "apps" : "app"}`] : [])]) : undefined;
}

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
export function unlisted(index: FileIndex, place: Place, query: string): string | undefined {
  const hosts = missingFrom(index, place, query, "unreachable").map((h) => h.label);
  const apps = shows(place, query, "cloud") ? silentApps(index) : undefined;
  if (!hosts.length) return apps && `Couldn't list the files of ${apps}.`;
  return `Couldn't list the files on ${new Intl.ListFormat("en").format(hosts)}${apps ? `, nor those of ${apps}` : ""}.`;
}

/** The same two for one app's files, wherever each is: whether some may still come, and what to say of those that couldn't be listed. */
export const appAwaited = (index: FileIndex, did: string) =>
  index.hosts.some((h) => !isWhole(index, h.id) && (stateOf(index, h.id) === "loading" || (h.id === "cloud" && filesComing(index).includes(did))));
export function appUnlisted(index: FileIndex, did: string): string | undefined {
  const hosts = hostsThat(index, "unreachable").map((h) => h.label);
  if (hosts.length) return `Couldn't list the files on ${new Intl.ListFormat("en").format(hosts)}.`;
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
const cameOf = (index: FileIndex) => (index as { came?: ReadonlyMap<string, number> }).came;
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

/**
 * `next`, which knows what of it came late: a file or folder whose own host, or app's store, wasn't in what the person looks at
 * (`was`). Those go after what is there already, whatever the order (inOrder), so nothing on the page moves, and stay there
 * until the list is put in order again (settled). Anything else new goes to its place at once.
 */
export function joining(next: FileIndex, was: FileIndex | undefined, made: Made): FileIndex {
  if (!was) return next;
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

const fileEntry = (file: IndexedFile): Entry => ({ id: `file:${file.key}`, kind: "file", name: file.title, file });
const appEntry = (app: ListedApp): Entry => ({ id: app.key, kind: "app", name: app.name, app });
/** The apps here. */
export const appEntries = (index: FileIndex) => (appsOf(index) ?? []).map(appEntry);
const draftEntries = (index: FileIndex) => (draftsOf(index) ?? []).map((draft): Entry => ({ id: draft.key, kind: "draft", name: draft.name, draft }));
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
/** The files of an app, wherever each is, the last opened first. */
export const appFiles = (index: FileIndex, app: ListedApp) => inOrder(index, index.files.filter((f) => f.app.did === app.did).map(fileEntry), { by: "date", back: false });

/** What a folder holds. */
const folderEntries = (index: FileIndex, host: string, folder: string): Entry[] => [
  ...index.folders.filter((d) => d.host === host && d.parent === folder).map(folderEntry),
  ...index.files.filter((f) => f.host === host && folderOf(index, f) === folder).map(fileEntry),
];
export const folderInOrder = (index: FileIndex, host: string, folder: string, order: Order) => inOrder(index, folderEntries(index, host, folder), order);

/** What a place holds, in no order (inOrder). Library is every location, folder, app, draft and file, wherever each is. */
export const entriesIn = (index: FileIndex, trash: TrashedFile[], place: Place): Entry[] =>
  place.at === "folder" ? folderEntries(index, place.host, place.folder) : place.at === "trash" ? trash.map((file) => ({ id: `trash:${file.key}`, kind: "trashed", name: file.title, file })) : [...locationEntries(index), ...index.folders.map(folderEntry), ...appEntries(index), ...draftEntries(index), ...index.files.map(fileEntry)];

// --- Their order

/** Whether there is more among these than files. */
const mixes = (entries: Entry[]) => entries.some((e) => !("file" in e));

/** Whether apps are listed there, so a table has a column for what is said of them. */
export const listsApps = (place: Place, query: string) => place.at !== "trash" && (!!query || place.at === "library");

/** The orders to choose from in a place, or for what a search found, by the words its list has over its columns, and which way each runs. `entries`: everything in the place, before any filter, or a filter could take the order in use out of the menu. */
export function sortsOf(index: FileIndex | undefined, place: Place, query: string, entries: Entry[]): { value: SortBy; label: string; ways: [string, string] }[] {
  const name = { value: "name" as const, label: "Name", ways: AZ };
  const ways: [string, string] = [place.at === "library" ? "Locations first" : "Folders first", "Files first"];
  // Where there are only files, a file's kind is the app it is of.
  const kind = { value: "kind" as const, label: "Kind", ways: mixes(entries) ? ways : AZ };
  if (place.at === "trash") return [name, kind, { value: "date", label: "Deleted", ways: DATES }];
  // What only an app has: anything else comes after them.
  const ofApps = listsApps(place, query)
    ? [
        ...(!index || saysFrom(index, entries) ? [{ value: "from" as const, label: "Source", ways: ["App drafts first", "App drafts last"] as [string, string] }] : []),
        { value: "author" as const, label: "Author", ways: AZ },
        { value: "category" as const, label: "Category", ways: AZ },
      ]
    : [];
  return [name, kind, ...ofApps, { value: "size", label: "Size", ways: ["Largest first", "Smallest first"] }, { value: "date", label: "Opened", ways: DATES }];
}
const AZ: [string, string] = ["A to Z", "Z to A"];
const DATES: [string, string] = ["Newest first", "Oldest first"];

/** Who an app is by, without Alto's ✓. */
export const authorIn = (entry: Entry) => (entry.kind === "app" ? entry.app.by?.replace(/^by /, "").replace(/ ✓$/, "") : entry.kind === "draft" ? "You" : undefined);
export const categoryOf = (entry: Entry) => (entry.kind === "app" ? (entry.app.category ?? undefined) : undefined);
/** How an app stands with its updates, in a word or two. */
export const updateWord = (u: AppUpdates) => (u.address ? "Follows its address" : !u.mode ? "None" : u.available ? "Update ready" : u.error ? "Check failed" : u.status || u.lastCheck ? "Up to date" : "Not checked yet");

const RANK = { location: 0, folder: 1, app: 2, draft: 3, file: 4, trashed: 4 };
/** What a thing's order goes by, where that is a number: its size, how much it holds, or when. Undefined when nothing says. */
function amountOf(index: FileIndex, entry: Entry, by: SortBy): number | undefined {
  if (by === "size") return "folder" in entry ? countIn(index, entry.folder) : entry.kind === "app" ? filesOf(index, entry.app) : entry.kind === "file" ? entry.file.size : undefined;
  if (by === "date") return entry.kind === "app" ? entry.app.added : entry.kind === "draft" ? entry.draft.edited : entry.kind === "file" ? entry.file.at : entry.kind === "trashed" ? entry.file.deleted : undefined;
  return undefined;
}
/**
 * Things in the order chosen. By kind they are locations, folders, apps, drafts, then files; by size too, as how much a folder holds is no
 * size to a file's. What it says nothing of comes last either way, and a tie goes by name. What came late is after all of it (joining).
 */
export function inOrder(index: FileIndex, entries: Entry[], { by, back }: Order): Entry[] {
  const way = back ? -1 : 1;
  const parts = by === "kind" ? way : by === "size" ? 1 : 0;
  const froms = Object.keys(FROMS);
  const from = (e: Entry) => (by === "from" && fromOf(e) ? froms.indexOf(fromOf(e)!) : undefined);
  const came = cameOf(index);
  const late = (e: Entry) => came?.get(e.id) ?? 0;
  const word = (e: Entry) => (by === "author" ? authorIn(e) : by === "category" ? categoryOf(e) : undefined);
  /** By something of its own: what has none is last either way. */
  const known = <T>(a: T | undefined, b: T | undefined, compare: (a: T, b: T) => number) => (a === b ? 0 : a === undefined ? 1 : b === undefined ? -1 : compare(a, b) * way);
  const kind = (e: Entry) => (by === "kind" && (e.kind === "file" || e.kind === "trashed") ? e.file.app.name : "");
  return entries
    .map((entry) => ({ entry, amount: amountOf(index, entry, by) }))
    .sort(({ entry: a, amount: x }, { entry: b, amount: y }) => {
      const rank = RANK[a.kind] - RANK[b.kind];
      return late(a) - late(b) || rank * parts || known(from(a), from(b), (m, n) => m - n) || (by === "from" ? rank : 0) || known(word(a), word(b), byName) || known(x, y, (m, n) => n - m) || byName(kind(a), kind(b)) * way || byName(a.name, b.name) * (by === "name" ? way : 1) || rank || a.id.localeCompare(b.id);
    })
    .map(({ entry }) => entry);
}

// --- What a filter lets through

export type FilterBy = "kind" | "from" | "author" | "category" | "permissions" | "connections" | "updates" | "app" | "host" | "home" | "start" | "tools" | "role" | "people" | "sharing" | "by" | "date" | "size";
/** What was chosen of each thing there is to filter by. One of them is enough; with nothing chosen, everything is. */
export type Filter = { [by in FilterBy]?: string[] };
export const NO_FILTER: Filter = {};
export const filters = (f: Filter) => Object.values(f).some((chosen) => chosen.length > 0);

export interface Choice {
  value: string;
  label: string;
  icon?: string;
  /** It is a person, who is shown by their picture or their initials. */
  person?: { name: string; image?: string };
}
/** Something to filter by. `of`: what it says of a thing, nothing where it has nothing to say. `order`: its choices', else they go by name. */
export interface Facet {
  by: FilterBy;
  label: string;
  of: (entry: Entry) => Choice[];
  order?: string[];
}
const say = (...labels: (string | false | undefined)[]): Choice[] => labels.flatMap((label) => (label ? [{ value: label, label }] : []));

const KINDS = { location: "Locations", folder: "Folders", app: "Applications", draft: "App drafts", file: "Files", trashed: "Files" };
/** How the Default view draws a kind of thing. */
export type Shape = "icons" | "list" | "cards";
/** The Default view's tabs, in order: a kind of thing each, by what a filter by kind calls it. */
const TABS: { value: string; label: string; as: Shape }[] = [
  { value: KINDS.location, label: "Locations", as: "icons" },
  { value: KINDS.app, label: "Apps", as: "list" },
  { value: KINDS.file, label: "Files", as: "cards" },
  { value: KINDS.folder, label: "Folders", as: "icons" },
  { value: KINDS.draft, label: "Drafts", as: "cards" },
];
/** The tabs there is something for among `kinds`, a filter's words for them. */
export const tabsOf = (kinds: string[]) => TABS.filter((t) => kinds.includes(t.value));
/** The tabs there is something for in Library. */
export const tabsIn = (index: FileIndex) => tabsOf(entriesIn(index, [], { at: "library" }).map((e) => KINDS[e.kind]));
/** Things under the tab each is in, in the tabs' order. */
export const byTab = (entries: Entry[]) => TABS.map(({ value, label, as }) => ({ label, as, entries: entries.filter((e) => KINDS[e.kind] === value) })).filter((tab) => tab.entries.length);
/** Things found, in the order they were, apart only by how they are drawn: the best match's are first. */
export function byShape(entries: Entry[]): { as: Shape; entries: Entry[] }[] {
  const parts = new Map<Shape, Entry[]>();
  for (const e of entries) {
    const { as } = TABS.find((t) => t.value === KINDS[e.kind])!;
    parts.set(as, [...(parts.get(as) ?? []), e]);
  }
  return [...parts].map(([as, entries]) => ({ as, entries }));
}
/** Whether a filter by these kinds lets it through. */
export const ofKind = (kinds: string[], entry: Entry) => !kinds.length || kinds.includes(KINDS[entry.kind]);
/** What an address asks Library to show (main.tsx askedAt): the shell's links to the person's apps, drafts and files. */
export const ASKS: Record<string, Filter> = { apps: { kind: [KINDS.app] }, drafts: { kind: [KINDS.draft] }, files: { kind: [KINDS.file] }, recents: { kind: [KINDS.file] } };
export const ROLES = { owner: "Owner", editor: "Can edit", viewer: "Can view" };
const SHARING = { none: "Only you", people: "Shared with people", link: "Shared by link", web: "Open to the web" };
const SIZES = ["Under 10 KB", "10 to 100 KB", "100 KB to 1 MB", "Over 1 MB"];
const HOME = ["On Home", "Not on Home"];
const START = ["Has a start page", "No start page"];
const TOOLS = ["Has tools", "No tools"];

/** What a file's role is: its host's word, and the person's own on this device. */
export const roleOf = (f: IndexedFile) => f.role ?? (f.host === "device" ? "owner" : undefined);
/** How it is shared. `named`: with people and by link alone, where the web has a word of its own. */
export function sharingOf(f: IndexedFile, named = false): Choice[] {
  const link = hasLink(f);
  // One shared with nobody named and by no link is shared all the same: its host says so and no more.
  const people = (peopleIn(f)?.count ?? 0) > 1 || (!!f.role && f.role !== "owner") || (!!f.shared && !link);
  // Only its host's word makes it theirs alone: a cloud file its app hasn't listed says nothing of who is in it.
  const listed = f.host === "device" || f.role !== undefined;
  return say(listed && !people && !link && !f.openWeb && SHARING.none, people && SHARING.people, link && SHARING.link, !named && f.openWeb && SHARING.web);
}
/** Why nothing is known of how a file is shared: its app or its host hasn't answered, or none lists it any more. */
export const sharingUnknown = (index: FileIndex, f: IndexedFile) =>
  stateOf(index, f.host) || (f.host === "cloud" && (filesComing(index).includes(f.app.did) || silentDids(index).includes(f.app.did))) ? "Not known: its app hasn't answered" : "Not known";
/** Whose a file shared with the person is. */
const sharerOf = (f: IndexedFile) => peopleIn(f)?.people.find((p) => p.role === "owner" && !p.you)?.name;
const sizeIn = (bytes: number) => SIZES[bytes < 10 * 1024 ? 0 : bytes < 100 * 1024 ? 1 : bytes < 1024 * 1024 ? 2 : 3];

/** All there is to filter by, the same in every place, in the order it is shown. */
export function facetsOf(index: FileIndex, place: Place, query: string): Facet[] {
  const apps = listsApps(place, query);
  const ofFile = (what: (f: IndexedFile) => Choice[]) => (e: Entry) => (e.kind === "file" ? what(e.file) : []);
  const ofApp =
    <W extends Told>(what: W, choices: (now: Said[W]) => Choice[]) =>
    (e: Entry) => {
      const now = apps && e.kind === "app" ? saidOf(what, e.app) : undefined;
      return now ? choices(now) : [];
    };
  const names = (all: { name: string }[], none: string) => say(...(all.length ? all.map((one) => one.name) : [none]));
  return [
    { by: "kind", label: "Kind", order: Object.values(KINDS), of: (e) => say(KINDS[e.kind]) },
    { by: "from", label: "Source", order: Object.values(FROMS), of: (e) => (apps ? say(fromOf(e) && FROMS[fromOf(e)!]) : []) },
    { by: "author", label: "Author", of: (e) => (apps ? say(authorIn(e)) : []) },
    { by: "category", label: "Category", of: (e) => (apps ? say(categoryOf(e)) : []) },
    { by: "permissions", label: "Permissions", of: ofApp("permissions", (all) => names(all, "No permissions")) },
    { by: "connections", label: "Connections", of: ofApp("connections", (all) => names(all, "No connections")) },
    { by: "updates", label: "Updates", of: ofApp("updates", (u) => say(updateWord(u))) },
    { by: "app", label: "App", of: (e) => (e.kind === "file" || e.kind === "trashed" ? [{ value: e.file.app.did, label: e.file.app.name, icon: e.file.app.icon }] : []) },
    {
      by: "host",
      label: "Location",
      order: index.hosts.map((h) => h.id),
      of: (e) => {
        // What is in one, not the location itself.
        const host = e.kind === "folder" ? e.folder.host : "file" in e ? e.file.host : undefined;
        return host === undefined ? [] : [{ value: host, label: hostLabel(index, host) }];
      },
    },
    { by: "home", label: "Home", order: HOME, of: (e) => (e.kind === "trashed" || e.kind === "location" || e.kind === "draft" || !appsOf(index) ? [] : say(onHome(e.kind === "folder" ? e.folder : e.kind === "app" ? e.app : e.file) ? HOME[0] : HOME[1])) },
    { by: "start", label: "Start page", order: START, of: (e) => (e.kind === "app" && startsOn(e.app) !== undefined ? say(START[startsOn(e.app) ? 0 : 1]) : []) },
    { by: "tools", label: "Tools", order: TOOLS, of: (e) => (e.kind === "app" && typeof toolCount(e.app) === "number" ? say(TOOLS[toolCount(e.app) ? 0 : 1]) : []) },
    // The folders listed are the person's own.
    { by: "role", label: "Role", order: Object.values(ROLES), of: (e) => (e.kind === "folder" ? say(ROLES.owner) : ofFile((f) => say(ROLES[roleOf(f)!]))(e)) },
    // By name: a file says no more of who somebody is.
    { by: "people", label: "People", of: ofFile((f) => (peopleIn(f)?.people ?? []).map(({ name, image, you }) => ({ value: name, label: you ? `${name} (you)` : name, person: { name, image } }))) },
    { by: "sharing", label: "Sharing", order: Object.values(SHARING), of: ofFile(sharingOf) },
    { by: "by", label: "Shared by", of: ofFile((f) => say(sharerOf(f))) },
    { by: "date", label: place.at === "trash" ? "Deleted" : "Opened", order: DAYS, of: (e) => (e.kind === "file" ? say(daysOf(e.file.at)) : e.kind === "trashed" ? say(daysOf(e.file.deleted)) : []) },
    { by: "size", label: "Size", order: SIZES, of: ofFile((f) => (f.size === undefined ? [] : say(sizeIn(f.size)))) },
  ];
}

export const passes = (facets: Facet[], filter: Filter, entry: Entry) =>
  facets.every(({ by, of }) => !filter[by]?.length || of(entry).some((c) => filter[by]!.includes(c.value)));

export interface Choices extends Pick<Facet, "by" | "label"> {
  choices: Choice[];
  /** Whether it tells some of what is here from the rest. */
  tells: boolean;
}
/** What there is to choose from among these. */
export function choicesIn(facets: Facet[], entries: Entry[]): Choices[] {
  return facets.map(({ by, label, of, order }) => {
    const values = new Map<string, Choice>();
    let missing = false;
    for (const entry of entries) {
      const said = of(entry);
      if (!said.length) missing = true;
      for (const choice of said) values.set(choice.value, choice);
    }
    const choices = [...values.values()];
    choices.sort((a, b) => (order ? order.indexOf(a.value) - order.indexOf(b.value) : byName(a.label, b.label)));
    return { by, label, choices, tells: choices.length > 1 || (choices.length === 1 && missing) };
  });
}

/** Whether what is shown comes from folders everywhere, so where each file is says more than what it is. */
export const gathers = (place: Place, query: string) => place.at !== "trash" && (!!query || place.at === "library");

const NEVER = "Not opened on this device";
const DAYS = ["Today", "Previous 7 days", "Previous 30 days", "Earlier", NEVER];
/** The days a date is in, by the calendar. No "Yesterday": ago() counts hours, and would say it of another day at times. */
function daysOf(at: number | undefined): string {
  if (at === undefined) return NEVER;
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400_000);
  return DAYS[days <= 0 ? 0 : days <= 7 ? 1 : days <= 30 ? 2 : 3]!;
}

/** Things in order of `by`, in the groups it makes, each with its name: the kinds, or the days. Any other order has none. Files alone are of one kind, so theirs are the apps they are of. */
export function groupsOf(index: FileIndex, entries: Entry[], by: SortBy): { label?: string; entries: Entry[] }[] {
  if (by !== "kind" && by !== "date" && by !== "from") return [{ entries }];
  const groups = new Map<string, Entry[]>();
  const mixed = mixes(entries);
  for (const entry of entries) {
    const at = amountOf(index, entry, "date");
    const label = by === "from" ? (fromOf(entry) ? FROMS[fromOf(entry)!] : entry.kind === "app" ? "Not known" : KINDS[entry.kind]) : by === "date" ? (at === undefined ? "No date" : daysOf(at)) : mixed || !("file" in entry) ? KINDS[entry.kind] : entry.file.app.name;
    const group = groups.get(label);
    if (group) group.push(entry);
    else groups.set(label, [entry]);
  }
  // One kind of thing alone needs no name over it.
  if (groups.size === 1 && by === "kind" && mixed) return [{ entries }];
  return [...groups].map(([label, entries]) => ({ label, entries }));
}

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
/** Why these can't move at once (sharedTargets), in a few words. */
export function movesNot(index: FileIndex, entries: Entry[]): string {
  if (entries.some((e) => e.kind !== "file" && e.kind !== "folder")) return "Only files and folders can move";
  const fixed = entries.find((e) => e.kind === "file" && !canMove(index, e.file));
  return fixed ? `${fixed.name} can't be moved` : "These are in different locations";
}

/** Where several things may all move to: files and folders of one host, each the person's to move. Undefined where they can't. */
export function sharedTargets(index: FileIndex, entries: Entry[]): { host: string; targets: ReturnType<typeof moveTargets> } | undefined {
  const hosts = new Set<string>();
  for (const e of entries) {
    if (e.kind === "folder") hosts.add(e.folder.host);
    else if (e.kind === "file" && canMove(index, e.file)) hosts.add(e.file.host);
    else return undefined;
  }
  const [host, ...others] = hosts;
  if (!host || others.length) return undefined;
  // Never into one of the folders that move, or under it.
  const under = entries.flatMap((e) => (e.kind === "folder" ? [new Set(moveTargets(index, host, e.folder.id).map((t) => t.value))] : []));
  return { host, targets: moveTargets(index, host).filter((t) => under.every((ok) => ok.has(t.value))) };
}

/** What goes when `entries` move to a folder of their host: a folder takes what is in it along, and nothing goes into a folder that moves, or under it. */
export function going<T extends { kind: "file" | "folder"; key: string }>(index: FileIndex, things: T[], host: string, into: string): T[] {
  const folders = new Set(things.flatMap((t) => (t.kind === "folder" ? [t.key] : [])));
  const within = (folder: string) => pathTo(index, host, folder).some((d) => folders.has(d.id));
  if (within(into)) return [];
  return things.filter((t) => {
    const file = t.kind === "file" ? index.files.find((f) => f.key === t.key) : undefined;
    return !within((file ? folderOf(index, file) : index.folders.find((d) => d.host === host && d.id === t.key)?.parent) ?? "");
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
export const moveTargets = (index: FileIndex, host: string, except?: string): { value: string; label: string; folder?: IndexedFolder }[] =>
  targetsOn(index, host, except).map((t) => ({ value: t.id, label: t.path.length ? t.path.join(" › ") : hostLabel(index, host), folder: index.folders.find((d) => d.host === host && d.id === t.id) }));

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
export interface Person {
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

/** Who a thing is by: an app's publisher, as Alto checked it, else whose it is. Undefined where that isn't known, and for a location, which nobody made. */
export function authorOf(index: FileIndex, entry: Entry): string | undefined {
  if (entry.kind === "location") return;
  if (entry.kind === "app") return entry.app.by;
  if (entry.kind === "draft") return "by you";
  const file = entry.kind === "file" ? entry.file : undefined;
  const owner = file && peopleIn(file)?.people.find((p) => p.role === "owner")?.name;
  if (owner) return `by ${owner}`;
  // The folders listed, and what is in Trash, are the person's own.
  const role = file ? roleOf(file) : "owner";
  if (role !== "owner") return role && "shared with you";
  // On this device they go by the Alto cloud's name.
  const host = entry.kind === "folder" ? entry.folder.host : entry.file.host;
  return `by ${accountOn(index, host === "device" ? "cloud" : host)?.name ?? "you"}`;
}

/** The name of the host a file, a folder or what is in Trash is on. Undefined for what is on none, and for a host itself. */
export const hostOf = (index: FileIndex, entry: Entry): string | undefined =>
  entry.kind === "folder" ? hostLabel(index, entry.folder.host) : entry.kind === "file" || entry.kind === "trashed" ? hostLabel(index, entry.file.host) : undefined;

/** How many things a folder holds. */
export function countIn(index: FileIndex, d: IndexedFolder): number {
  return count(index, folderId(d.host, d.id));
}

export const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
