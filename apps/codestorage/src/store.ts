// Where CodeStorage keeps its data: this origin's IndexedDB, keyed by the
// appOS file id, since every file of the app shares the origin.
//   repos   one record per file: its name and when it changed
//   git     the repository's files (refs, objects, packs), [repo, path] → bytes
//   drafts  changes not yet committed, so closing the tab loses nothing
import { RepoFs } from "./fs";

const DB = "codestorage";

export interface RepoMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface Draft {
  id: string;
  changes: [string, Uint8Array | null][];
  message: string;
}

let dbPromise: Promise<IDBDatabase> | undefined;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("repos", { keyPath: "id" });
      open.result.createObjectStore("git", { keyPath: ["repo", "path"] });
      open.result.createObjectStore("drafts", { keyPath: "id" });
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
