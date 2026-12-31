// What Forge keeps on this device: this origin's IndexedDB, keyed by
// the Alto file id, since every file of the app shares the origin.
//   repos   one record per file opened here: its name, when it changed, and
//           where the repository is (on the server, or here, or moved)
//   git     a repository on this device (v1): its files, [repo, path] → bytes.
//           A repository on the server keeps nothing here (server.ts).
//   drafts  changes not yet committed, so closing the tab loses nothing: one record for a repository and a person (staged.ts)
//   moves   unused since a file moves to the server in place (repository.ts adopt())
import { RepoFs } from "../shared/fs";

const DB = "codestorage";

export interface RepoMeta {
  id: string;
  name: string;
  /** Moved to the server: the file that holds it now. Nothing of it is left here. */
  movedTo?: string;
}

export interface Draft {
  /** The repository's id alone: one of this device, or from before Dec 28, 2026, when nobody noted whose it is. Else with whose it is after a line end. */
  id: string;
  /** Whose it isn't, as they said, while nobody knows whose it is. */
  not?: string[];
  changes: [string, Uint8Array | null][];
  /** Each changed path's blob id when it was first changed (null: none there). A draft from before them has none. */
  bases?: [string, string | null][];
  message: string;
  /** Of what a page put down as it went: the message it had read before, which `message` takes the place of (staged.ts retyped). */
  said?: string;
  /** What the server had of these when this device last heard (there.ts). None: it never did, or they are of a repository on this device. */
  sent?: Sent;
}
export interface Sent {
  /**
   * Each path's version there, with the blob id it had (null: deleted) and its base's (undefined: not known). The id is UNSURE
   * from before a change of it is sent until the answer: what is there may be either, and it goes again whatever it is here.
   */
  files: [string, { v: number; oid: string | null; base?: string | null }][];
  message: { text: string; v: number; unsure?: boolean };
  /** The last number it gave then: where it doesn't know it any more, it was taken back to before, and what is missing there isn't gone. */
  last: number;
  /** The name this record's saves have on the server until one is answered whole, and the last number one had: it takes none after a later one (drafts.ts). */
  device?: string;
  n?: number;
}
export const UNSURE = "";

let dbPromise: Promise<IDBDatabase> | undefined;
/** It, once it is open: a page that goes has no time to wait. */
let dbOpen: IDBDatabase | undefined;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 2);
    open.onupgradeneeded = () => {
      const names = open.result.objectStoreNames;
      if (!names.contains("repos")) open.result.createObjectStore("repos", { keyPath: "id" });
      if (!names.contains("git")) open.result.createObjectStore("git", { keyPath: ["repo", "path"] });
      if (!names.contains("drafts")) open.result.createObjectStore("drafts", { keyPath: "id" });
      if (!names.contains("moves")) open.result.createObjectStore("moves", { keyPath: "from" });
    };
    open.onsuccess = () => resolve((dbOpen = open.result));
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (t: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = t.onabort = () => reject(t.error ?? new Error("Couldn't save."));
  });

/** Every key of one repo in the git store. */
const range = (id: string) => IDBKeyRange.bound([id], [id, []]);

/** Tells this origin's other tabs a repository changed. */
export const channel = new BroadcastChannel("codestorage");

export async function getMeta(id: string): Promise<RepoMeta | undefined> {
  return req((await db()).transaction("repos").objectStore("repos").get(id) as IDBRequest<RepoMeta | undefined>);
}

export async function putMeta(meta: RepoMeta) {
  await req((await db()).transaction("repos", "readwrite").objectStore("repos").put(meta));
  channel.postMessage({ type: "meta", id: meta.id });
}

export async function loadFiles(id: string): Promise<[string, Uint8Array][]> {
  const rows = await req((await db()).transaction("git").objectStore("git").getAll(range(id)) as IDBRequest<{ path: string; data: Uint8Array }[]>);
  return rows.map((r) => [r.path, r.data]);
}

/** The repository `id`'s files, saved in one transaction per flush. */
export async function openFs(id: string): Promise<RepoFs> {
  return new RepoFs(async (puts, dels) => {
    const t = (await db()).transaction("git", "readwrite");
    const git = t.objectStore("git");
    for (const path of dels) git.delete([id, path]);
    for (const [path, data] of puts) git.put({ repo: id, path, data });
    await done(t);
    channel.postMessage({ type: "saved", id });
  }, await loadFiles(id));
}

/** After a draft's id, with a page's: what that page had no time to add to it as it went (staged.ts). */
export const PARTING = "\r";
/** Every draft of the repository `id`, whoever's. */
const draftsOf = (id: string) => IDBKeyRange.bound(id, `${id}${PARTING}\uffff`);
/** The same for a commit message alone, in localStorage: before a draft's id. Moved into the drafts as they are next read. */
const PARTED = "codestorage:parting:";
/** And the Draft's `said` with it. */
const PARTED_SAID = "codestorage:parting-said:";
/** The keys of those of the repository `id`, whoever's. */
function partedKeys(id: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(PARTED + id) && ["", "\n", PARTING].includes(k.charAt(PARTED.length + id.length)));
  } catch {
    // Storage is blocked: nothing was put there.
    return [];
  }
}

/** Where the branch of the repository `id` shown last is remembered. */
export const branchKey = (id: string) => `codestorage:branch:${id}`;

function forgetParted(k: string) {
  localStorage.removeItem(k);
  localStorage.removeItem(PARTED_SAID + k.slice(PARTED.length));
}

/**
 * Changes the drafts of the repository `id` in one transaction, so no window writes over what another one just did: `change`
 * gets them all by their ids and puts, replaces or deletes there. Answers what `change` does.
 */
export async function inDrafts<T>(id: string, change: (all: Map<string, Draft>) => T): Promise<T> {
  const t = (await db()).transaction("drafts", "readwrite");
  const s = t.objectStore("drafts");
  const was = new Map(((await req(s.getAll(draftsOf(id)))) as Draft[]).map((d) => [d.id, d]));
  const now = new Map(was);
  const parted = partedKeys(id).map((k) => [k, localStorage.getItem(k) ?? ""] as const);
  for (const [k, message] of parted) {
    const at = k.slice(PARTED.length);
    now.set(at, { ...(was.get(at) ?? { id: at, changes: [] }), message, said: localStorage.getItem(PARTED_SAID + at) ?? undefined });
  }
  const answer = change(now);
  for (const at of was.keys()) if (!now.has(at)) s.delete(at);
  for (const [at, draft] of now) if (was.get(at) !== draft) s.put(draft);
  await done(t);
  // One that its page put anew meanwhile stays.
  for (const [k, message] of parted) if (localStorage.getItem(k) === message) forgetParted(k);
  return answer;
}

/**
 * Puts `draft` as the page goes: one write, with nothing read first and nothing waited for. WebKit drops a write to the
 * database that starts then, so its message, the one thing that waits while it is typed, goes where a write is done at once.
 * There alone: a second copy could be read later than the first, and go over newer words.
 */
export function putParting(draft: Draft) {
  let { message } = draft;
  try {
    // First: a message without it would go over all that is there.
    if (message) localStorage.setItem(PARTED_SAID + draft.id, draft.said ?? "");
    if (message) localStorage.setItem(PARTED + draft.id, message);
    message = "";
  } catch {
    // Storage is full or blocked: the database may still get it.
  }
  if (!message && !draft.changes.length) return;
  const t = dbOpen?.transaction("drafts", "readwrite");
  t?.objectStore("drafts").put({ ...draft, message });
  t?.commit?.();
}

/** Whether this origin keeps a repository's files for `id` (a v1 repository on this device). */
export async function hasRepo(id: string): Promise<boolean> {
  return (await req((await db()).transaction("git").objectStore("git").count(range(id)))) > 0;
}

/** Deletes a repository: the person deleted its file in Alto, or (`moved`) it is on the server now, and its drafts stay. */
export async function deleteRepo(id: string, moved = false) {
  const t = (await db()).transaction(["repos", "git", "drafts"], "readwrite");
  t.objectStore("repos").delete(id);
  t.objectStore("git").delete(range(id));
  if (!moved) t.objectStore("drafts").delete(draftsOf(id));
  await done(t);
  if (moved) return;
  for (const k of partedKeys(id)) forgetParted(k);
  try {
    localStorage.removeItem(branchKey(id));
  } catch {
    // Storage is blocked: nothing was put there.
  }
}
