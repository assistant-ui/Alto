// The Code app's files on this device: one IndexedDB database on the app's origin. The workspace's file system
// (extensions/workspace-fs/extension.ts, in the extension host's worker) reads and writes it, and so does the page: seed.ts fills seeded
// workspaces before the workbench starts, and options/secrets.ts keeps the workbench's secrets here. A path is the path of
// an `appos-device:` URI: "/" is the root, each folder in it a workspace ("/Workspace/src/index.ts").

/** Its "appos" is from before the Alto rename: workspaces and recent folders keep these URIs, so it stays. */
export const SCHEME = "appos-device";
/** The command the workspace's extension registers once its file system is (extension.ts). */
export const READY_COMMAND = "workspaceFs.ready";

/** vscode.FileType's values. */
export const FILE = 1;
export const DIRECTORY = 2;

/** vscode.FileChangeType's values. */
export const CHANGED = 1;
export const CREATED = 2;
export const DELETED = 3;
export type ChangeType = typeof CHANGED | typeof CREATED | typeof DELETED;

export interface Entry {
  type: typeof FILE | typeof DIRECTORY;
  ctime: number;
  mtime: number;
  size: number;
  data?: Uint8Array;
  /** A file's own, from when it was made, through writes and renames; none on a file from before files had one. */
  id: string | undefined;
}

/** What tells one file from another: its id, and its creation time for a file without one (files made together share that). */
export type FileIdentity = Pick<Entry, "id" | "ctime">;
export const sameFile = (a: FileIdentity, b: FileIdentity) => (a.id && b.id ? a.id === b.id : a.ctime === b.ctime);

/** Named as vscode.FileSystemError's factories, which extension.ts maps them to. */
export type StoreErrorCode = "FileNotFound" | "FileExists" | "FileNotADirectory" | "FileIsADirectory" | "NoPermissions" | "NotEmpty";

export class StoreError extends Error {
  constructor(
    readonly code: StoreErrorCode,
    readonly path: string,
  ) {
    super(`${code}: ${path}`);
  }
}

const FILES = "files";
const SEEDS = "seeds";
const SECRETS = "secrets";
/** The files store's index on Entry.type. */
const BY_TYPE = "type";

const ROOT: Entry = { type: DIRECTORY, ctime: 0, mtime: 0, size: 0, id: undefined };

export function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("code", 2);
    open.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) for (const name of [FILES, SEEDS, SECRETS]) open.result.createObjectStore(name);
      // v2: entries by type, so Quick Open lists files from keys alone (pathsUnder) rather than reading every file.
      if (event.oldVersion < 2) open.transaction!.objectStore(FILES).createIndex(BY_TYPE, "type");
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** Runs `fn` in one transaction and resolves with its result once the transaction commits. */
async function transact<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T>): Promise<T> {
  const t = db.transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("The transaction was aborted."));
  });
  try {
    const result = await fn(t);
    await done;
    return result;
  } catch (error) {
    try {
      t.abort();
    } catch {
      // It had finished already.
    }
    // The abort rejects `done` too; the error that caused it is the one to report.
    await done.catch(() => {});
    throw error;
  }
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const prefixOf = (dir: string) => (dir === "/" ? "/" : `${dir}/`);
/** Every path under `dir`, at any depth. */
const under = (dir: string) => IDBKeyRange.bound(prefixOf(dir), `${prefixOf(dir)}￿`);

async function get(files: IDBObjectStore, path: string): Promise<Entry | undefined> {
  return path === "/" ? ROOT : request<Entry | undefined>(files.get(path));
}

async function directory(files: IDBObjectStore, path: string): Promise<void> {
  const entry = await get(files, path);
  if (!entry) throw new StoreError("FileNotFound", path);
  if (entry.type !== DIRECTORY) throw new StoreError("FileNotADirectory", path);
}

async function removeTree(files: IDBObjectStore, path: string) {
  await request(files.delete(path));
  await request(files.delete(under(path)));
}

/** A file's or folder's whole record, a file's bytes included. */
async function entryOf(db: IDBDatabase, path: string): Promise<Entry> {
  return transact(db, [FILES], "readonly", async (t) => {
    const entry = await get(t.objectStore(FILES), path);
    if (!entry) throw new StoreError("FileNotFound", path);
    return entry;
  });
}

/** A file's or folder's type, times and size, without a file's bytes. */
export async function stat(db: IDBDatabase, path: string): Promise<Omit<Entry, "data" | "id">> {
  const { type, ctime, mtime, size } = await entryOf(db, path);
  return { type, ctime, mtime, size };
}

/** The names in a folder, each with its type. */
export async function readDirectory(db: IDBDatabase, path: string): Promise<[string, Entry["type"]][]> {
  return transact(db, [FILES], "readonly", async (t) => {
    const files = t.objectStore(FILES);
    await directory(files, path);
    const prefix = prefixOf(path);
    // Types from the type index, as pathsUnder does, rather than reading each child's record.
    const [keys, dirs] = await Promise.all([request(files.getAllKeys(under(path))), request(files.index(BY_TYPE).getAllKeys(DIRECTORY))]);
    const folders = new Set(dirs.map(String));
    return keys
      .map(String)
      .filter((key) => !key.slice(prefix.length).includes("/"))
      .map((key): [string, Entry["type"]] => [key.slice(prefix.length), folders.has(key) ? DIRECTORY : FILE]);
  });
}

export async function createDirectory(db: IDBDatabase, path: string): Promise<void> {
  await transact(db, [FILES], "readwrite", async (t) => {
    const files = t.objectStore(FILES);
    if (await get(files, path)) throw new StoreError("FileExists", path);
    await directory(files, parentOf(path));
    const now = Date.now();
    await request(files.put({ type: DIRECTORY, ctime: now, mtime: now, size: 0, id: undefined } satisfies Entry, path));
  });
}

/** Makes the folder at `path`, and any folder above it, unless there's one already. */
export async function ensureDirectory(db: IDBDatabase, path: string): Promise<void> {
  await transact(db, [FILES], "readwrite", async (t) => {
    const files = t.objectStore(FILES);
    const now = Date.now();
    for (let at = path.indexOf("/", 1); ; at = path.indexOf("/", at + 1)) {
      const dir = at < 0 ? path : path.slice(0, at);
      const entry = await get(files, dir);
      if (entry && entry.type !== DIRECTORY) throw new StoreError("FileNotADirectory", dir);
      if (!entry) await request(files.put({ type: DIRECTORY, ctime: now, mtime: now, size: 0, id: undefined } satisfies Entry, dir));
      if (at < 0) return;
    }
  });
}

/** A file's bytes with its times. */
export async function readFileEntry(db: IDBDatabase, path: string): Promise<{ data: Uint8Array; mtime: number } & FileIdentity> {
  const entry = await entryOf(db, path);
  if (entry.type === DIRECTORY) throw new StoreError("FileIsADirectory", path);
  return { data: entry.data ?? new Uint8Array(), id: entry.id, ctime: entry.ctime, mtime: entry.mtime };
}

export async function readFile(db: IDBDatabase, path: string): Promise<Uint8Array> {
  return (await readFileEntry(db, path)).data;
}

/** Writes a file as vscode.FileSystemProvider.writeFile does. Resolves true when it made a new file. */
export async function writeFile(db: IDBDatabase, path: string, data: Uint8Array, options: { create: boolean; overwrite: boolean }): Promise<boolean> {
  return transact(db, [FILES], "readwrite", async (t) => {
    const files = t.objectStore(FILES);
    const existing = await get(files, path);
    if (existing?.type === DIRECTORY) throw new StoreError("FileIsADirectory", path);
    if (!existing && !options.create) throw new StoreError("FileNotFound", path);
    if (existing && options.create && !options.overwrite) throw new StoreError("FileExists", path);
    await directory(files, parentOf(path));
    const now = Date.now();
    // Later than what it replaces, as writeInto's.
    const mtime = existing ? Math.max(now, existing.mtime + 1) : now;
    await request(files.put({ type: FILE, ctime: existing?.ctime ?? now, mtime, size: data.byteLength, data, id: existing ? existing.id : crypto.randomUUID() } satisfies Entry, path));
    return !existing;
  });
}

/** One change to an open file's bytes, and when it was made: bytes written at `offset`, or at the end when it has none, or a cut (or zeros) to `size`. */
export type FileWrite = { at: number } & ({ offset?: number; data: Uint8Array } | { size: number });

/** `data` with `writes` made to it, in their order. */
export function withWrites(data: Uint8Array, writes: FileWrite[]): Uint8Array {
  let size = data.length;
  let buffer = data;
  const resize = (to: number) => {
    if (to > buffer.length || buffer === data) {
      const grown = new Uint8Array(to > buffer.length ? Math.max(to, buffer.length * 2) : buffer.length);
      grown.set(buffer.subarray(0, Math.min(size, to)));
      buffer = grown;
    } else if (to < size) {
      buffer.fill(0, to, size);
    }
    size = to;
  };
  for (const write of writes) {
    if ("size" in write) {
      resize(write.size);
      continue;
    }
    const start = write.offset ?? size;
    resize(Math.max(size, start + write.data.length));
    buffer.set(write.data, start);
  }
  return buffer.slice(0, size);
}

/**
 * Makes `writes` to the file at `path` that was read as `from`, as one disk would have it whoever else wrote meanwhile:
 * a write goes onto what the file holds now, unless the file was saved after it (the later one stays); an append is
 * undone only by a later cut of the same program's, it goes to the end. Resolves the file as it is then, or undefined, with nothing written, when it's
 * gone: deleted, or another file made in its place. `data` is `from` with the writes made to it.
 */
export async function writeInto(db: IDBDatabase, path: string, from: FileIdentity & Pick<Entry, "mtime" | "size">, writes: FileWrite[], data: Uint8Array): Promise<Entry | undefined> {
  return transact(db, [FILES], "readwrite", async (t) => {
    const files = t.objectStore(FILES);
    const entry = await get(files, path);
    if (entry?.type !== FILE || !sameFile(entry, from)) return undefined;
    if (entry.mtime !== from.mtime || entry.size !== from.size) {
      const cut = writes.map((write) => write.at < entry.mtime && "size" in write).lastIndexOf(true);
      const due = writes.filter((write, i) => write.at >= entry.mtime || (i > cut && !("size" in write) && write.offset === undefined));
      if (!due.length) return entry;
      data = withWrites(entry.data ?? new Uint8Array(), due);
    }
    // Later than what it replaces, whatever the clock says: a time and size seen before mean the same bytes.
    const written: Entry = { type: FILE, ctime: entry.ctime, mtime: Math.max(Date.now(), entry.mtime + 1), size: data.length, data, id: entry.id };
    await request(files.put(written, path));
    return written;
  });
}

/** Whether anything is in the folder `path`. */
const hasChildren = async (files: IDBObjectStore, path: string) => (await request(files.getKey(under(path)))) !== undefined;

/**
 * Deletes a file, or a folder with everything in it; not `recursive`, only an empty one (NotEmpty), and with `type`,
 * only an entry of that type (FileNotADirectory, FileIsADirectory), checked as it's deleted.
 */
export async function remove(db: IDBDatabase, path: string, options: { recursive?: boolean; type?: Entry["type"] } = {}): Promise<void> {
  await transact(db, [FILES], "readwrite", async (t) => {
    const files = t.objectStore(FILES);
    const entry = await get(files, path);
    if (path === "/" || !entry) throw new StoreError("FileNotFound", path);
    if (options.type !== undefined && entry.type !== options.type) throw new StoreError(options.type === DIRECTORY ? "FileNotADirectory" : "FileIsADirectory", path);
    if (options.recursive === false && (await hasChildren(files, path))) throw new StoreError("NotEmpty", path);
    await removeTree(files, path);
  });
}

/**
 * Moves a file or folder (with everything in it) to `to`. `emptyOnly`: as rename(2) has it, checked as it's replaced
 * (a save may land there after a check outside): a folder it replaces must be empty (NotEmpty), and a file replaces
 * only a file, a folder only a folder (FileIsADirectory, FileNotADirectory).
 */
export async function rename(db: IDBDatabase, from: string, to: string, options: { overwrite: boolean; emptyOnly?: boolean }): Promise<void> {
  await transact(db, [FILES], "readwrite", async (t) => {
    const files = t.objectStore(FILES);
    const entry = await get(files, from);
    if (from === "/" || !entry) throw new StoreError("FileNotFound", from);
    const replaced = await get(files, to);
    if (replaced) {
      if (!options.overwrite) throw new StoreError("FileExists", to);
      if (options.emptyOnly && replaced.type === DIRECTORY && entry.type !== DIRECTORY) throw new StoreError("FileIsADirectory", to);
      if (options.emptyOnly && replaced.type !== DIRECTORY && entry.type === DIRECTORY) throw new StoreError("FileNotADirectory", to);
      if (options.emptyOnly && (await hasChildren(files, to))) throw new StoreError("NotEmpty", to);
      await removeTree(files, to);
    }
    await directory(files, parentOf(to));
    const [keys, entries] = await Promise.all([request(files.getAllKeys(under(from))), request<Entry[]>(files.getAll(under(from)))]);
    await removeTree(files, from);
    await request(files.put(entry, to));
    await Promise.all(keys.map((key, i) => request(files.put(entries[i], to + String(key).slice(from.length)))));
  });
}

/** The path of every file under the folder `dir`, at any depth, read from keys alone: what Quick Open goes through (extension.ts). */
export async function pathsUnder(db: IDBDatabase, dir: string): Promise<string[]> {
  return transact(db, [FILES], "readonly", async (t) => {
    const files = t.objectStore(FILES);
    const [keys, dirs] = await Promise.all([request(files.getAllKeys(under(dir))), request(files.index(BY_TYPE).getAllKeys(DIRECTORY))]);
    const folders = new Set(dirs.map(String));
    return keys.map(String).filter((path) => !folders.has(path));
  });
}

/** Every file under the folder `dir`, at any depth, with its path and contents: what text search goes through (extension.ts). */
export async function filesUnder(db: IDBDatabase, dir: string): Promise<[string, Entry][]> {
  return transact(db, [FILES], "readonly", async (t) => {
    const files = t.objectStore(FILES);
    const [keys, entries] = await Promise.all([request(files.getAllKeys(under(dir))), request<Entry[]>(files.getAll(under(dir)))]);
    return entries.flatMap((entry, i): [string, Entry][] => (entry.type === FILE ? [[String(keys[i]), entry]] : []));
  });
}

/** The hash of the seed last written to the workspace `name`, if that workspace is still there. */
export async function seedOf(db: IDBDatabase, name: string): Promise<string | undefined> {
  return transact(db, [FILES, SEEDS], "readonly", async (t) => {
    if (!(await get(t.objectStore(FILES), `/${name}`))) return undefined;
    return request<string | undefined>(t.objectStore(SEEDS).get(name));
  });
}

/** Replaces the workspace `name` with `files` (paths relative to it), and remembers `hash` as its seed. */
export async function writeSeed(db: IDBDatabase, name: string, files: Map<string, Uint8Array>, hash: string): Promise<void> {
  await transact(db, [FILES, SEEDS], "readwrite", async (t) => {
    const store = t.objectStore(FILES);
    const root = `/${name}`;
    await removeTree(store, root);
    const now = Date.now();
    const dirs = new Set([root]);
    for (const path of files.keys()) {
      for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) dirs.add(`${root}/${path.slice(0, at)}`);
    }
    for (const dir of dirs) await request(store.put({ type: DIRECTORY, ctime: now, mtime: now, size: 0, id: undefined } satisfies Entry, dir));
    for (const [path, data] of files) await request(store.put({ type: FILE, ctime: now, mtime: now, size: data.byteLength, data, id: crypto.randomUUID() } satisfies Entry, `${root}/${path}`));
    await request(t.objectStore(SEEDS).put(hash, name));
  });
}

// The workbench's secrets (its ISecretStorageProvider, options/secrets.ts).

export const getSecret = (db: IDBDatabase, key: string) =>
  transact(db, [SECRETS], "readonly", (t) => request<string | undefined>(t.objectStore(SECRETS).get(key)));
export const setSecret = (db: IDBDatabase, key: string, value: string) =>
  transact(db, [SECRETS], "readwrite", async (t) => void (await request(t.objectStore(SECRETS).put(value, key))));
export const deleteSecret = (db: IDBDatabase, key: string) =>
  transact(db, [SECRETS], "readwrite", async (t) => void (await request(t.objectStore(SECRETS).delete(key))));
export const secretKeys = (db: IDBDatabase) =>
  transact(db, [SECRETS], "readonly", async (t) => (await request(t.objectStore(SECRETS).getAllKeys())).map(String));
