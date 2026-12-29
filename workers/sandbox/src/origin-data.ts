// A copy's data, read from its origin and stored on another: the app's IndexedDB databases (not the sandbox's own
// records), localStorage and its origin private file system. An app moving to another DID uses it
// (carry.ts, AUI-1063). Not Cache Storage (the sandbox's copies of
// the app's files, and caches), cookies, sessionStorage, the service worker or the companion origin's storage.
import { DB_NAME, openStore } from "./store";

interface IndexDump {
  name: string;
  keyPath: string | string[];
  unique: boolean;
  multiEntry: boolean;
}

interface StoreDump {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: IndexDump[];
  keys: IDBValidKey[];
  values: unknown[];
}

interface DatabaseDump {
  name: string;
  version: number;
  stores: StoreDump[];
}

/** What an origin hands over. */
export interface OriginData {
  databases: DatabaseDump[];
  local: [string, string][];
  files: { path: string; file: File }[];
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}

/** The app's databases on this origin, with their versions: every one but the sandbox's own. */
async function appDatabases(): Promise<Map<string, number>> {
  const list = (await indexedDB.databases?.()) ?? [];
  return new Map(list.flatMap((d) => (d.name && d.name !== DB_NAME ? [[d.name, d.version ?? 1] as const] : [])));
}

// --- Reading it, on the origin that hands it over

async function dumpDatabase(name: string): Promise<DatabaseDump> {
  const db = await req(indexedDB.open(name));
  try {
    const names = [...db.objectStoreNames];
    if (!names.length) return { name, version: db.version, stores: [] };
    const tx = db.transaction(names, "readonly");
    const stores = await Promise.all(
      names.map(async (n): Promise<StoreDump> => {
        const store = tx.objectStore(n);
        const indexes = [...store.indexNames].map((i) => {
          const index = store.index(i);
          return { name: i, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
        });
        const [keys, values] = await Promise.all([req(store.getAllKeys()), req(store.getAll())]);
        return { name: n, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes, keys, values };
      }),
    );
    return { name, version: db.version, stores };
  } finally {
    db.close();
  }
}

function dumpLocal(): [string, string][] {
  const out: [string, string][] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const value = key === null ? null : localStorage.getItem(key);
      if (key !== null && value !== null) out.push([key, value]);
    }
  } catch {
    // Storage blocked: nothing kept there.
  }
  return out;
}

type Directory = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };

async function dumpFiles(): Promise<{ path: string; file: File }[]> {
  const out: { path: string; file: File }[] = [];
  const walk = async (dir: Directory, at: string) => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "file") out.push({ path: `${at}${name}`, file: await (handle as FileSystemFileHandle).getFile() });
      else await walk(handle as Directory, `${at}${name}/`);
    }
  };
  let root: Directory;
  try {
    root = (await navigator.storage.getDirectory()) as Directory;
  } catch {
    return out;
  }
  await walk(root, "");
  return out;
}

/** Everything that moves (the comment at the top), read from this origin. */
export async function packOrigin(): Promise<OriginData> {
  const databases = await Promise.all([...(await appDatabases()).keys()].map(dumpDatabase));
  return { databases, local: dumpLocal(), files: await dumpFiles() };
}

/** The sandbox's records here, or undefined when it never kept any (an origin no app ran on). */
export async function sandboxStore(): Promise<IDBDatabase | undefined> {
  const list = await indexedDB.databases?.().catch(() => undefined);
  if (list && !list.some((d) => d.name === DB_NAME)) return undefined;
  return openStore();
}

// --- Storing it, on the origin that takes it

/** Empties this origin of the app's own data (what packOrigin reads), the sandbox's records left as they are. */
export async function clearAppData(): Promise<void> {
  for (const name of (await appDatabases()).keys()) {
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.deleteDatabase(name);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
      // Another page holds it open: the carry checks there is none, so this is a failure to try again.
      r.onblocked = () => reject(new Error("blocked"));
    });
  }
  localStorage.clear();
  const root = (await navigator.storage.getDirectory()) as Directory;
  for await (const [name] of root.entries()) await root.removeEntry(name, { recursive: true });
}

async function restoreDatabase(d: DatabaseDump, existing: number | undefined): Promise<void> {
  // An app opens its database at the version it knows: a newer one here (the app ran here first) stays as it is.
  const open = indexedDB.open(d.name, Math.max(existing ?? 0, d.version));
  open.onupgradeneeded = () => {
    const tx = open.transaction!;
    for (const s of d.stores) {
      const store = open.result.objectStoreNames.contains(s.name)
        ? tx.objectStore(s.name)
        : open.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
      for (const i of s.indexes) {
        if (!store.indexNames.contains(i.name)) store.createIndex(i.name, i.keyPath, { unique: i.unique, multiEntry: i.multiEntry });
      }
    }
  };
  const db = await req(open);
  try {
    const stores = d.stores.filter((s) => db.objectStoreNames.contains(s.name) && s.values.length);
    if (!stores.length) return;
    const tx = db.transaction(stores.map((s) => s.name), "readwrite");
    for (const s of stores) {
      const store = tx.objectStore(s.name);
      s.values.forEach((value, i) => {
        // add, never put: a key taken here (or a unique index) keeps what is here, and the rest still go in.
        try {
          const r = store.keyPath === null ? store.add(value, s.keys[i]) : store.add(value);
          r.onerror = (e) => {
            e.preventDefault();
            e.stopPropagation();
          };
        } catch {
          // A record this store can't key (its key path differs here): left on the old origin.
        }
      });
    }
    await done(tx);
  } finally {
    db.close();
  }
}

async function restoreFiles(files: OriginData["files"]): Promise<void> {
  if (!files.length) return;
  const root = await navigator.storage.getDirectory();
  for (const { path, file } of files) {
    const parts = path.split("/");
    let dir = root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const name = parts.at(-1)!;
    const there = await dir.getFileHandle(name).catch(() => undefined);
    if (there) continue;
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await writable.write(file);
    await writable.close();
  }
}

/** Stores what the old origin handed over, beside what is here. Throws when any of it couldn't be stored. */
export async function unpackOrigin(data: OriginData): Promise<void> {
  const here = await appDatabases();
  for (const d of data.databases) await restoreDatabase(d, here.get(d.name));
  for (const [key, value] of data.local) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  await restoreFiles(data.files);
}

/**
 * What of `data` is missing here, by kind: every record key of every store, every localStorage key and every file path
 * it holds must be here, each item with its value and each file whole (onto an origin emptied first: carry.ts). Zeros: all of it is.
 */
export async function missingHere(data: OriginData): Promise<{ records: number; items: number; files: number }> {
  let records = 0;
  for (const d of data.databases) {
    const stores = d.stores.filter((s) => s.keys.length);
    if (!stores.length) continue;
    const db = await req(indexedDB.open(d.name));
    try {
      const names = stores.filter((s) => db.objectStoreNames.contains(s.name));
      records += stores.filter((s) => !db.objectStoreNames.contains(s.name)).reduce((n, s) => n + s.keys.length, 0);
      if (!names.length) continue;
      const tx = db.transaction(names.map((s) => s.name), "readonly");
      for (const s of names) {
        const store = tx.objectStore(s.name);
        const found = await Promise.all(s.keys.map((k) => req(store.count(k)).catch(() => 0)));
        records += found.filter((n) => n === 0).length;
      }
    } finally {
      db.close();
    }
  }
  const items = data.local.filter(([key, value]) => localStorage.getItem(key) !== value).length;
  let files = 0;
  if (data.files.length) {
    const root = await navigator.storage.getDirectory();
    for (const { path, file } of data.files) {
      const parts = path.split("/");
      let dir: FileSystemDirectoryHandle | undefined = root;
      for (const part of parts.slice(0, -1)) dir = await dir?.getDirectoryHandle(part).catch(() => undefined);
      const here = await (await dir?.getFileHandle(parts.at(-1)!).catch(() => undefined))?.getFile();
      if (here?.size !== file.size) files++;
    }
  }
  return { records, items, files };
}
