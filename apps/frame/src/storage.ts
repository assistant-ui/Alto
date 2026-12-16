// One design = one appOS live file. A local file's document is one JSON record in this origin's IndexedDB, keyed by the
// live file's id; every file of the app shares the origin, so the id keeps them apart (as Markdown's store does). WebKit
// wipes that IndexedDB at every Safari quit, so appOS keeps a copy too (appos.keep), and it comes back when the record
// is gone. A cloud file's document is its LiveWorker's (SharedFile.tsx), and only its viewport is kept here, beside it.
import { appos, CloudError, type LiveFile } from "@assistant-ui/appos";

const DB = "frame";
const STORE = "docs";

interface DocRecord {
  id: string;
  json: string;
}

/** Where the page reads and writes its document. */
export interface Storage {
  load(): Promise<string | undefined>;
  save(json: string): Promise<void>;
  /** Sets only these fields of the saved JSON, leaving the rest as it is there (another tab's edits); `json` when there is none. */
  patch?(fields: Record<string, unknown>, json: string): Promise<void>;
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
function run<T>(d: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r?.result as T);
    t.onabort = () => reject(t.error ?? new DOMException("The save was aborted.", "AbortError"));
    // Commit now, not when the task ends: the frame may be gone by then (a tab closed right after an edit).
    if (r) t.commit?.();
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return opened ? run(opened, mode, fn) : db().then((d) => run(d, mode, fn));
}

/** The key of appOS's copy of a local design. */
const copyKey = (id: string) => `design:${id}`;
/** Has appOS keep `json` as the design of file `id` (null forgets it). */
const keepCopy = (id: string, json: string | null) => appos.keep(copyKey(id), json);

/** appOS's copy of the design of file `id`; none outside appOS or when appOS can't read it. */
async function keptCopy(id: string): Promise<string | undefined> {
  const copy = (await appos.kept([copyKey(id)]).catch(() => ({}) as Record<string, string | Blob>))[copyKey(id)];
  return typeof copy === "string" ? copy : copy?.text();
}

/** The document of live file `id`, in this origin's IndexedDB; with `copy`, appOS keeps a copy for when that is wiped. */
export function fileStorage(id: string, { copy = false } = {}): Storage {
  const keep = (json: string) => {
    if (copy) keepCopy(id, json);
  };
  return {
    load: async () => (await tx<DocRecord | undefined>("readonly", (s) => s.get(id)))?.json ?? (copy ? await keptCopy(id) : undefined),
    save: async (json) => {
      // In the same task as the write: a closing frame runs no later one.
      keep(json);
      await tx("readwrite", (s) => s.put({ id, json } satisfies DocRecord));
    },
    patch: (fields, json) =>
      tx<void>("readwrite", (s) => {
        const r = s.get(id);
        r.onsuccess = () => {
          const rec = r.result as DocRecord | undefined;
          let doc: Record<string, unknown> | undefined;
          try {
            doc = rec && (JSON.parse(rec.json) as Record<string, unknown>);
          } catch {
            /* unreadable: left as it is */
            return;
          }
          const next = doc ? JSON.stringify({ ...doc, ...fields }) : json;
          s.put({ id, json: next } satisfies DocRecord);
          keep(next);
        };
      }),
  };
}

/** Deletes the document this device kept for file `id` (it moved into the file's LiveWorker), appOS's copy too. */
export function forgetDesign(id: string) {
  keepCopy(id, null);
  return tx("readwrite", (s) => s.delete(id));
}

/** Keeps a copy of a document the page couldn't read, beside the file's own record, so starting fresh loses nothing. */
export const keepUnreadable = (id: string, json: string) => fileStorage(`${id}:unreadable:${Date.now()}`).save(json);

/** Deletes the designs the person deleted in appOS, with the unreadable copies kept beside them. */
appos.onLiveFileRemoved(async (ids) => {
  for (const id of ids) {
    keepCopy(id, null);
    await tx("readwrite", (s) => s.delete(id)).catch(() => {});
    await tx("readwrite", (s) => s.delete(IDBKeyRange.bound(`${id}:`, `${id}:\uffff`))).catch(() => {});
  }
});

/**
 * This frame's file: its live file id in appOS ("dev" outside appOS, in vite dev), and for a cloud file its
 * LiveWorker, which holds the design instead of this origin's IndexedDB.
 */
export async function currentFile(): Promise<{ id: string; actor?: string; local?: true }> {
  const of = (file: LiveFile | undefined) => ({ id: file?.id ?? "primary", ...(file?.actor && { actor: file.actor }), ...(file?.kind === "local" && { local: true as const }) });
  try {
    return of(await appos.liveFile());
  } catch (e) {
    if (e instanceof CloudError && e.code === "no-shell") return { id: "dev" };
    // A lookup that failed inside appOS is asked again; another failure shows, never another file's design.
    return of(await appos.liveFile());
  }
}
