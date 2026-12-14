// The window's folder as the terminal's Linux sees it at /workspace (linux.ts): an unkernel Fs, which its kernel
// serves to the guest over 9p, on the page's store.ts. Paths come normalised, with no "." or "..", so a guest path
// joined to the folder never leaves it. The store keeps whole files, so an open file is read once and written back
// when the guest syncs or closes it; every fid on one path shares that copy. The extension's file system reports its
// own changes, so the guest's are reported here (`changed`), for the page to pass on (options/store-port.ts).
import type { Fs, FsAttr, FsFile } from "unkernel";
import { CHANGED, type ChangeType, CREATED, createDirectory, DELETED, DIRECTORY, type Entry, FILE, readDirectory, readFileEntry, remove, rename, stat, StoreError, type StoreErrorCode, writeFile } from "./store";

const ERRNO: Record<StoreErrorCode, string> = { FileNotFound: "ENOENT", FileExists: "EEXIST", FileNotADirectory: "ENOTDIR", FileIsADirectory: "EISDIR", NoPermissions: "EACCES", NotEmpty: "ENOTEMPTY" };

/** An error the guest gets as `code`, the way unkernel reads Node's fs errors. */
const errno = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });

/** Runs a store call, with its StoreErrors as the errnos they mean. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw error instanceof StoreError ? errno(ERRNO[error.code], error.path) : error;
  }
}

/** A file the guest has open: its bytes up to `size`, in a buffer that grows by doubling. */
interface Open {
  path: string;
  buffer: Uint8Array;
  size: number;
  ctime: number;
  mtime: number;
  refs: number;
  dirty: boolean;
  /** Removed or replaced while open: nothing is written back. */
  gone: boolean;
  /** A rename of it (or over it) under way: settles once its path and `gone` are final. */
  moving?: Promise<void>;
}

const attrOf = (entry: Entry): FsAttr => ({ type: entry.type === DIRECTORY ? "dir" : "file", size: entry.size, mtimeMs: entry.mtime, ctimeMs: entry.ctime });
const openAttrOf = (file: Open): FsAttr => ({ type: "file", size: file.size, mtimeMs: file.mtime, ctimeMs: file.ctime });

/** The folder `root` of the store in `db` as an Fs. `changed` hears each change the guest makes, by store path. */
export function storeFs(db: IDBDatabase, root: string, changed: (type: ChangeType, path: string) => void): Fs {
  const at = (path: string) => (path === "/" ? root : root + path);
  const open = new Map<string, Open>();

  const resize = (file: Open, size: number) => {
    if (size > file.buffer.length) {
      const grown = new Uint8Array(Math.max(size, file.buffer.length * 2));
      grown.set(file.buffer.subarray(0, file.size));
      file.buffer = grown;
    } else if (size < file.size) {
      file.buffer.fill(0, size, file.size);
    }
    file.size = size;
    file.mtime = Date.now();
    file.dirty = true;
  };

  const flush = async (file: Open) => {
    // A rename under way decides where it's written, or whether: wait for it, then write at the path it leaves.
    while (file.moving) await file.moving;
    if (!file.dirty || file.gone) return;
    file.dirty = false;
    // The path it's written at: a rename may move the file on while the write is under way.
    const { path } = file;
    const created = await guard(() => writeFile(db, path, file.buffer.slice(0, file.size), { create: true, overwrite: true }));
    changed(created ? CREATED : CHANGED, path);
  };

  /** Every open file at `path` or under it. */
  const openUnder = (path: string) => [...open.values()].filter((file) => file.path === path || file.path.startsWith(`${path}/`));

  const handle = (file: Open): FsFile => ({
    read: (offset, length) => file.buffer.slice(offset, Math.min(offset + length, file.size)),
    write(offset, data) {
      if (offset + data.length > file.size) resize(file, offset + data.length);
      file.buffer.set(data, offset);
      file.mtime = Date.now();
      file.dirty = true;
      return data.length;
    },
    getattr: () => openAttrOf(file),
    setattr(attr) {
      if (attr.size !== undefined) resize(file, attr.size);
    },
    fsync: () => flush(file),
    async close() {
      await flush(file);
      if (--file.refs === 0 && open.get(file.path) === file) open.delete(file.path);
    },
  });

  /** The file at `path`, open, from the copy already open there or else the store (`data`, when known). */
  const acquire = async (path: string, data?: Uint8Array): Promise<Open> => {
    let file = open.get(path);
    if (!file) {
      const now = Date.now();
      const stored = data ? { data, ctime: now, mtime: now } : await guard(() => readFileEntry(db, path));
      // Another open of this path may have made its copy during the read: share that one.
      file = open.get(path);
      if (!file) {
        file = { path, buffer: stored.data, size: stored.data.length, ctime: stored.ctime, mtime: stored.mtime, refs: 0, dirty: false, gone: false };
        open.set(path, file);
      }
    }
    file.refs++;
    return file;
  };

  const forget = (path: string) => {
    for (const file of openUnder(path)) {
      file.gone = true;
      open.delete(file.path);
    }
  };

  return {
    async getattr(path) {
      const file = open.get(at(path));
      if (file) return openAttrOf(file);
      return attrOf(await guard(() => stat(db, at(path))));
    },
    async readdir(path) {
      const entries = await guard(() => readDirectory(db, at(path)));
      return entries.map(([name, type]) => ({ name, type: type === DIRECTORY ? "dir" : "file" }));
    },
    async open(path, flags) {
      const file = await acquire(at(path));
      if (flags.truncate) resize(file, 0);
      return handle(file);
    },
    async create(path, _mode) {
      const full = at(path);
      await guard(() => writeFile(db, full, new Uint8Array(), { create: true, overwrite: false }));
      // A new file: a copy still open from a file that was here before (moved or deleted outside this Fs) isn't its.
      forget(full);
      changed(CREATED, full);
      return handle(await acquire(full, new Uint8Array()));
    },
    async mkdir(path, _mode) {
      await guard(() => createDirectory(db, at(path)));
      changed(CREATED, at(path));
    },
    async remove(path, dir) {
      const full = at(path);
      // Not recursive: a folder must be empty, and the entry of the type asked for, both checked as it's removed (a save
      // may land in it, or a file take its place, after a check here).
      await guard(() => remove(db, full, { recursive: false, type: dir ? DIRECTORY : FILE }));
      forget(full);
      changed(DELETED, full);
    },
    async rename(from, to) {
      const [source, target] = [at(from), at(to)];
      if (source === target) return void (await guard(() => stat(db, source)));
      // Open files move before the move's transaction starts: what it replaces writes nothing back, and files open
      // under the old path go on under the new one. A move that fails puts them back. A flush (close, fsync) begun
      // meanwhile waits for the move to settle, so it writes at the path the file ends up at, never at the target of a
      // move that failed.
      const replaced = openUnder(target);
      const moved = openUnder(source);
      const place = (files: Open[], from: string, to: string) => {
        for (const file of files) open.delete(file.path);
        for (const file of files) open.set((file.path = to + file.path.slice(from.length)), file);
      };
      for (const file of replaced) {
        file.gone = true;
        open.delete(file.path);
      }
      place(moved, source, target);
      let settle!: () => void;
      const settled = new Promise<void>((resolve) => (settle = resolve));
      for (const file of [...replaced, ...moved]) file.moving = settled;
      try {
        // What it replaces is checked in the move's own transaction (emptyOnly): a file saved there meanwhile stays.
        await guard(() => rename(db, source, target, { overwrite: true, emptyOnly: true }));
      } catch (error) {
        place(moved, target, source);
        for (const file of replaced) {
          if (open.has(file.path)) continue;
          file.gone = false;
          open.set(file.path, file);
        }
        throw error;
      } finally {
        for (const file of [...replaced, ...moved]) if (file.moving === settled) file.moving = undefined;
        settle();
      }
      changed(DELETED, source);
      changed(CREATED, target);
    },
    async setattr(path, attr) {
      const full = at(path);
      // Modes, owners and times aren't kept; a size truncates or extends the file.
      if (attr.size === undefined) return void (await guard(() => stat(db, full)));
      const file = await acquire(full);
      resize(file, attr.size);
      await handle(file).close!();
    },
  };
}
