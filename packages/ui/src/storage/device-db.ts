// An app's own records in this browser: one IndexedDB store, keyed by the live file's id. Each app names its database and its
// store once and for all, as the records of files not opened since are under them.

/** A transaction on the store: settles once it has committed (or failed), as a write that succeeded but didn't commit isn't saved. */
export type DeviceTx = <T>(mode: IDBTransactionMode, change: (store: IDBObjectStore) => IDBRequest<T> | void) => Promise<T>;

export function deviceDb(name: string, store: string): DeviceTx {
  let opening: Promise<IDBDatabase> | undefined;
  /** The database once open, so a write can start in the same task (a closing frame runs no later one). */
  let opened: IDBDatabase | undefined;
  const open = () =>
    (opening ??= new Promise((resolve, reject) => {
      const asked = indexedDB.open(name, 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore(store, { keyPath: "id" });
      asked.onsuccess = () => resolve((opened = asked.result));
      asked.onerror = () => reject(asked.error);
    }));
  const run = <T>(db: IDBDatabase, mode: IDBTransactionMode, change: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> =>
    new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const r = change(t.objectStore(store));
      t.oncomplete = () => resolve(r?.result as T);
      t.onabort = () => reject(t.error ?? new DOMException("The save was aborted.", "AbortError"));
      // Commit now, not when the task ends: the frame may be gone by then (a tab closed right after an edit).
      if (r) t.commit?.();
    });
  return (mode, change) => (opened ? run(opened, mode, change) : open().then((db) => run(db, mode, change)));
}
