// The dashboard's IndexedDB ("appos").
//   v1  apps   installed apps
//   v2  meta   small records, such as the home screen order
//   v3  keys   signing keys for apps made on this device (non-extractable)
//   v4  live files the user's files: app instances that reference app code in `apps`
//   v5  liveFiles  v4's `grains`, renamed (the LiveFile rename): its records move over; in meta,
//       "grains-removed:<app>" keys become "live-files-removed:<app>" and "actor-hosts" becomes "hosts"
// Apps from v1/v2 hold unsigned bundles; apps.ts signs them on first read.

export const DB_NAME = "appos";
export const APPS = "apps";
export const META = "meta";
export const KEYS = "keys";
export const LIVE_FILES = "liveFiles";
/** The meta key prefix for an app's deleted live files not yet reported to it (live-files.ts). */
export const REMOVED_PREFIX = "live-files-removed:";
/** The meta key of the hosts this shell is signed in to (live-workers/saved-hosts.ts). */
export const SAVED_HOSTS = "hosts";

export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

let dbPromise: Promise<IDBDatabase> | undefined;
export function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const open = indexedDB.open(DB_NAME, 5);
    open.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) open.result.createObjectStore(APPS, { keyPath: "id" });
      if (e.oldVersion < 2) open.result.createObjectStore(META);
      if (e.oldVersion < 3) open.result.createObjectStore(KEYS, { keyPath: "did" });
      if (e.oldVersion < 5) {
        const files = open.result.createObjectStore(LIVE_FILES, { keyPath: "id" });
        if (e.oldVersion >= 4) migrateToV5(open.result, open.transaction!, files);
      }
    };
    dbPromise = req(open).then((d) => {
      // Let a newer tab upgrade the schema instead of blocking it.
      d.onversionchange = () => {
        d.close();
        dbPromise = undefined;
      };
      return d;
    });
  }
  return dbPromise;
}

/** v4 → v5, inside the upgrade: the `grains` store's records into `liveFiles`, then the store goes; meta's old keys move. */
function migrateToV5(d: IDBDatabase, tx: IDBTransaction, files: IDBObjectStore) {
  const grains = tx.objectStore("grains");
  grains.openCursor().onsuccess = (e) => {
    const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
    if (!c) return void d.deleteObjectStore("grains");
    files.put(c.value);
    c.continue();
  };
  const meta = tx.objectStore(META);
  meta.openCursor(IDBKeyRange.bound("grains-removed:", "grains-removed:\uffff")).onsuccess = (e) => {
    const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
    if (!c) return;
    meta.put(c.value, REMOVED_PREFIX + String(c.key).slice("grains-removed:".length));
    c.delete();
    c.continue();
  };
  meta.get("actor-hosts").onsuccess = (e) => {
    const hosts = (e.target as IDBRequest).result;
    if (hosts === undefined) return;
    meta.put(hosts, SAVED_HOSTS);
    meta.delete("actor-hosts");
  };
}

/** Test hook: forget the open connection (after swapping `indexedDB`). */
export function resetDb() {
  dbPromise = undefined;
}

export async function store(mode: IDBTransactionMode, name = APPS) {
  return (await db()).transaction(name, mode).objectStore(name);
}
