// What CodeStorage keeps on this device: this origin's IndexedDB, keyed by
// the appOS file id, since every file of the app shares the origin.
//   repos   one record per file opened here: its name, when it changed, and
//           where the repository is (on the server, or here, or moved)
//   git     a repository on this device (v1): its files, [repo, path] → bytes.
//           A repository on the server keeps nothing here (server.ts).
//   drafts  changes not yet committed, so closing the tab loses nothing; appOS keeps a
//           copy too (appos.keep), since Safari wipes this storage at every quit
//   moves   unused since a file moves to the server in place (main.tsx adopt())
import { appos } from "@assistant-ui/appos";
import { frameFiles, unframeFiles } from "./batch";
import { RepoFs } from "./fs";

const DB = "codestorage";

export interface RepoMeta {
  id: string;
  name: string;
  /** Moved to the server: the file that holds it now. Nothing of it is left here. */
  movedTo?: string;
  /** v1: when an older build first offered to move it to a new file on the server. Unused now. */
  moveAsked?: number;
}

export interface Draft {
  id: string;
  changes: [string, Uint8Array | null][];
  /** Each changed path's blob id when it was first changed (null: none there). A draft from before them has none. */
  bases?: [string, string | null][];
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

export async function loadDraft(id: string): Promise<Draft | undefined> {
  return req((await db()).transaction("drafts").objectStore("drafts").get(id) as IDBRequest<Draft | undefined>);
}

const keptKey = (id: string) => `codestorage:draft:${id}`;

/** A draft as one Blob for appos.keep: its JSON (each change's bytes as a flag), then those bytes, framed (batch.ts). */
function draftBlob({ changes, ...rest }: Draft): Blob {
  const json = new TextEncoder().encode(JSON.stringify({ ...rest, changes: changes.map(([p, data]) => [p, data !== null]) }));
  return new Blob([frameFiles([json, ...changes.flatMap(([, data]) => data ?? [])]) as Uint8Array<ArrayBuffer>]);
}

export async function saveDraft(draft: Draft) {
  const s = (await db()).transaction("drafts", "readwrite").objectStore("drafts");
  const any = draft.changes.length > 0 || !!draft.message;
  if (any) await req(s.put(draft));
  else await req(s.delete(draft.id));
  // One past appOS's limits (10 MB, 50 MB an app) isn't kept there: only this copy is left.
  appos.keep(keptKey(draft.id), any ? draftBlob(draft) : null);
  channel.postMessage({ type: "draft", id: draft.id });
}

/** The draft appOS kept, put back here: for when this storage starts without one (a Safari quit wiped it). */
export async function keptDraft(id: string): Promise<Draft | undefined> {
  const blob = (await appos.kept([keptKey(id)]).catch((): Record<string, string | Blob> => ({})))[keptKey(id)];
  if (!(blob instanceof Blob)) return undefined;
  const [json, ...files] = unframeFiles(new Uint8Array(await blob.arrayBuffer()));
  const { changes, ...rest } = JSON.parse(new TextDecoder().decode(json)) as Omit<Draft, "changes"> & { changes: [string, boolean][] };
  // Copies: a view keeps (and IndexedDB would store) the whole Blob's buffer.
  let at = 0;
  const draft: Draft = { ...rest, changes: changes.map(([p, has]) => [p, has ? files[at++]!.slice() : null]) };
  await req((await db()).transaction("drafts", "readwrite").objectStore("drafts").put(draft));
  return draft;
}

/** Whether this origin keeps a repository's files for `id` (a v1 repository on this device). */
export async function hasRepo(id: string): Promise<boolean> {
  return (await req((await db()).transaction("git").objectStore("git").count(range(id)))) > 0;
}

/** Deletes a repository: the person deleted its file in appOS. */
export async function deleteRepo(id: string) {
  const t = (await db()).transaction(["repos", "git", "drafts"], "readwrite");
  t.objectStore("repos").delete(id);
  t.objectStore("git").delete(range(id));
  t.objectStore("drafts").delete(id);
  await done(t);
  appos.keep(keptKey(id), null);
}
