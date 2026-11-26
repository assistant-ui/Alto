// What CodeStorage keeps on this device: this origin's IndexedDB, keyed by
// the appOS file id, since every file of the app shares the origin.
//   repos   one record per file opened here: its name, when it changed, and
//           where the repository is (on the server, or here, or moved)
//   git     a repository on this device (v1): its files, [repo, path] → bytes.
//           A repository on the server keeps nothing here (server.ts).
//   drafts  changes not yet committed, so closing the tab loses nothing
//   moves   "Move to server": a repository here waiting for the new server
//           file that takes it in
import { RepoFs } from "./fs";

const DB = "codestorage";

export interface RepoMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** The repository is on the server (the file's LiveWorker), not here. */
  server?: true;
  /** Moved to the server: the file that holds it now. Nothing of it is left here. */
  movedTo?: string;
}

export interface Draft {
  id: string;
  changes: [string, Uint8Array | null][];
  message: string;
}

let dbPromise: Promise<IDBDatabase> | undefined;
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
    open.onsuccess = () => resolve(open.result);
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

export async function listRepos(): Promise<RepoMeta[]> {
  const all = await req((await db()).transaction("repos").objectStore("repos").getAll() as IDBRequest<RepoMeta[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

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
    const t = (await db()).transaction(["git", "repos"], "readwrite");
    const git = t.objectStore("git");
    for (const path of dels) git.delete([id, path]);
    for (const [path, data] of puts) git.put({ repo: id, path, data });
    const repos = t.objectStore("repos");
    const meta = repos.get(id) as IDBRequest<RepoMeta | undefined>;
    meta.onsuccess = () => void (meta.result && repos.put({ ...meta.result, updatedAt: Date.now() }));
    await done(t);
    channel.postMessage({ type: "saved", id });
  }, await loadFiles(id));
}

export async function loadDraft(id: string): Promise<Draft | undefined> {
  return req((await db()).transaction("drafts").objectStore("drafts").get(id) as IDBRequest<Draft | undefined>);
}

export async function saveDraft(draft: Draft) {
  const s = (await db()).transaction("drafts", "readwrite").objectStore("drafts");
  if (draft.changes.length || draft.message) await req(s.put(draft));
  else await req(s.delete(draft.id));
}

/** Deletes a repository: the person deleted its file in appOS. */
export async function deleteRepo(id: string) {
  const t = (await db()).transaction(["repos", "git", "drafts"], "readwrite");
  t.objectStore("repos").delete(id);
  t.objectStore("git").delete(range(id));
  t.objectStore("drafts").delete(id);
  await done(t);
}

/** "Move to server": this device's repository `from` waits for the new server file that takes it in. */
export async function putMove(from: string) {
  await req((await db()).transaction("moves", "readwrite").objectStore("moves").put({ from, at: Date.now() }));
}

/** The move a new, empty server file takes: the newest from the last ten minutes, gone from the list once taken. */
export async function takeMove(): Promise<string | undefined> {
  const t = (await db()).transaction("moves", "readwrite");
  const s = t.objectStore("moves");
  const all = (await req(s.getAll() as IDBRequest<{ from: string; at: number }[]>)).filter((m) => Date.now() - m.at < 600_000);
  const pick = all.sort((a, b) => b.at - a.at)[0];
  if (pick) s.delete(pick.from);
  await done(t);
  return pick?.from;
}
