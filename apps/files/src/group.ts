// What the Files app shows, from alto.files.all(): the hosts (this device first, then the Alto cloud and each
// saved host, in the shell's order; empty ones too, so the user sees every place their data could be), and in a
// host, one folder's folders and files. The files are the host's: their names and folders are what the host keeps.
import type { FileIndex, IndexedFile, IndexedFolder } from "@alto-os/sdk";
import { ago } from "alto-ui/ago";
import { shownEnding } from "alto-ui/file-kinds";
import { findByName } from "alto-ui/find";
import { byName, fileOrder, folderOf, formatSize, moveTargets as targetsOn, pathTo, sharedHow } from "alto-ui/files";

interface HostTile {
  id: string;
  label: string;
  count: number;
  size?: number;
  trash: boolean;
  short: boolean;
}

const total = (files: IndexedFile[]) =>
  files.some((f) => f.size !== undefined) ? files.reduce((n, f) => n + (f.size ?? 0), 0) : undefined;

export function hostTiles(index: FileIndex): HostTile[] {
  return index.hosts.map((h) => {
    const mine = index.files.filter((f) => f.host === h.id);
    const size = total(mine);
    return { id: h.id, label: h.label, count: mine.length, ...(size !== undefined ? { size } : {}), trash: !!h.trash, short: isShort(index, h.id) };
  });
}

/** Whether the shell couldn't list all of a host's files: it marks the host, or names the cloud's apps that didn't answer (in no SDK type yet). */
const isShort = (index: FileIndex & { silentDids?: string[] }, host: string) =>
  index.hosts.some((h) => h.id === host && (h as { state?: string }).state === "unreachable") || (host === "cloud" && !!index.silentDids?.length);

/** What to say when files on a host, or on any without `host`, couldn't be listed. */
export function unlisted(index: FileIndex, host?: string): string | undefined {
  const labels = index.hosts.filter((h) => (!host || h.id === host) && isShort(index, h.id)).map((h) => h.label);
  return labels.length ? `Couldn't list all the files on ${new Intl.ListFormat("en").format(labels)}.` : undefined;
}

export type SortBy = "name" | "date";


/**
 * A folder's contents on a host ("" for the top): its folders, then its files, each sorted. A file whose folder the
 * host doesn't list (someone else's, shared with the user) is at the top.
 */
export function itemsIn(index: FileIndex, host: string, folder: string, sort: SortBy = "name"): { folders: IndexedFolder[]; files: IndexedFile[] } {
  const folders = index.folders.filter((f) => f.host === host && f.parent === folder).sort((a, b) => byName(a.name, b.name));
  const files = index.files
    .filter((f) => f.host === host && folderOf(index, f) === folder)
    .sort(fileOrder(sort));
  return { folders, files };
}

/**
 * Search: the files on every host whose name has `query` in it (alto-ui/find; its name as it
 * shows, with its app's extension, counts too), best match first, then in the user's order; each with where it is, its host and folders
 * ("Alto cloud › Work › Plans"), so two of one name are told apart.
 */
export function fileSearch(index: FileIndex, sort: SortBy) {
  const files = [...index.files].sort(fileOrder(sort));
  return (query: string) => findByName(files, query, (f) => f.title, (f) => shownEnding(f.app, f.title)).map((file) => ({
    file,
    // A folder the host doesn't list (someone else's file, shared with the user) is the top, as itemsIn has it.
    place: [file.hostLabel, ...pathTo(index, file.host, file.folder ?? "").map((p) => p.name)].join(" › "),
  }));
}


/** Where something on a host may move to (alto-ui/files moveTargets): "Top level", then each folder by its path. */
export const moveTargets = (index: FileIndex, host: string, except?: string): { id: string; path: string }[] =>
  targetsOn(index, host, except).map((t) => ({ id: t.id, path: t.path.length ? t.path.join(" / ") : "Top level" }));

/** A file's line under its name in the grid: how it's shared, its size and when it was opened. */
export function fileMeta(f: IndexedFile): string {
  return [sharedHow(f), f.openWeb && "open to the web", f.size !== undefined && formatSize(f.size), f.at !== undefined && `opened ${ago(f.at)}`, f.install && "app not on this device"]
    .filter(Boolean)
    .join(" · ");
}

/** A host's line: how many files, and their size when known. */
export function hostMeta(h: Pick<HostTile, "count" | "size">): string {
  return [`${h.count} ${h.count === 1 ? "file" : "files"}`, h.size !== undefined && formatSize(h.size)].filter(Boolean).join(" · ");
}
