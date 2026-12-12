// One design = one appOS live file. A local file's document is one JSON record in this origin's IndexedDB, keyed by the
// live file's id; every file of the app shares the origin, so the id keeps them apart (as Markdown's store does). A
// cloud file's document is its LiveWorker's (SharedFile.tsx), and only its viewport is kept here, beside it.
import { appos } from "@assistant-ui/appos";

const DB = "frame";
const STORE = "docs";

export interface DocRecord {
  id: string;
  json: string;
  updatedAt: number;
}

/** Where the page reads and writes its document. */
export interface Storage {
  load(): Promise<string | undefined>;
  save(json: string): Promise<void>;
}

let dbPromise: Promise<IDBDatabase> | undefined;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const s = (await db()).transaction(STORE, mode).objectStore(STORE);
  return new Promise((resolve, reject) => {
    const r = fn(s);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** The document of live file `id`, in this origin's IndexedDB. */
export function fileStorage(id: string): Storage {
  return {
    load: async () => (await tx<DocRecord | undefined>("readonly", (s) => s.get(id)))?.json,
    save: async (json) => void (await tx("readwrite", (s) => s.put({ id, json, updatedAt: Date.now() } satisfies DocRecord))),
  };
}

/** Keeps a copy of a document the page couldn't read, beside the file's own record, so starting fresh loses nothing. */
export const keepUnreadable = (id: string, json: string) => fileStorage(`${id}:unreadable:${Date.now()}`).save(json);

/** Deletes the designs the person deleted in appOS, with the unreadable copies kept beside them. */
appos.onLiveFileRemoved(async (ids) => {
  for (const id of ids) {
    await tx("readwrite", (s) => s.delete(id)).catch(() => {});
    await tx("readwrite", (s) => s.delete(IDBKeyRange.bound(`${id}:`, `${id}:\uffff`))).catch(() => {});
  }
});

/**
 * This frame's file: its live file id in appOS ("dev" outside appOS, in vite dev), and for a cloud file its
 * LiveWorker, which holds the design instead of this origin's IndexedDB.
 */
export async function currentFile(): Promise<{ id: string; actor?: string }> {
  try {
    const file = await appos.liveFile();
    return { id: file?.id ?? "primary", ...(file?.actor && { actor: file.actor }) };
  } catch {
    return { id: "dev" };
  }
}
