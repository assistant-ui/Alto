// What Browse shows, from alto.files.all(): the places in its sidebar (Library, Recents, Applications, Home,
// Files, Shared, Trash, and each host), and what is in one of them. The files are their hosts': a name and a folder are what the host keeps. Never a file's data.
import { alto, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "@alto-os/sdk";
import { findByName } from "alto-ui/find";
import { byName, canMove, folderOf, moveTargets as targetsOn, pathTo, sharedHow } from "alto-ui/files";

/** Where the pane is: one of the sidebar's lists, or a folder on a host ("" is the host's top). Library is everything, Home what is on Alto's Home, and Files every host's top as one. */
export type Place = { at: "library" } | { at: "recents" } | { at: "apps" } | { at: "home" } | { at: "files" } | { at: "shared" } | { at: "trash" } | { at: "folder"; host: string; folder: string };
export type FolderPlace = Extract<Place, { at: "folder" }>;
export type SortBy = "name" | "kind" | "size" | "date";
/** What things are in order of. Sizes and dates run from the largest and the newest; `back`: the other way. */
export interface Order {
  by: SortBy;
  back: boolean;
}

/** An app on this device (the shell's `apps`, in no SDK type yet). */
export interface ListedApp {
  /** What alto.files.openInApp() opens it by. */
  key: string;
  did: string;
  name: string;
  icon?: string;
  /** Who it is by, in Alto's words, such as "by example.com ✓". Not from an older shell. */
  by?: string;
  description?: string;
  version?: string;
  added: number;
  onHome?: true;
  /** It can be removed from here. Not from an older shell. */
  drop?: "remove";
  /** It can be forked from here. Not from an older shell. */
  forkable?: true;
}
/** The apps here. Undefined from an older shell, which says neither them nor what is on Home. */
export const appsOf = (index: FileIndex) => (index as { apps?: ListedApp[] }).apps;
/** Whether the person has the store (the shell's `store`, in no SDK type yet). */
export const hasStore = (index: FileIndex) => (index as { store?: true }).store === true;
/** Whether Alto's New app dialog opens from here (the shell's `newApp`, in no SDK type yet): an older shell has no way to it. */
export const makesApps = (index: FileIndex) => (index as { newApp?: true }).newApp === true;
/**
 * The account the person is in Alto with, and the host it is on: the Alto cloud's, else the first other host's, whose
 * name may be just that host's address. Null for a guest, undefined while the shell can't say (its `account`, in no SDK type yet).
 */
export const accountIn = (index: FileIndex) => (index as { account?: { name: string; image?: string; host?: string } | null }).account;
/** The same, where it is `host`'s. */
export const accountOn = (index: FileIndex, host: string) => {
  const account = accountIn(index);
  return account?.host === host ? account : undefined;
};
/** Whether the shell takes a file or a folder off Home for Browse (its `offHome`, in no SDK type yet). */
export const takesOffHome = (index: FileIndex) => (index as { offHome?: true }).offHome === true;
/** Whether the shell saves a copy of a file to this device (its `downloads`, in no SDK type yet). */
export const downloadsFiles = (index: FileIndex) => (index as { downloads?: true }).downloads === true;
/** What the person made a favorite, by the ids of entries, in order (the shell's `favorites`, in no SDK type yet). Undefined from an older shell, which keeps none. */
export const favoritesIn = (index: FileIndex) => (index as { favorites?: string[] }).favorites;
/** `index` with it a favorite, or not one: what is shown until the shell lists again. */
export const withFavorite = (index: FileIndex, id: string, on: boolean): FileIndex => ({ ...index, favorites: [...(favoritesIn(index) ?? []).filter((x) => x !== id), ...(on ? [id] : [])] }) as FileIndex;
/** Whether the shell opens a file in this page to use (its `opensHere`, in no SDK type yet), and not only to see (liveUrl). */
export const opensHere = (index: FileIndex) => (index as { opensHere?: true }).opensHere === true;
/** Whether the shell deletes several files, or removes several apps, after one question (its `several`, in no SDK type yet). */
const dropsSeveral = (index: FileIndex) => (index as { several?: true }).several === true;
/** Whether the shell says what tools an app's files give agents (its `tools`, in no SDK type yet). */
export const saysTools = (index: FileIndex) => (index as { tools?: true }).tools === true;
/** A tool an app's files give agents, as the shell answers it, in no SDK type yet. */
export interface AppTool {
  name: string;
  title?: string;
  description?: string;
  does?: "reads" | "destroys";
}
const toolsRead = new Map<string, AppTool[]>();
const toolsKey = (app: ListedApp) => `${app.key} ${app.version ?? ""}`;
export const toolsKnown = (app: ListedApp) => toolsRead.get(toolsKey(app));
/** The tools of an app here, but the one every app has, which only waits for its events. Read once a version. */
export async function readTools(app: ListedApp): Promise<AppTool[]> {
  const { tools } = (await alto.files.openInApp(`tools:${app.key}`)) as unknown as { tools: AppTool[] };
  const shown = tools.filter((t) => t.name !== "wait_for_events");
  toolsRead.set(toolsKey(app), shown);
  return shown;
}
/** "add_slide" as "Add slide". */
export const toolName = (t: AppTool) => t.title ?? t.name.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
/** The first sentence of what it says of itself: the rest is for agents. */
export const toolWords = (t: AppTool) => t.description?.replace(/`/g, "").split(/(?<=\.)\s|: |\s\(/)[0]!.replace(/\.$/, "");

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

/** The same for what a place, or a search, shows: a folder's host alone, else every host. Recents and the apps are this device's own. */
export const missingFrom = (index: FileIndex, place: Place, query: string, state: "loading" | "unreachable") => hostsThat(index, state).filter((h) => shows(place, query, h.id));
const shows = (place: Place, query: string, host: string) => !!query || (place.at === "folder" ? host === place.host : place.at === "trash" ? host === "cloud" : place.at !== "recents" && place.at !== "apps");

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

/** What the shell says with what is in Trash when some of it couldn't be read (on the array itself, in no SDK type yet). */
export const trashUnread = (trash: TrashedFile[]) => (trash as { sessionsUnread?: string }).sessionsUnread;

/** What to say of the files that couldn't be listed of what a place, or a search, shows. Undefined when none. */
export function unlisted(index: FileIndex, place: Place, query: string): string | undefined {
  const hosts = missingFrom(index, place, query, "unreachable").map((h) => h.label);
  const apps = shows(place, query, "cloud") && place.at !== "trash" ? silentApps(index) : undefined;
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
  return {
    ...next,
    silentDids: silent,
    ...(kept.length ? { kept } : {}),
    files: [...next.files.filter((f) => !keys.has(f.key)), ...files],
    folders: [...next.folders.filter((d) => !asked.has(d.host)), ...was.folders.filter((d) => asked.has(d.host))],
  } as FileIndex;
}

/** What came late while the person looked, by its id, and with which answer. On the index as Browse keeps it. */
const cameOf = (index: FileIndex) => (index as { came?: ReadonlyMap<string, number> }).came;
/** Whether some host, or an app's store, is still being asked for its files. */
export const isComing = (index: FileIndex) => hostsThat(index, "loading").length > 0 || filesComing(index).length > 0;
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
const appEntries = (index: FileIndex) => (appsOf(index) ?? []).map(appEntry);
/** How many files an app has. */
export const filesOf = (index: FileIndex, app: ListedApp) => index.files.filter((f) => f.app.did === app.did).length;
/** The files of an app, wherever each is, the last opened first. */
export const appFiles = (index: FileIndex, app: ListedApp) => inOrder(index, index.files.filter((f) => f.app.did === app.did).map(fileEntry), { by: "date", back: false });

/** What a folder holds. */
const folderEntries = (index: FileIndex, host: string, folder: string): Entry[] => [
  ...index.folders.filter((d) => d.host === host && d.parent === folder).map(folderEntry),
  ...index.files.filter((f) => f.host === host && folderOf(index, f) === folder).map(fileEntry),
];
export const folderInOrder = (index: FileIndex, host: string, folder: string, order: Order) => inOrder(index, folderEntries(index, host, folder), order);

/** What a place holds, in no order (inOrder). Library is every location, folder, app and file, wherever each is. Recents are the last 50 opened here. */
export function entriesIn(index: FileIndex, trash: TrashedFile[], place: Place): Entry[] {
  if (place.at === "folder") return folderEntries(index, place.host, place.folder);
  if (place.at === "library") return [...locationEntries(index), ...index.folders.map(folderEntry), ...appEntries(index), ...index.files.map(fileEntry)];
  if (place.at === "apps") return appEntries(index);
  if (place.at === "home") return [...index.folders.filter(onHome).map(folderEntry), ...(appsOf(index) ?? []).filter(onHome).map(appEntry), ...index.files.filter(onHome).map(fileEntry)];
  if (place.at === "files") return [...index.folders.filter((d) => !d.parent).map(folderEntry), ...index.files.filter((f) => !folderOf(index, f)).map(fileEntry)];
  if (place.at === "trash") return trash.map((file) => ({ id: `trash:${file.key}`, kind: "trashed", name: file.title, file }));
  if (place.at === "recents") return index.files.filter((f) => f.at !== undefined).sort((a, b) => b.at! - a.at!).slice(0, 50).map(fileEntry);
  return index.files.filter((f) => f.shared).map(fileEntry);
}

// --- Their order

/** Whether there is more among these than files. */
const mixes = (entries: Entry[]) => entries.some((e) => !("file" in e));

/** The orders to choose from in a place, or for what a search found, by the words its list has over its columns, and which way each runs. `entries`: what is shown. */
export function sortsOf(place: Place, query: string, entries: Entry[]): { value: SortBy; label: string; ways: [string, string] }[] {
  const name = { value: "name" as const, label: "Name", ways: AZ };
  const ways: [string, string] = [place.at === "library" ? "Locations first" : "Folders first", "Files first"];
  // Where there are only files, a file's kind is the app it is of.
  const kind = { value: "kind" as const, label: "Kind", ways: mixes(entries) ? ways : AZ };
  if (place.at === "apps" && !query) return [name, { value: "size", label: "Files", ways: ["Most first", "Fewest first"] }, { value: "date", label: "Added", ways: DATES }];
  if (place.at === "trash" && !query) return [name, kind, { value: "date", label: "Deleted", ways: DATES }];
  return [name, kind, { value: "size", label: "Size", ways: ["Largest first", "Smallest first"] }, { value: "date", label: "Opened", ways: DATES }];
}
const AZ: [string, string] = ["A to Z", "Z to A"];
const DATES: [string, string] = ["Newest first", "Oldest first"];

/** The places that are about what was last, so they start from the newest and keep an order of their own. */
export const isTimed = (place: Place) => place.at === "recents" || place.at === "trash";

const RANK = { location: 0, folder: 1, app: 2, file: 3, trashed: 3 };
/** What a thing's order goes by, where that is a number: its size, how much it holds, or when. Undefined when nothing says. */
function amountOf(index: FileIndex, entry: Entry, by: SortBy): number | undefined {
  if (by === "size") return "folder" in entry ? countIn(index, entry.folder) : entry.kind === "app" ? filesOf(index, entry.app) : entry.kind === "file" ? entry.file.size : undefined;
  if (by === "date") return entry.kind === "app" ? entry.app.added : entry.kind === "file" ? entry.file.at : entry.kind === "trashed" ? entry.file.deleted : undefined;
  return undefined;
}
/**
 * Things in the order chosen. By kind they are locations, folders, apps, then files; by size too, as how much a folder holds is no
 * size to a file's. What it says nothing of comes last either way, and a tie goes by name. What came late is after all of it (joining).
 */
export function inOrder(index: FileIndex, entries: Entry[], { by, back }: Order): Entry[] {
  const way = back ? -1 : 1;
  const parts = by === "kind" ? way : by === "size" ? 1 : 0;
  const came = cameOf(index);
  const late = (e: Entry) => came?.get(e.id) ?? 0;
  const kind = (e: Entry) => (by === "kind" && (e.kind === "file" || e.kind === "trashed") ? e.file.app.name : "");
  return entries
    .map((entry) => ({ entry, amount: amountOf(index, entry, by) }))
    .sort(({ entry: a, amount: x }, { entry: b, amount: y }) => {
      const amounts = x === y ? 0 : x === undefined ? 1 : y === undefined ? -1 : (y - x) * way;
      const rank = RANK[a.kind] - RANK[b.kind];
      return late(a) - late(b) || rank * parts || amounts || byName(kind(a), kind(b)) * way || byName(a.name, b.name) * (by === "name" ? way : 1) || rank || a.id.localeCompare(b.id);
    })
    .map(({ entry }) => entry);
}

// --- What a filter lets through

export type FilterBy = "kind" | "app" | "host" | "home" | "role" | "sharing" | "by" | "date" | "size";
/** What was chosen of each thing there is to filter by. One of them is enough; with nothing chosen, everything is. */
export type Filter = { [by in FilterBy]?: string[] };
export const NO_FILTER: Filter = {};
export const filters = (f: Filter) => Object.values(f).some((chosen) => chosen.length > 0);

export interface Choice {
  value: string;
  label: string;
  icon?: string;
}
/** Something to filter by. `of`: what it says of a thing, nothing where it has nothing to say. `order`: its choices', else they go by name. */
export interface Facet {
  by: FilterBy;
  label: string;
  of: (entry: Entry) => Choice[];
  order?: string[];
}
const say = (...labels: (string | false | undefined)[]): Choice[] => labels.flatMap((label) => (label ? [{ value: label, label }] : []));

const KINDS = { location: "Locations", folder: "Folders", app: "Applications", file: "Files", trashed: "Files" };
export const ROLES = { owner: "Owner", editor: "Can edit", viewer: "Can view" };
const SHARING = { none: "Only you", people: "Shared with people", link: "Shared by link", web: "Open to the web" };
const SIZES = ["Under 10 KB", "10 to 100 KB", "100 KB to 1 MB", "Over 1 MB"];
const HOME = ["On Home", "Not on Home"];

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

/** All there is to filter by, the same in every place, in the order it is shown. Only the date is another: when an app was added, or a file deleted. */
export function facetsOf(index: FileIndex, place: Place, query: string): Facet[] {
  const at = query ? "library" : place.at;
  const ofFile = (what: (f: IndexedFile) => Choice[]) => (e: Entry) => (e.kind === "file" ? what(e.file) : []);
  return [
    { by: "kind", label: "Kind", order: Object.values(KINDS), of: (e) => say(KINDS[e.kind]) },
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
    { by: "home", label: "Home", order: HOME, of: (e) => (e.kind === "trashed" || e.kind === "location" || !appsOf(index) ? [] : say(onHome(e.kind === "folder" ? e.folder : e.kind === "app" ? e.app : e.file) ? HOME[0] : HOME[1])) },
    // The folders listed are the person's own.
    { by: "role", label: "Role", order: Object.values(ROLES), of: (e) => (e.kind === "folder" ? say(ROLES.owner) : ofFile((f) => say(ROLES[roleOf(f)!]))(e)) },
    { by: "sharing", label: "Sharing", order: Object.values(SHARING), of: ofFile(sharingOf) },
    { by: "by", label: "Shared by", of: ofFile((f) => say(sharerOf(f))) },
    {
      by: "date",
      label: at === "apps" ? "Added" : at === "trash" ? "Deleted" : "Opened",
      order: DAYS,
      of: (e) => (e.kind === "file" ? say(daysOf(e.file.at)) : e.kind === "trashed" ? say(daysOf(e.file.deleted)) : e.kind === "app" && at === "apps" ? say(daysOf(e.app.added)) : []),
    },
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
    const said = entries.map(of);
    const choices = [...new Map(said.flat().map((c) => [c.value, c])).values()];
    choices.sort((a, b) => (order ? order.indexOf(a.value) - order.indexOf(b.value) : byName(a.label, b.label)));
    return { by, label, choices, tells: choices.length > 1 || (choices.length === 1 && said.some((c) => !c.length)) };
  });
}

/** Whether what is shown comes from folders everywhere, so where each file is says more than what it is. */
export const gathers = (place: Place, query: string) => !!query || place.at === "library" || place.at === "recents" || place.at === "shared";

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
  if (by !== "kind" && by !== "date") return [{ entries }];
  const groups = new Map<string, Entry[]>();
  const mixed = mixes(entries);
  for (const entry of entries) {
    const at = amountOf(index, entry, "date");
    const label = by === "date" ? (at === undefined ? "No date" : daysOf(at)) : mixed || !("file" in entry) ? KINDS[entry.kind] : entry.file.app.name;
    const group = groups.get(label);
    if (group) group.push(entry);
    else groups.set(label, [entry]);
  }
  // One kind of thing alone needs no name over it.
  if (groups.size === 1 && by === "kind" && mixed) return [{ entries }];
  return [...groups].map(([label, entries]) => ({ label, entries }));
}

/** Search: the apps here and the files on every host whose name has `query` in it, best match first. Names only. */
export const findEntries = (index: FileIndex, query: string): Entry[] => findByName([...appEntries(index), ...index.files.map(fileEntry)].sort((a, b) => byName(a.name, b.name)), query, (e) => e.name);


export const hostLabel = (index: FileIndex, host: string) => index.hosts.find((h) => h.id === host)?.label ?? host;

/** The key a file had while it was on this device alone, before Alto moved it to a host (the shell's `was`, in no SDK type yet). */
const wasKey = (f: IndexedFile) => (f as { was?: string }).was;
/** The folder, app or file with this id, wherever it is: a file by the one it had before it moved, too. */
export const entryOf = (index: FileIndex, id: string): Entry | undefined => {
  const folder = index.folders.find((d) => folderId(d.host, d.id) === id);
  const file = index.files.find((f) => fileEntry(f).id === id || (wasKey(f) && `file:${wasKey(f)}` === id));
  return folder ? folderEntry(folder) : file ? fileEntry(file) : [...locationEntries(index), ...appEntries(index)].find((e) => e.id === id);
};

const NAMES = { library: "Library", recents: "Recents", apps: "Applications", home: "Home", files: "Files", shared: "Shared", trash: "Trash" };
/** A place's name: the folder's, or its host's at the top. */
export function placeName(index: FileIndex | undefined, place: Place): string {
  if (place.at !== "folder") return NAMES[place.at];
  if (!index) return "";
  return place.folder ? (index.folders.find((d) => d.host === place.host && d.id === place.folder)?.name ?? "") : hostLabel(index, place.host);
}

/** Where a press on a thing in the sidebar goes: into a folder, else to where the thing is, with it selected. */
export const wayTo = (index: FileIndex, entry: Entry): [Place, string?] =>
  "folder" in entry ? [{ at: "folder", host: entry.folder.host, folder: entry.folder.id }] : [entry.kind === "file" ? placeOf(index, entry.file) : { at: entry.kind === "app" ? "apps" : "trash" }, entry.id];

/** Whether a thing in Trash can be opened there, to read (the shell's `opens`, in no SDK type yet): an agent session. No file can. */
export const opensInTrash = (entry: Entry): boolean => entry.kind === "trashed" && (entry.file as { opens?: true }).opens === true;

/** What takes a thing away, in the word Alto's own question has for it. Undefined for what isn't taken away here: a location, or an app with an older shell. */
export function dropWord(entry: Entry): "Delete" | "Delete forever" | "Leave" | "Remove" | undefined {
  if (entry.kind === "trashed") return "Delete forever";
  if (entry.kind === "folder") return "Delete";
  if (entry.kind === "location") return undefined;
  // Someone else's file is left. One whose app isn't here goes from this device's lists alone (the shell's `drop`, in no SDK type yet).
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

/** A place that went away (its host signed out, its folder deleted), or that an older shell doesn't list: the nearest one still there. A host still being asked may have it yet. */
export function nearest(index: FileIndex, place: Place): Place {
  if ((place.at === "apps" || place.at === "home") && !appsOf(index)) return { at: "library" };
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
  (["app", "folder", "file", "trashed", "location"] as const)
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

/** The address to show the file live at (alto.embedFile), when its app lets other apps show its files (the shell's `embeds`, in no SDK type yet). */
export const liveUrl = (f: IndexedFile): string | undefined => ((f as { embeds?: true }).embeds ? f.url : undefined);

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

/** The address of an app's DID document, where its publisher lists the keys that may sign it (the shell's swbn/identity.ts reads the same one). A did:key has none: it is its key. */
export function didDocument(did: string): string | undefined {
  if (did.startsWith("did:plc:")) return `https://plc.directory/${did}`;
  if (!did.startsWith("did:web:")) return;
  const [host, ...path] = did.slice("did:web:".length).split(":");
  return `https://${[host, ...(path.length ? path : [".well-known"]), "did.json"].join("/")}`;
}

/** How many things a folder holds. */
export function countIn(index: FileIndex, d: IndexedFolder): number {
  return folderEntries(index, d.host, d.id).length;
}

export const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
