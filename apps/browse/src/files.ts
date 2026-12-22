// What Browse shows, from alto.files.all(): the places in its sidebar (Recents, Applications, Home, Files,
// Shared, Trash, and each host), and what is in one of them. The files are their hosts': a name and a folder are what the host keeps. Never a file's data.
import type { FileIndex, IndexedFile, IndexedFolder, TrashedFile } from "@alto-os/sdk";
import { findByName } from "alto-ui/find";
import { byName, fileOrder, folderOf, moveTargets as targetsOn, pathTo, sharedHow, type FileSort } from "alto-ui/files";

/** Where the pane is: one of the sidebar's lists, or a folder on a host ("" is the host's top). Home is what is on Alto's Home, and Files every host's top as one. */
export type Place = { at: "recents" } | { at: "apps" } | { at: "home" } | { at: "files" } | { at: "shared" } | { at: "trash" } | { at: "folder"; host: string; folder: string };
export type SortBy = FileSort;

/** An app on this device (the shell's `apps`, in no SDK type yet). */
export interface ListedApp {
  /** What alto.files.openInApp() opens it by. */
  key: string;
  did: string;
  name: string;
  icon?: string;
  description?: string;
  version?: string;
  added: number;
  onHome?: true;
}
/** The apps here. Undefined from an older shell, which says neither them nor what is on Home. */
export const appsOf = (index: FileIndex) => (index as { apps?: ListedApp[] }).apps;
/** Whether the person has the App Store (the shell's `store`, in no SDK type yet). */
export const hasStore = (index: FileIndex) => (index as { store?: true }).store === true;
/** Whether the shell says a thing is on Home (its `onHome`, in no SDK type yet). */
const onHome = (thing: object) => (thing as { onHome?: true }).onHome === true;

/** One thing in the pane. Its id is its place in the selection. */
export type Entry =
  | { id: string; kind: "folder"; name: string; folder: IndexedFolder }
  | { id: string; kind: "app"; name: string; app: ListedApp }
  | { id: string; kind: "file"; name: string; file: IndexedFile }
  | { id: string; kind: "trashed"; name: string; file: TrashedFile };

export const samePlace = (a: Place, b: Place) => a.at === b.at && (a.at !== "folder" || (b.at === "folder" && a.host === b.host && a.folder === b.folder));


/** A folder's id in the selection. */
export const folderId = (host: string, id: string) => `folder:${host}:${id}`;
const folderEntry = (folder: IndexedFolder): Entry => ({ id: folderId(folder.host, folder.id), kind: "folder", name: folder.name, folder });
/**
 * What the shell says of a host whose files aren't all in the index: it is still being asked ("loading"), or it couldn't
 * be. Undefined for one that answered, and from a shell that says nothing of it (it waits for every host).
 */
export const stateOf = (index: FileIndex, host: string) => (index.hosts.find((h) => h.id === host) as { state?: "loading" | "unreachable" } | undefined)?.state;
export const hostsThat = (index: FileIndex, state: "loading" | "unreachable") => index.hosts.filter((h) => stateOf(index, h.id) === state);

/** The same for what a place, or a search, shows: a folder's host alone, else every host. Recents are this device's own. */
export const missingFrom = (index: FileIndex, place: Place, query: string, state: "loading" | "unreachable") =>
  hostsThat(index, state).filter((h) => !!query || (place.at === "folder" ? h.id === place.host : place.at === "trash" ? h.id === "cloud" : place.at === "shared" || place.at === "home" || place.at === "files"));

/** The ones of these being asked with nothing of theirs here yet. One asked again keeps its files till it answers (keepingWhile). */
export const awaited = (index: FileIndex, place: Place, query: string) =>
  missingFrom(index, place, query, "loading").filter((h) => ![...index.files, ...index.folders].some((x) => x.host === h.id));

/** `next`, with what was listed before (`was`) of the hosts still being asked again: their files stay until they answer. */
export function keepingWhile(next: FileIndex, was: FileIndex | undefined): FileIndex {
  const asked = new Set(hostsThat(next, "loading").map((h) => h.id));
  if (!was || !asked.size) return next;
  const files = was.files.filter((f) => asked.has(f.host));
  const kept = new Set(files.map((f) => f.key));
  return { ...next, files: [...next.files.filter((f) => !kept.has(f.key)), ...files], folders: [...next.folders.filter((d) => !asked.has(d.host)), ...was.folders.filter((d) => asked.has(d.host))] };
}

const fileEntry = (file: IndexedFile): Entry => ({ id: `file:${file.key}`, kind: "file", name: file.title, file });
const appEntry = (app: ListedApp): Entry => ({ id: app.key, kind: "app", name: app.name, app });
const appEntries = (index: FileIndex) => [...(appsOf(index) ?? [])].sort((a, b) => byName(a.name, b.name)).map(appEntry);
/** How many files an app has. */
export const filesOf = (index: FileIndex, app: ListedApp) => index.files.filter((f) => f.app.did === app.did).length;

/** Folders by name, then apps, then files in the order chosen. */
const inOrder = (folders: IndexedFolder[], files: IndexedFile[], sort: SortBy, apps: Entry[] = []): Entry[] => [
  ...[...folders].sort((a, b) => byName(a.name, b.name)).map(folderEntry),
  ...apps,
  ...[...files].sort(fileOrder(sort)).map(fileEntry),
];

/** A folder's folders, then its files. */
export const folderEntries = (index: FileIndex, host: string, folder: string, sort: SortBy): Entry[] =>
  inOrder(index.folders.filter((d) => d.host === host && d.parent === folder), index.files.filter((f) => f.host === host && folderOf(index, f) === folder), sort);

/** What a place holds. Recents are the last 50 opened here, newest first, whatever the order chosen. */
export function entriesIn(index: FileIndex, trash: TrashedFile[], place: Place, sort: SortBy): Entry[] {
  if (place.at === "folder") return folderEntries(index, place.host, place.folder, sort);
  if (place.at === "apps") return appEntries(index);
  if (place.at === "home") return inOrder(index.folders.filter(onHome), index.files.filter(onHome), sort, appEntries(index).filter((e) => e.kind === "app" && onHome(e.app)));
  if (place.at === "files") return inOrder(index.folders.filter((d) => !d.parent), index.files.filter((f) => !folderOf(index, f)), sort);
  if (place.at === "trash") return [...trash].sort((a, b) => b.deleted - a.deleted).map((file) => ({ id: `trash:${file.key}`, kind: "trashed", name: file.title, file }));
  if (place.at === "recents") return index.files.filter((f) => f.at !== undefined).sort(fileOrder("date")).slice(0, 50).map(fileEntry);
  return index.files.filter((f) => f.shared).sort(fileOrder(sort)).map(fileEntry);
}

/** The one order a place has, whatever the order chosen: Recents and Trash are newest first, Applications by name. */
export const orderOf = (place: Place, query: string): SortBy | undefined => (query ? undefined : place.at === "recents" || place.at === "trash" ? "date" : place.at === "apps" ? "name" : undefined);

/** Whether what is shown comes from folders everywhere, so where each file is says more than what it is. */
export const gathers = (place: Place, query: string) => !!query || place.at === "recents" || place.at === "shared";

/** The days a date is in, by the calendar. No "Yesterday": ago() counts hours, and would say it of another day at times. */
function daysOf(at: number | undefined): string {
  if (at === undefined) return "Not opened on this device";
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400_000);
  return days <= 0 ? "Today" : days <= 7 ? "Previous 7 days" : days <= 30 ? "Previous 30 days" : "Earlier";
}

/** Things in order of `order`, in the groups it makes: days, or kinds, the folders and the apps before them. A name and a size make none. */
export function groupsOf(entries: Entry[], order: SortBy): { label?: string; entries: Entry[] }[] {
  if (order === "name" || order === "size") return [{ entries }];
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const label = entry.kind === "folder" ? "Folders" : entry.kind === "app" ? "Applications" : order === "kind" ? entry.file.app.name : daysOf(entry.kind === "trashed" ? entry.file.deleted : entry.file.at);
    const group = groups.get(label);
    if (group) group.push(entry);
    else groups.set(label, [entry]);
  }
  return [...groups].map(([label, entries]) => ({ label, entries }));
}

/** Search: the apps here and the files on every host whose name has `query` in it, best match first. Names only. */
export const findEntries = (index: FileIndex, query: string, sort: SortBy): Entry[] => findByName([...appEntries(index), ...inOrder([], index.files, sort)], query, (e) => e.name);


export const hostLabel = (index: FileIndex, host: string) => index.hosts.find((h) => h.id === host)?.label ?? host;

/** The folder, app or file with this id, wherever it is. */
export const entryOf = (index: FileIndex, id: string): Entry | undefined => {
  const folder = index.folders.find((d) => folderId(d.host, d.id) === id);
  const file = index.files.find((f) => fileEntry(f).id === id);
  return folder ? folderEntry(folder) : file ? fileEntry(file) : appEntries(index).find((e) => e.id === id);
};

const NAMES = { recents: "Recents", apps: "Applications", home: "Home", files: "Files", shared: "Shared", trash: "Trash" };
/** A place's name: the folder's, or its host's at the top. */
export function placeName(index: FileIndex | undefined, place: Place): string {
  if (place.at !== "folder") return NAMES[place.at];
  if (!index) return "";
  return place.folder ? (index.folders.find((d) => d.host === place.host && d.id === place.folder)?.name ?? "") : hostLabel(index, place.host);
}

/** The folder a file is shown in. */
export const placeOf = (index: FileIndex, f: IndexedFile): Place => ({ at: "folder", host: f.host, folder: folderOf(index, f) });

/** Where a file is, as a path of names: "Alto cloud › Work › Plans". */
export const whereIs = (index: FileIndex, host: string, folder: string) => [hostLabel(index, host), ...pathTo(index, host, folder).map((d) => d.name)].join(" › ");
export const whereFile = (index: FileIndex, f: IndexedFile) => whereIs(index, f.host, folderOf(index, f));

/** A place that went away (its host signed out, its folder deleted), or that an older shell doesn't list: the nearest one still there. A host still being asked may have it yet. */
export function nearest(index: FileIndex, place: Place): Place {
  if ((place.at === "apps" || place.at === "home") && !appsOf(index)) return { at: "recents" };
  if (place.at !== "folder") return place;
  if (!index.hosts.some((h) => h.id === place.host)) return { at: "recents" };
  return place.folder && stateOf(index, place.host) !== "loading" && !index.folders.some((d) => d.host === place.host && d.id === place.folder) ? { ...place, folder: "" } : place;
}


/** Where something on a host may move to (alto-ui/files moveTargets): its top by the host's name, a folder by its path. */
export const moveTargets = (index: FileIndex, host: string, except?: string): { value: string; label: string }[] =>
  targetsOn(index, host, except).map((t) => ({ value: t.id, label: t.path.length ? t.path.join(" › ") : hostLabel(index, host) }));

const BY_LINK = "shared by link";
/** Whether a link opens the file for whoever has it: one shared by link alone, or the person's own with a share link that works now (the shell's `link`, in no SDK type yet). */
export const hasLink = (f: IndexedFile): boolean => sharedHow(f) === BY_LINK || (f as { link?: true }).link === true;

/** The address to show the file live at (alto.embedFile), when its app lets other apps show its files (the shell's `embeds`, in no SDK type yet). */
export const liveUrl = (f: IndexedFile): string | undefined => ((f as { embeds?: true }).embeds ? f.url : undefined);

/** How a file is shared or stored, beyond its host: "shared with you", or nothing. */
export function sharing(f: IndexedFile): string {
  return [sharedHow(f) || (hasLink(f) && BY_LINK), f.openWeb && "open to the web"].filter(Boolean).join(", ");
}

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

/** How many things a folder holds. */
export function countIn(index: FileIndex, d: IndexedFolder): number {
  return index.folders.filter((x) => x.host === d.host && x.parent === d.id).length + index.files.filter((f) => f.host === d.host && f.folder === d.id).length;
}

export const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
