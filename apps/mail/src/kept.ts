// The page's own copy of what it showed (IndexedDB, this app's origin only), so Mail opens with the last inbox and the
// messages already read even when its file can't be reached (offline, the host asleep). Best effort: a browser that
// keeps nothing (a private window) just shows nothing until the file answers. At most MAX entries, oldest out first.
// Each entry is kept under [the file's LiveWorker id, key] and read back only for that file: this origin is Mail's on
// this browser, the same for every file and every person who signs in here.
const DB = "mail";
const STORE = "kept";
const MAX = 400;

let db: Promise<IDBDatabase | undefined> | undefined;
function open(): Promise<IDBDatabase | undefined> {
  db ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 2);
      // Version 1 kept entries under bare keys, for whichever file was open: dropped, never shown.
      req.onupgradeneeded = () => {
        if (req.result.objectStoreNames.contains(STORE)) req.result.deleteObjectStore(STORE);
        req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  return db;
}

function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return open().then(
    (d) =>
      new Promise((resolve) => {
        if (!d) return resolve(undefined);
        try {
          const req = work(d.transaction(STORE, mode).objectStore(STORE));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

/** What the page kept as `key` for the file `file` (its LiveWorker's id), if anything. */
export async function keptGet<T>(file: string, key: string): Promise<T | undefined> {
  const v = await run<{ at: number; value: T } | undefined>("readonly", (s) => s.get([file, key]));
  return v?.value;
}

export async function keptPut(file: string, key: string, value: unknown): Promise<void> {
  await run("readwrite", (s) => s.put({ at: Date.now(), value }, [file, key]));
  const keys = await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
  if (!keys || keys.length <= MAX) return;
  const all = await run<{ at: number }[]>("readonly", (s) => s.getAll());
  if (!all) return;
  const old = keys.map((k, i) => [k, all[i]?.at ?? 0] as const).sort((a, b) => a[1] - b[1]).slice(0, keys.length - MAX);
  for (const [k] of old) await run("readwrite", (s) => s.delete(k));
}

/** Forgets everything kept (after a sign-out). */
export async function keptClear(): Promise<void> {
  await run("readwrite", (s) => s.clear());
}
