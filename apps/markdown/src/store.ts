// One document = one appOS live file. Its Markdown is one record in this
// origin's IndexedDB, keyed by the live file's id; every file of the app shares
// the origin, so the id keeps them apart.
import { appos } from "@assistant-ui/appos";

const DB = "markdown";
const STORE = "docs";

export interface DocRecord {
  id: string;
  text: string;
  updatedAt: number;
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

export const loadDoc = (id: string) => tx<DocRecord | undefined>("readonly", (s) => s.get(id));

export async function saveDoc(id: string, text: string) {
  await tx("readwrite", (s) => s.put({ id, text, updatedAt: Date.now() } satisfies DocRecord));
  // Another tab of this app may be showing the file (or waiting to be filled).
  channel.postMessage({ type: "saved", id });
}

/** Tells this origin's other tabs when a document was saved. */
export const channel = new BroadcastChannel("markdown");

/** Deletes the documents the user deleted in appOS. */
appos.onLiveFileRemoved(async (ids) => {
  for (const id of ids) await tx("readwrite", (s) => s.delete(id)).catch(() => {});
});

/** This frame's file: its live file id in appOS, or "dev" outside appOS (vite dev). */
export async function currentFileId(): Promise<string> {
  try {
    return (await appos.liveFile())?.id ?? "primary";
  } catch {
    return "dev";
  }
}
