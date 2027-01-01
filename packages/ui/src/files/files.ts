// The person's files as an app that lists them reads them (alto.files.all(): the Files app, Browse): the one copy of
// the rules both follow, so their lists and menus can't drift apart. A file's name and folder are what its host keeps.
import { plainWord } from "./file-kinds";
import type { FileIndex, IndexedFile, IndexedFolder } from "@alto-os/sdk";

const byKey = new WeakMap<readonly IndexedFile[], Map<string, IndexedFile>>();
export function fileAt(index: FileIndex, key: string) {
  let files = byKey.get(index.files);
  if (!files) {
    files = new Map();
    for (const file of index.files) if (!files.has(file.key)) files.set(file.key, file);
    byKey.set(index.files, files);
  }
  return files.get(key);
}

let compare: Intl.Collator["compare"] | undefined;
/** Names in the order people read them: numbers by value ("2" before "10"), case and accents not counting. */
export const byName = (a: string, b: string) => (compare ??= new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare)(a, b);

type Folders = { folders: readonly IndexedFolder[] };
const byHost = new WeakMap<readonly IndexedFolder[], Map<string, Map<string, IndexedFolder>>>();
function foldersOn(index: Folders, host: string) {
  let hosts = byHost.get(index.folders);
  if (!hosts) {
    hosts = new Map();
    for (const d of index.folders) {
      const folders = hosts.get(d.host) ?? new Map<string, IndexedFolder>();
      folders.set(d.id, d);
      hosts.set(d.host, folders);
    }
    byHost.set(index.folders, hosts);
  }
  return hosts.get(host);
}

export function folderAt(index: Folders, host: string, id: string) {
  return foldersOn(index, host)?.get(id);
}

/** Files by name, or from the newest, where two that tie go by name. (Browse orders folders and apps with them, its own way.) */
export const fileOrder = (sort: "name" | "date") => (a: IndexedFile, b: IndexedFile) =>
  (sort === "date" ? (b.at ?? 0) - (a.at ?? 0) : 0) || byName(a.title, b.title) || a.key.localeCompare(b.key);

/** The folder a file is in on its host. One the host doesn't list (someone else's, shared with the person) is the top (""). */
export const folderOf = (index: FileIndex, f: IndexedFile) => (f.folder && folderAt(index, f.host, f.folder) ? f.folder : "");

/** The folders from the top of a host down to `folder`. */
export function pathTo(index: Folders, host: string, folder: string): IndexedFolder[] {
  const out: IndexedFolder[] = [];
  const seen = new Set<string>();
  for (let at = folder; at && !seen.has(at); ) {
    seen.add(at);
    const d = folderAt(index, host, at);
    if (!d) break;
    out.push(d);
    at = d.parent;
  }
  return out.reverse();
}

/**
 * Where something on a host may move to: the top (`path` empty) and every folder, by the names from the top down to it,
 * but never `except` or a folder in it. The top first, then by path. Each app words the top and joins the names its way.
 */
export function moveTargets(index: Folders, host: string, except?: string | ReadonlySet<string>): { id: string; path: string[] }[] {
  const out: { id: string; path: string[] }[] = [{ id: "", path: [] }];
  const excluded = typeof except === "string" ? new Set([except]) : except;
  for (const d of index.folders) {
    if (d.host !== host) continue;
    const path = pathTo(index, host, d.id);
    if (excluded?.size && path.some((p) => excluded.has(p.id))) continue;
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

/** Whether the shell does these to a file whose app isn't on this device too (its `appless`, in no SDK type yet): an older one refuses them. */
const appless = (index: FileIndex) => (index as { appless?: true }).appless === true;
/**
 * Whether the person may move, share and copy a file here: its owner, on a host that keeps names. Its app
 * needn't be on this device. Not a draft made without an account (the shell's `guest`, in no SDK type yet): all of it takes one.
 * The shell holds the same rule (it refuses the rest); the menus follow it here.
 */
export const ownsFile = (index: FileIndex, f: IndexedFile) => f.role === "owner" && !(f as { guest?: true }).guest && (!f.install || appless(index)) && !!index.hosts.find((h) => h.id === f.host)?.folders;

/** Whether the person may rename a file: theirs on a host with names, or a local device file outside a workspace. */
export const canRename = (index: FileIndex, f: IndexedFile): boolean => ownsFile(index, f) || (f.host === "device" && !f.workspace);

/** Whether a file has a Share sheet to open: one in the Alto cloud, someone else's once its app is here. */
export const canShare = (index: FileIndex, f: IndexedFile) => f.host === "cloud" && !f.workspace && (!f.install || ownsFile(index, f));

/**
 * What the shell says of a host whose files aren't all in the index: it is still being asked ("loading"), or it couldn't
 * be. Undefined for one that answered, and from a shell that says nothing of it (it waits for every host).
 */
export const stateOf = (index: FileIndex, host: string) => (index.hosts.find((h) => h.id === host) as { state?: "loading" | "unreachable" } | undefined)?.state;
/** The cloud's apps whose store didn't answer, by DID (in no SDK type yet): the index has the other apps' files. */
export const silentDids = (index: FileIndex) => (index as { silentDids?: string[] }).silentDids ?? [];
let namesFormat: Intl.ListFormat | undefined;
const listNames = (names: string[]) => (namesFormat ??= new Intl.ListFormat("en")).format(names);
/** The cloud's apps that didn't answer, in words: "Canvas and 1 other app". Undefined when all did. */
export function silentAppNames(dids: readonly string[], apps: readonly { did: string; name: string }[] = []): string | undefined {
  if (!dids.length) return;
  const names = apps.filter((a) => dids.includes(a.did)).map((a) => a.name);
  const others = dids.filter((did) => !apps.some((a) => a.did === did)).length;
  return listNames([...names, ...(others ? [`${others} ${names.length ? "other " : ""}${others > 1 ? "apps" : "app"}`] : [])]);
}
export const silentApps = (index: FileIndex) => silentAppNames(silentDids(index), (index as { apps?: { did: string; name: string }[] }).apps);
/** What to say of the files that couldn't be listed, on the hosts `shown` takes. Undefined when none. */
export function unlisted(index: FileIndex, shown: (host: string) => boolean): string | undefined {
  const hosts = index.hosts.filter((h) => stateOf(index, h.id) === "unreachable" && shown(h.id)).map((h) => h.label);
  const apps = shown("cloud") ? silentApps(index) : undefined;
  if (!hosts.length) return apps && `Couldn't list the files of ${apps}.`;
  return `Couldn't list the files on ${listNames(hosts)}${apps ? `, nor those of ${apps}` : ""}.`;
}

/** A size in bytes, as people read it: "512 B", "3.4 KB", "1.2 MB", "5.0 GB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** How a file is shared or stored, beyond its host ("shared with you"), or "" when its host is all there is to say. */
export function sharedHow(f: IndexedFile): string {
  return f.location.startsWith(`${f.hostLabel} · `) ? f.location.slice(f.hostLabel.length + 3) : f.location === f.hostLabel ? "" : f.location;
}

/** Whether a file is a draft, in no folder until it is saved: the shell's `draft`, which no SDK type names yet. */
export const isDraft = (f: IndexedFile): boolean => (f as { draft?: true }).draft === true;

/** Whether the person may move a file: theirs, with a folder there to go to. A draft can go to the top too: moving it saves it. */
export const canMove = (index: FileIndex, f: IndexedFile): boolean => ownsFile(index, f) && (isDraft(f) || foldersOn(index, f.host) !== undefined);

/**
 * Whether a drop of a dragged file or folder on `folder` of `host` moves it: not where it is already, nor a folder on
 * itself. A draft let go where it was dragged from stays a draft; saving it at the top is Move to…'s, which asks.
 */
export function dropMoves(index: FileIndex, dragged: { kind: "file" | "folder"; key: string }, host: string, folder: string): boolean {
  if (dragged.kind === "folder") return dragged.key !== folder && folderAt(index, host, dragged.key)?.parent !== folder;
  const f = fileAt(index, dragged.key);
  return !f || f.host !== host || folderOf(index, f) !== folder;
}

/** What a file is, in a list: its app, or for a plain file what it is ("Image"), and whether it is a draft. */
export const fileKind = (f: IndexedFile): string => {
  const kind = plainWord(f.app, f.title) ?? f.app.name;
  return isDraft(f) ? `${kind} draft` : kind;
};

/** What Trash says of itself. Its days are the Alto cloud's (TRASH_DAYS). */
export const TRASH_ABOUT = "What you deleted, and agent sessions that ended. Each is deleted for good after 30 days.";
/** Leaves out of `index` the files that are in Trash, where `index` may have been read before they went. */
export function withoutTrashed(index: FileIndex, trash: readonly { key: string }[]): FileIndex {
  if (!trash.length) return index;
  const gone = new Set(trash.map((t) => t.key));
  return { ...index, files: index.files.filter((f) => !gone.has(f.key)) };
}
/** How long a thing in Trash has until it goes for good: "3 days", and "1 day" on its last. */
export function daysLeft(purgeAt: number): string {
  const days = Math.max(1, Math.ceil((purgeAt - Date.now()) / 86400_000));
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Who can open a file in Trash again once it is put back, as Alto lists it: how many people besides its owner, and anyone with a link that still works. */
export interface BackTo {
  people?: number;
  link?: true;
}
/** What Put back does besides, said before the press: who it lets into this file again, or how many of these it shares again. Undefined where nobody else gets in, and for a list from an older Alto, which doesn't say. */
export function sharesAgain(files: readonly BackTo[]): string | undefined {
  const shared = files.filter((f) => f.people || f.link);
  if (!shared.length) return undefined;
  if (files.length > 1) return `Put back also shares ${shared.length === files.length ? "them all" : `${shared.length} of them`} again`;
  const { people, link } = shared[0]!;
  return `Put back also shares it again with ${[people && `${people} ${people === 1 ? "person" : "people"}`, link && "anyone with the link"].filter(Boolean).join(" and ")}`;
}

/** A thing in Trash as Alto lists it, before it is deleted for good. `othersWork`: others may have work in it that only they can see. An agent session has `session` in the shell, and `opens` in an app; `onHost`: whether its agent ran on one of the person's hosts, where that is known. */
export interface ForGood {
  title: string;
  othersWork?: true;
  session?: true;
  opens?: true;
  onHost?: boolean;
}
/** How many files the question names; it counts the others. */
const NAMED = 5;
/**
 * The question before these things in Trash are deleted for good (`all`: Empty Trash's), and what its button says. Where
 * others have work in one that only they can see (the owner can't tell by looking), it says so, of several files by name,
 * and the button says who loses something.
 */
export function goesForGood(files: readonly ForGood[], all = false): { title: string; text: string; action: string } {
  const [only] = files.length === 1 ? files : [];
  const count = `${files.length} ${only ? "item" : "items"}`;
  const title = all ? "Empty Trash?" : `Delete ${only ? only.title : count} forever?`;
  /** The one thing asked about is an agent session: only one whose agent ran on a host has a transcript, and is in Chat. Where that isn't known, it may have a transcript. */
  const session = !all && !!(only?.session || only?.opens);
  const lead = session ? (only!.onHost ? "Its transcript and its log in Alto are deleted for good, and it leaves Chat. The agent's own log stays on its host." : only!.onHost === false ? "Its log is deleted for good." : "Its transcript and its log are deleted for good.") : `${all ? `${count} ${only ? "is" : "are"}` : only ? "It's" : "They're"} deleted for good, for everyone who had access.`;
  const action = all ? "Empty Trash" : "Delete forever";
  const theirs = files.filter((f) => f.othersWork);
  const more = theirs.length > NAMED + 1 ? theirs.length - NAMED : 0;
  const names = theirs.slice(0, more ? NAMED : undefined).map((f) => `“${f.title}”`);
  const which = files.length === 1 ? "this file" : new Intl.ListFormat("en").format([...names, ...(more ? [`${more} more files`] : [])]);
  const work = theirs.length ? `Other people have work in ${which} that only they can see. It will be deleted, too.` : "";
  const agents = session || !files.some((f) => f.onHost) ? "" : "Agent sessions that ran on a host leave Chat, too; their agents' own logs stay on their hosts.";
  return { title, text: [lead, agents, work, "This can't be undone."].filter(Boolean).join(" "), action: work ? "Delete for everyone" : action };
}
