// The person's files as an app that lists them reads them (alto.files.all(): the Files app, Browse): the one copy of
// the rules both follow, so their lists and menus can't drift apart. A file's name and folder are what its host keeps.
import type { FileIndex, IndexedFile, IndexedFolder } from "@alto-os/sdk";

/** Names in the order people read them: numbers by value ("2" before "10"), case and accents not counting. */
export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Files by name, or from the newest, where two that tie go by name. (Browse orders folders and apps with them, its own way.) */
export const fileOrder = (sort: "name" | "date") => (a: IndexedFile, b: IndexedFile) =>
  (sort === "date" ? (b.at ?? 0) - (a.at ?? 0) : 0) || byName(a.title, b.title) || a.key.localeCompare(b.key);

/** The folder a file is in on its host. One the host doesn't list (someone else's, shared with the person) is the top (""). */
export const folderOf = (index: FileIndex, f: IndexedFile) => (f.folder && index.folders.some((d) => d.host === f.host && d.id === f.folder) ? f.folder : "");

/** The folders from the top of a host down to `folder`. */
export function pathTo(index: FileIndex, host: string, folder: string): IndexedFolder[] {
  const out: IndexedFolder[] = [];
  const seen = new Set<string>();
  for (let at = folder; at && !seen.has(at); ) {
    seen.add(at);
    const d = index.folders.find((x) => x.host === host && x.id === at);
    if (!d) break;
    out.unshift(d);
    at = d.parent;
  }
  return out;
}

/**
 * Where something on a host may move to: the top (`path` empty) and every folder, by the names from the top down to it,
 * but never `except` or a folder in it. The top first, then by path. Each app words the top and joins the names its way.
 */
export function moveTargets(index: FileIndex, host: string, except?: string): { id: string; path: string[] }[] {
  const out: { id: string; path: string[] }[] = [{ id: "", path: [] }];
  for (const d of index.folders.filter((x) => x.host === host)) {
    const path = pathTo(index, host, d.id);
    if (except && path.some((p) => p.id === except)) continue;
    out.push({ id: d.id, path: path.map((p) => p.name) });
  }
  const byPath = (a: string[], b: string[]): number => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = byName(a[i]!, b[i]!);
      if (c) return c;
    }
    return a.length - b.length;
  };
  return out.sort((a, b) => byPath(a.path, b.path));
}

/**
 * Whether the person may rename, move and share a file here: its owner, on a host that keeps names, and not a file of
 * an app missing from this device. The shell holds the same rule (it refuses the rest); the menus follow it here.
 */
export const ownsFile = (index: FileIndex, f: IndexedFile) => f.role === "owner" && !f.install && !!index.hosts.find((h) => h.id === f.host)?.folders;

/** A size in bytes, as people read it: "512 B", "3.4 KB", "1.2 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** How a file is shared or stored, beyond its host ("shared with you"), or "" when its host is all there is to say. */
export function sharedHow(f: IndexedFile): string {
  return f.location.startsWith(`${f.hostLabel} · `) ? f.location.slice(f.hostLabel.length + 3) : f.location === f.hostLabel ? "" : f.location;
}

/** Whether a file is a draft, in no folder until it is saved: the shell's `draft`, which no SDK type names yet. */
export const isDraft = (f: IndexedFile): boolean => (f as { draft?: true }).draft === true;

/** Whether the person may move a file: theirs, with a folder there to go to. A draft can go to the top too: moving it saves it. */
export const canMove = (index: FileIndex, f: IndexedFile): boolean => ownsFile(index, f) && (isDraft(f) || index.folders.some((d) => d.host === f.host));

/**
 * Whether a drop of a dragged file or folder on `folder` of `host` moves it: not where it is already, nor a folder on
 * itself. A draft let go where it was dragged from stays a draft; saving it at the top is Move to…'s, which asks.
 */
export function dropMoves(index: FileIndex, dragged: { kind: "file" | "folder"; key: string }, host: string, folder: string): boolean {
  if (dragged.kind === "folder") return dragged.key !== folder && index.folders.find((d) => d.host === host && d.id === dragged.key)?.parent !== folder;
  const f = index.files.find((x) => x.key === dragged.key);
  return !f || f.host !== host || folderOf(index, f) !== folder;
}

/** What a file is, in a list: its app, and whether it is a draft. */
export const fileKind = (f: IndexedFile): string => (isDraft(f) ? `${f.app.name} draft` : f.app.name);

/** Days until a file in Trash goes for good, at least 0. */
export const daysLeft = (purgeAt: number) => Math.max(0, Math.ceil((purgeAt - Date.now()) / 86400_000));
