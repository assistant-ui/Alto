// What the Files app shows, from appos.files.all(): the hosts (this device first, then the appOS cloud and each
// saved host, in the shell's order; empty ones too, so the user sees every place their data could be), and in a
// host, one folder's folders and files. The files are the host's: their names and folders are what the host keeps.
import type { FileIndex, IndexedFile, IndexedFolder } from "@assistant-ui/appos";

export interface HostTile {
  id: string;
  label: string;
  count: number;
  size?: number;
  folders: boolean;
  trash: boolean;
}

const total = (files: IndexedFile[]) =>
  files.some((f) => f.size !== undefined) ? files.reduce((n, f) => n + (f.size ?? 0), 0) : undefined;

export function hostTiles(index: FileIndex): HostTile[] {
  const hosts = [...index.hosts];
  for (const f of index.files) if (!hosts.some((h) => h.id === f.host)) hosts.push({ id: f.host, label: f.hostLabel });
  return hosts.map((h) => {
    const mine = index.files.filter((f) => f.host === h.id);
    const size = total(mine);
    return { id: h.id, label: h.label, count: mine.length, ...(size !== undefined ? { size } : {}), folders: !!h.folders, trash: !!h.trash };
  });
}

export type SortBy = "name" | "date";

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * A folder's contents on a host ("" for the top): its folders, then its files, each sorted. A file whose folder the
 * host doesn't list (someone else's, shared with the user) is at the top.
 */
export function itemsIn(index: FileIndex, host: string, folder: string, sort: SortBy = "name"): { folders: IndexedFolder[]; files: IndexedFile[] } {
  const known = new Set(index.folders.filter((f) => f.host === host).map((f) => f.id));
  const folders = index.folders.filter((f) => f.host === host && f.parent === folder).sort((a, b) => byName(a.name, b.name));
  const files = index.files
    .filter((f) => f.host === host && (f.folder && known.has(f.folder) ? f.folder : "") === folder)
    .sort((a, b) => (sort === "date" ? (b.at ?? 0) - (a.at ?? 0) : 0) || byName(a.title, b.title) || a.key.localeCompare(b.key));
  return { folders, files };
}

/** The folders from the top of a host down to `folder`. */
export function pathTo(index: FileIndex, host: string, folder: string): IndexedFolder[] {
  const out: IndexedFolder[] = [];
  const seen = new Set<string>();
  for (let at = folder; at && !seen.has(at); ) {
    seen.add(at);
    const f = index.folders.find((x) => x.host === host && x.id === at);
    if (!f) break;
    out.unshift(f);
    at = f.parent;
  }
  return out;
}

/** Where something on a host may move to: the top and every folder by its path, but never `except` or a folder in it. */
export function moveTargets(index: FileIndex, host: string, except?: string): { id: string; path: string }[] {
  const out = [{ id: "", path: "Top level" }];
  for (const f of index.folders.filter((x) => x.host === host)) {
    const path = pathTo(index, host, f.id);
    if (except && path.some((p) => p.id === except)) continue;
    out.push({ id: f.id, path: path.map((p) => p.name).join(" / ") });
  }
  return out.sort((a, b) => (a.id === "" ? -1 : b.id === "" ? 1 : byName(a.path, b.path)));
}

/** Whether the user may rename, move and share a file here: its owner, on a host that keeps names. */
export const ownsFile = (index: FileIndex, f: IndexedFile) => f.role === "owner" && !f.install && !!index.hosts.find((h) => h.id === f.host)?.folders;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** How long ago, tersely: "now", "5m", "3h", "2d", or a date. */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** How a file is shared or stored, beyond its host (the host is the view it's in). */
export function where(f: IndexedFile): string {
  return f.location.startsWith(`${f.hostLabel} · `) ? f.location.slice(f.hostLabel.length + 3) : f.location === f.hostLabel ? "" : f.location;
}

/** A file's line under its name in the grid: how it's shared, its size and when it was opened. */
export function fileMeta(f: IndexedFile, now = Date.now()): string {
  return [where(f), f.openWeb && "open to the web", f.size !== undefined && formatSize(f.size), f.at !== undefined && `opened ${ago(f.at, now)}`, f.install && "app not on this device"]
    .filter(Boolean)
    .join(" · ");
}

/** A host's line: how many files, and their size when known. */
export function hostMeta(h: Pick<HostTile, "count" | "size">): string {
  return [`${h.count} ${h.count === 1 ? "file" : "files"}`, h.size !== undefined && formatSize(h.size)].filter(Boolean).join(" · ");
}

/** Days until a file in Trash goes for good, at least 0. */
export const daysLeft = (purgeAt: number, now = Date.now()) => Math.max(0, Math.ceil((purgeAt - now) / 86400_000));
