// One document = one appOS live file. A file on a host keeps its Markdown in its LiveWorker (backend/index.ts); a file on
// this device (signed out) keeps it as one record in this origin's IndexedDB, keyed by the live file's id, since every
// file of the app shares the origin. That storage is only a cache (Safari wipes it at every quit): a file here moves to
// the person's host as soon as one takes it, and its record moves into the file (main.tsx moveIn).
import { appos, CloudError, type LiveFile } from "@assistant-ui/appos";

const DB = "markdown";
const STORE = "docs";

export interface DocRecord {
  id: string;
  text: string;
}

let dbPromise: Promise<IDBDatabase> | undefined;
/** The database once open, so a write can start in the same task (a closing frame runs no later one). */
let opened: IDBDatabase | undefined;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
    open.onsuccess = () => resolve((opened = open.result));
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

/** Settles once the transaction has committed (or failed): a write that succeeded but didn't commit isn't saved. */
function run<T>(d: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r.result);
    t.onabort = () => reject(t.error ?? new DOMException("The save was aborted.", "AbortError"));
    // Commit now, not when the task ends: the frame may be gone by then (a tab closed right after an edit).
    t.commit?.();
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return opened ? run(opened, mode, fn) : db().then((d) => run(d, mode, fn));
}

export const loadDoc = (id: string) => tx<DocRecord | undefined>("readonly", (s) => s.get(id));

/** Deletes the record this device kept for file `id` (it moved into the file's LiveWorker). */
export const deleteDoc = (id: string) => tx("readwrite", (s) => s.delete(id));

export async function saveDoc(id: string, text: string) {
  await tx("readwrite", (s) => s.put({ id, text } satisfies DocRecord));
  // Another tab of this app may be showing the file (or waiting to be filled).
  channel.postMessage({ type: "saved", id });
}

/** Tells this origin's other tabs when a document was saved. */
export const channel = new BroadcastChannel("markdown");

/** Deletes the documents the user deleted in appOS. */
appos.onLiveFileRemoved(async (ids) => {
  for (const id of ids) await tx("readwrite", (s) => s.delete(id)).catch(() => {});
});

/** This frame's file: its live file in appOS, or "dev" outside appOS (vite dev). */
export async function currentFile(): Promise<Pick<LiveFile, "id"> & Partial<Pick<LiveFile, "kind" | "actor">>> {
  const of = (file: LiveFile | undefined) => ({ id: file?.id ?? "primary", ...(file && { kind: file.kind }), ...(file?.actor && { actor: file.actor }) });
  try {
    return of(await appos.liveFile());
  } catch (e) {
    if (e instanceof CloudError && e.code === "no-shell") return { id: "dev" };
    // A lookup that failed inside appOS is asked again; another failure shows, never another file's document.
    return of(await appos.liveFile());
  }
}
