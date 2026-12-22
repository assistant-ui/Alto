// What Browse shows, from alto.files.all(): the places in its sidebar (Recents, Shared, Trash, and each host), and what
// is in one of them. The files are their hosts': a name and a folder are what the host keeps. Never a file's data.
import type { FileIndex, IndexedFile, IndexedFolder, TrashedFile } from "@alto-os/sdk";
import { findByName } from "alto-ui/find";
import { byName, fileOrder, folderOf, moveTargets as targetsOn, pathTo, sharedHow, type FileSort } from "alto-ui/files";

/** Where the pane is: one of the sidebar's lists, or a folder on a host ("" is the host's top). */
export type Place = { at: "recents" } | { at: "shared" } | { at: "trash" } | { at: "folder"; host: string; folder: string };
export type SortBy = FileSort;

/** One thing in the pane. Its id is its place in the selection. */
export type Entry =
  | { id: string; kind: "folder"; name: string; folder: IndexedFolder }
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
  hostsThat(index, state).filter((h) => !!query || (place.at === "folder" ? h.id === place.host : place.at === "trash" ? h.id === "cloud" : place.at === "shared"));

/** `next`, with what was listed before (`was`) of the hosts still being asked again: their files stay until they answer. */
export function keepingWhile(next: FileIndex, was: FileIndex | undefined): FileIndex {
  const asked = new Set(hostsThat(next, "loading").map((h) => h.id));
  if (!was || !asked.size) return next;
  const files = was.files.filter((f) => asked.has(f.host));
  const kept = new Set(files.map((f) => f.key));
  return { ...next, files: [...next.files.filter((f) => !kept.has(f.key)), ...files], folders: [...next.folders.filter((d) => !asked.has(d.host)), ...was.folders.filter((d) => asked.has(d.host))] };
}

const fileEntry = (file: IndexedFile): Entry => ({ id: `file:${file.key}`, kind: "file", name: file.title, file });


/** A folder's folders, then its files. */
export function folderEntries(index: FileIndex, host: string, folder: string, sort: SortBy): Entry[] {
  const folders = index.folders.filter((d) => d.host === host && d.parent === folder).sort((a, b) => byName(a.name, b.name));
  const files = index.files.filter((f) => f.host === host && folderOf(index, f) === folder).sort(fileOrder(sort));
  return [...folders.map(folderEntry), ...files.map(fileEntry)];
}

/** What a place holds. Recents are the last 50 opened here, newest first, whatever the order chosen. */
export function entriesIn(index: FileIndex, trash: TrashedFile[], place: Place, sort: SortBy): Entry[] {
  if (place.at === "folder") return folderEntries(index, place.host, place.folder, sort);
  if (place.at === "trash") return [...trash].sort((a, b) => b.deleted - a.deleted).map((file) => ({ id: `trash:${file.key}`, kind: "trashed", name: file.title, file }));
  if (place.at === "recents") return index.files.filter((f) => f.at !== undefined).sort(fileOrder("date")).slice(0, 50).map(fileEntry);
  return index.files.filter((f) => f.shared).sort(fileOrder(sort)).map(fileEntry);
}

/** Search: the files on every host whose name has `query` in it, best match first. Names only. */
export const findEntries = (index: FileIndex, query: string, sort: SortBy): Entry[] => findByName([...index.files].sort(fileOrder(sort)), query, (f) => f.title).map(fileEntry);


export const hostLabel = (index: FileIndex, host: string) => index.hosts.find((h) => h.id === host)?.label ?? host;

/** The folder or file with this id, wherever it is. */
export const entryOf = (index: FileIndex, id: string): Entry | undefined => {
  const folder = index.folders.find((d) => folderId(d.host, d.id) === id);
  const file = index.files.find((f) => fileEntry(f).id === id);
  return folder ? folderEntry(folder) : file && fileEntry(file);
};

/** A place's name: the folder's, or its host's at the top. */
export function placeName(index: FileIndex | undefined, place: Place): string {
  if (place.at !== "folder") return place.at === "recents" ? "Recents" : place.at === "shared" ? "Shared" : "Trash";
  if (!index) return "";
  return place.folder ? (index.folders.find((d) => d.host === place.host && d.id === place.folder)?.name ?? "") : hostLabel(index, place.host);
}

/** The folder a file is shown in. */
export const placeOf = (index: FileIndex, f: IndexedFile): Place => ({ at: "folder", host: f.host, folder: folderOf(index, f) });

/** Where a file is, as a path of names: "Alto cloud › Work › Plans". */
export const whereIs = (index: FileIndex, host: string, folder: string) => [hostLabel(index, host), ...pathTo(index, host, folder).map((d) => d.name)].join(" › ");
export const whereFile = (index: FileIndex, f: IndexedFile) => whereIs(index, f.host, folderOf(index, f));

/** A place that went away (its host signed out, its folder deleted): the nearest one still there. A host still being asked may have it yet. */
export function nearest(index: FileIndex, place: Place): Place {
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
