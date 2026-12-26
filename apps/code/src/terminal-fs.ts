// The window's folder as the terminal's Linux sees it at /workspace (linux.ts): an unkernel Fs, which its kernel
// serves to the guest over 9p, on the page's store.ts. Paths come normalised, with no "." or "..", so a guest path
// joined to the folder never leaves it. The extension's file system reports its own changes, so the guest's are reported
// here (`changed`), for the page to pass on (options/store-port.ts).
//
// The guest and the editor (this window's, or another's) share the store as programs share a disk: each write counts
// from when it was made, an append goes to the file's end as it is then, and a deleted file stays deleted for whoever
// has it open. The store keeps whole files, so writing each of the guest's through would store the whole file each
// time. An open file is read once instead, into a copy every fid on its path shares, and the guest's writes to it are
// kept as writes, for up to a second or until it syncs or closes the file. writeInto (store.ts) then makes them to
// whatever the file holds by then: that one place decides who wins.
//
// Linux's 9p client gets a file wrong that grows on this side: it takes everything past the size it first saw for zeros
// (netfs's zero_point, which a refreshed size doesn't move; Linux 7.3.8). So a file that grew here gets another inode
// number, for the guest to start on it afresh, and every file has version 0: the guest then reads an open one from
// here, never from its page cache. Mapped reads (git's of a big file) go through the page cache all the same, which is
// why the version alone isn't enough.
import type { Fs, FsAttr, FsFile } from "unkernel";
import { CHANGED, type ChangeType, CREATED, createDirectory, DELETED, DIRECTORY, FILE, type FileIdentity, type FileWrite, readDirectory, readFileEntry, remove, rename, sameFile, stat, StoreError, type StoreErrorCode, withWrites, writeFile, writeInto } from "./store";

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
  /** The file in the store that the copy is of, less `writes`, and when that was last checked. */
  stored: FileIdentity & { mtime: number; size: number };
  checked: number;
  refs: number;
  /** What the guest did to the copy and the store hasn't yet. */
  writes: FileWrite[];
  /** The guest removed or replaced it while open: nothing more is stored. */
  gone: boolean;
  /** When it wasn't in the store any more: deleted on this side, or renamed with the word of it (moved) still on its way. */
  missing?: number;
  /** A rename of it (or over it) under way: settles once its path and `gone` are final. */
  moving?: Promise<void>;
  /** Its bytes on their way to the store. */
  writing?: Promise<void>;
  /** Writes it back while it stays open. */
  timer?: ReturnType<typeof setTimeout>;
}

/** How long an open file's copy is used before the store is asked whether the file changed: as long as the guest trusts what it knows. */
const TRUSTED_MS = 1000;
/** How soon a write is in the store when the file stays open. */
const WRITE_BACK_MS = 1000;
/** How long a missing file's writes are kept for the word that it was renamed, which another window sends. */
const MISSING_MS = 5000;

/** git maps files over this size rather than reading them. */
const MAPPED = 32 * 1024;

const storedOf = (entry: FileIdentity & { mtime: number; data?: Uint8Array }) => ({ id: entry.id, ctime: entry.ctime, mtime: entry.mtime, size: entry.data?.length ?? 0 });

export type Change = { change: ChangeType; path: string };

export interface StoreFs extends Fs {
  /** Something else than the guest renamed `from`, a file or a folder, to `to` (store paths): what the guest has open there goes along. */
  moved(from: string, to: string): void;
}

/** The folder `root` of the store in `db` as an Fs. `changed` hears each change the guest makes, by store path; a rename's two come together. */
export function storeFs(db: IDBDatabase, root: string, changed: (changes: Change[]) => void): StoreFs {
  const at = (path: string) => (path === "/" ? root : root + path);
  /** Open files by path; one that's gone or missing is only in `held`. */
  const open = new Map<string, Open>();
  const held = new Set<Open>();
  /** By path, up to where the guest knows a file has bytes, and the inode number it has since it grew here (unkernel derives one from the path until then). */
  const known = new Map<string, { size: number; ino?: number }>();
  let lastIno = 0;

  /** The attributes of the file at `path` for a guest that looks it up; it gets a new inode number when it grew here. */
  const fileAttr = (path: string, { size, mtime, ctime }: { size: number; mtime: number; ctime: number }): FsAttr => {
    const before = known.get(path);
    const grew = before && size > before.size;
    // A program that has it open would never see its size change again (`tail -f` starts over each second), so a file too
    // small to be mapped gets its number once it's closed.
    if (!(grew && size <= MAPPED && open.has(path))) known.set(path, { size, ino: grew ? ++lastIno : before?.ino });
    const ino = known.get(path)?.ino;
    return { type: "file", size, mtimeMs: mtime, ctimeMs: ctime, version: 0, ino };
  };

  /** An open file isn't at its path any more: whoever has it open keeps the copy, and the path is free. */
  const release = (file: Open) => {
    clearTimeout(file.timer);
    file.timer = undefined;
    if (open.get(file.path) === file) open.delete(file.path);
  };
  /** The guest removed or replaced it. */
  const drop = (file: Open) => {
    file.gone = true;
    release(file);
  };
  /** The store doesn't have it. */
  const miss = (file: Open) => {
    file.missing = Date.now();
    release(file);
  };

  /** Reads an open file's copy again when the file changed here (`now`: without trusting it for a while); not while it holds writes of the guest's (flush does then). */
  const renew = async (file: Open, now = false) => {
    const busy = () => file.writes.length > 0 || file.gone || file.missing !== undefined || file.moving !== undefined || file.writing !== undefined;
    if (busy() || (!now && Date.now() - file.checked < TRUSTED_MS)) return;
    file.checked = Date.now();
    const { path } = file;
    const entry = await readFileEntry(db, path).catch((error) => {
      if (error instanceof StoreError) return undefined;
      throw error;
    });
    if (busy() || file.path !== path) return;
    if (!entry || !sameFile(entry, file.stored)) return miss(file);
    if (entry.mtime === file.stored.mtime && entry.data.length === file.stored.size) return;
    Object.assign(file, { buffer: entry.data, size: entry.data.length, mtime: entry.mtime, stored: storedOf(entry) });
  };

  const flush = async (file: Open): Promise<void> => {
    // A rename under way decides where it's written, or whether: wait for it, then write at the path it leaves. A
    // write under way may fail and leave its writes: wait for it, then make what's left.
    while (file.moving || file.writing) await (file.moving ?? file.writing);
    if (!file.writes.length || file.gone || file.missing !== undefined) return;
    clearTimeout(file.timer);
    file.timer = undefined;
    // The path it's written at: a rename may move the file on while the write is under way.
    const { path, writes } = file;
    file.writes = [];
    const data = file.buffer.slice(0, file.size);
    const written = writeInto(db, path, file.stored, writes, data);
    let again = false;
    let done!: () => void;
    file.writing = new Promise((resolve) => (done = resolve));
    try {
      const entry = await written;
      if (!entry) {
        file.writes = [...writes, ...file.writes];
        // Renamed since: its writes go there, once this one is over.
        if (file.path === path) miss(file);
        else again = true;
        return;
      }
      file.stored = storedOf(entry);
      file.checked = Date.now();
      if (!file.writes.length) file.mtime = entry.mtime;
      if (entry.data !== data) {
        // Somebody else wrote it too: the copy is what it holds now, with what the guest did meanwhile.
        file.buffer = withWrites(entry.data ?? new Uint8Array(), file.writes);
        file.size = file.buffer.length;
      }
      changed([{ change: CHANGED, path }]);
    } catch (error) {
      file.writes = [...writes, ...file.writes];
      throw error;
    } finally {
      file.writing = undefined;
      done();
      if (again) await flush(file);
    }
  };

  /** The open file the guest means by `path` now, if it's still the one the store has there: a name is looked up afresh, whoever has it open. */
  const lookUp = async (path: string): Promise<Open | undefined> => {
    const file = open.get(path);
    if (!file) return undefined;
    // Writes that can't be stored now stay in the copy.
    await flush(file).catch(() => {});
    await renew(file, true);
    return open.get(path);
  };

  /** The guest did `write` to the file's copy. */
  const note = (file: Open, write: FileWrite) => {
    file.mtime = write.at;
    // `moving`: what would replace it may fail, and it stays.
    if (file.gone && !file.moving) return;
    if (file.missing !== undefined && Date.now() - file.missing > MISSING_MS) {
      file.writes = [];
      return;
    }
    file.writes.push(write);
    if (file.missing !== undefined) return;
    // One that fails is tried again, and reported, when the guest syncs or closes the file.
    file.timer ??= setTimeout(() => {
      file.timer = undefined;
      flush(file).catch(() => {});
    }, WRITE_BACK_MS);
  };

  const resize = (file: Open, size: number) => {
    if (size > file.buffer.length) {
      const grown = new Uint8Array(Math.max(size, file.buffer.length * 2));
      grown.set(file.buffer.subarray(0, file.size));
      file.buffer = grown;
    } else if (size < file.size) {
      file.buffer.fill(0, size, file.size);
    }
    file.size = size;
  };
  /** The guest cut or extended the file: past `size`, and past what it knew, it takes it for zeros. */
  const truncate = (file: Open, size: number) => {
    resize(file, size);
    note(file, { at: Date.now(), size });
    const guest = known.get(file.path);
    if (guest && size < guest.size) guest.size = size;
  };

  /** Every open file at `path` or under it. */
  const openUnder = (path: string) => [...open.values()].filter((file) => file.path === path || file.path.startsWith(`${path}/`));

  const handle = (file: Open, append: boolean): FsFile => {
    // The guest goes on with the inode it opened, whatever number the path has since.
    const ino = known.get(file.path)?.ino;
    return {
      async read(offset, length) {
        await renew(file);
        return file.buffer.slice(offset, Math.min(offset + length, file.size));
      },
      async write(offset, data) {
        await renew(file);
        const start = append ? file.size : offset;
        if (start + data.length > file.size) resize(file, start + data.length);
        file.buffer.set(data, start);
        // A copy: `data` may be a view of the message it came in.
        note(file, { at: Date.now(), offset: append ? undefined : offset, data: data.slice() });
        // Where the guest takes it to have gone.
        const guest = known.get(file.path);
        if (guest && offset + data.length > guest.size) guest.size = offset + data.length;
        return data.length;
      },
      async getattr() {
        await renew(file);
        return { type: "file", size: file.size, mtimeMs: file.mtime, ctimeMs: file.ctime, version: 0, ino };
      },
      setattr(attr) {
        if (attr.size !== undefined) truncate(file, attr.size);
      },
      fsync: () => flush(file),
      async close() {
        await flush(file);
        if (--file.refs) return;
        if (file.missing !== undefined && file.writes.length) setTimeout(() => held.delete(file), MISSING_MS);
        else held.delete(file);
        if (open.get(file.path) === file) open.delete(file.path);
      },
    };
  };

  /** The file at `path`, open, from the copy already open there or else the store. */
  const acquire = async (path: string): Promise<Open> => {
    await lookUp(path);
    let file = open.get(path);
    if (!file) {
      const checked = Date.now();
      const entry = await guard(() => readFileEntry(db, path));
      // Another open of this path may have made its copy during the read: share that one.
      file = open.get(path);
      if (!file) {
        file = { path, buffer: entry.data, size: entry.data.length, ctime: entry.ctime, mtime: entry.mtime, stored: storedOf(entry), checked, refs: 0, writes: [], gone: false };
        open.set(path, file);
      }
    }
    file.refs++;
    held.add(file);
    return file;
  };

  const forget = (path: string) => {
    for (const file of openUnder(path)) drop(file);
  };

  return {
    moved(from, to) {
      for (const file of [...held]) {
        if (file.gone || (file.path !== from && !file.path.startsWith(`${from}/`))) continue;
        const path = to + file.path.slice(from.length);
        if (file.missing === undefined) {
          const other = open.get(path);
          if (open.get(file.path) === file) open.delete(file.path);
          file.path = path;
          // Opened by its new name before this was heard, it's the same file: each copy's writes go into it (writeInto).
          if (other && sameFile(other.stored, file.stored)) continue;
          if (other) drop(other);
          open.set(path, file);
          continue;
        }
        // Found missing before this was heard: it's this one if the store has it there.
        void readFileEntry(db, path).then(
          async (entry) => {
            if (file.gone || file.missing === undefined || !sameFile(entry, file.stored)) return;
            file.path = path;
            file.missing = undefined;
            if (file.refs && !open.has(path)) open.set(path, file);
            await flush(file);
          },
        ).catch(() => {});
      }
    },
    async getattr(path) {
      const full = at(path);
      const file = await lookUp(full);
      if (file) return fileAttr(full, file);
      const entry = await guard(() => stat(db, full));
      return entry.type === DIRECTORY ? { type: "dir", mtimeMs: entry.mtime, ctimeMs: entry.ctime } : fileAttr(full, entry);
    },
    async readdir(path) {
      const entries = await guard(() => readDirectory(db, at(path)));
      return entries.map(([name, type]) => ({ name, type: type === DIRECTORY ? "dir" : "file" }));
    },
    async open(path, flags) {
      const file = await acquire(at(path));
      if (flags.truncate) truncate(file, 0);
      return handle(file, flags.append);
    },
    async create(path, _mode, { append }) {
      const full = at(path);
      await guard(() => writeFile(db, full, new Uint8Array(), { create: true, overwrite: false }));
      // A new file: a copy still open from a file that was here before (moved or deleted outside this Fs) isn't its.
      forget(full);
      known.set(full, { size: 0, ino: known.get(full)?.ino });
      changed([{ change: CREATED, path: full }]);
      return handle(await acquire(full), append);
    },
    async mkdir(path, _mode) {
      await guard(() => createDirectory(db, at(path)));
      changed([{ change: CREATED, path: at(path) }]);
    },
    async remove(path, dir) {
      const full = at(path);
      // Not recursive: a folder must be empty, and the entry of the type asked for, both checked as it's removed (a save
      // may land in it, or a file take its place, after a check here).
      await guard(() => remove(db, full, { recursive: false, type: dir ? DIRECTORY : FILE }));
      forget(full);
      changed([{ change: DELETED, path: full }]);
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
      changed([
        { change: DELETED, path: source },
        { change: CREATED, path: target },
      ]);
    },
    async setattr(path, attr) {
      const full = at(path);
      // Modes, owners and times aren't kept; a size truncates or extends the file.
      if (attr.size === undefined) return void (await guard(() => stat(db, full)));
      const file = await acquire(full);
      truncate(file, attr.size);
      await handle(file, false).close!();
    },
  };
}
