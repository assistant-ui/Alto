// The repository's files (HEAD, config, refs/, objects/, packs) in the
// LiveWorker's own SQLite, as isomorphic-git reads and writes them. Each file
// is one row plus its bytes in parts of at most 1 MB (a SQLite value holds at
// most 2 MB), so a pack can be larger than one value (a push brings up to
// GIT_PUSH_MAX in body.ts). Directories aren't stored: a file's parents exist
// while it does. Writes go straight to SQLite; the sync methods let a caller
// read and update refs in one transaction.
//
// A file can also be written a part at a time (a push's pack as it streams in,
// intake.ts): its parts are there before its row, and it's a file only once
// its row is (commitSync). Until then git_unfinished has it, with when it
// started, so one whose writer stopped is dropped (sweepSync) by any request.
//
// Which files there are (and their sizes) is also kept in memory, read once:
// isomorphic-git asks whether paths exist far more often than it reads them
// (every call stats the git folder, every object read looks for a loose
// object and lists the packs), and asking SQLite each time made every call
// cost as much as the repository has files.

import { clean, fail, stats, utf8 } from "../shared/fs";
import { checkNewRef, GITDIR, PACKS, StoreFull, TooManyRefs } from "../shared/refs";

/** The slice of a Durable Object's SQLite this needs. */
export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/**
 * The files a repository may hold, loose objects and refs: every one is in memory while it's open (Index), and 600,000
 * tiny blobs left one unopenable in a 128 MB isolate. Every new file is checked here, whichever route makes it. Packs,
 * their indexes and refs have PACK_ROOM past it, so a full repository still takes a push, a new branch included; and
 * the backend packs loose objects as a repository nears it (index.ts, Repo.packLoose), so it rarely gets there. Deletes
 * and changes to a file that's there always go.
 */
export const FILES_MAX = 100_000;
const PACK_ROOM = 1_000;
/**
 * The branches and tags a repository may hold (assistant-ui's mirror has some 11,700), checked here with the files so
 * every route that makes a ref meets it: each is listed and read on every fetch, so 100,000 of them cost each reader
 * seconds. Moving or deleting one always goes.
 */
export const REFS_MAX = 20_000;

/** How a file is cut into rows: part `idx` holds its bytes from idx × PART. */
export const PART = 1024 * 1024;
/** Every file's size by path, and each folder's children with how many files are under each. */
class Index {
  files = new Map<string, number>();
  dirs = new Map<string, Map<string, number>>();

  /** Counts `path` into its folders (`by` 1) or out of them (-1). */
  link(path: string, by: 1 | -1) {
    let child = path;
    while (child !== "/") {
      const i = child.lastIndexOf("/");
      const dir = child.slice(0, i) || "/";
      const name = child.slice(i + 1);
      let kids = this.dirs.get(dir);
      if (!kids) this.dirs.set(dir, (kids = new Map()));
      const n = (kids.get(name) ?? 0) + by;
      if (n > 0) kids.set(name, n);
      else kids.delete(name);
      if (!kids.size) this.dirs.delete(dir);
      child = dir;
    }
  }

  set(path: string, size: number) {
    if (!this.files.has(path)) this.link(path, 1);
    this.files.set(path, size);
  }

  delete(path: string): boolean {
    if (!this.files.delete(path)) return false;
    this.link(path, -1);
    return true;
  }
}

export class SqlFs {
  #index?: Index;
  /** Goes up with every change of a file that isn't an object: a ref, or HEAD (Repo.refs). */
  refsAt = 0;
  #changed(path: string) {
    if (!path.startsWith(`${GITDIR}/objects/`)) this.refsAt++;
  }

  constructor(private sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS git_files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, parts INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS git_parts (path TEXT NOT NULL, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, idx))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS git_unfinished (path TEXT PRIMARY KEY, at INTEGER NOT NULL)`);
  }

  private get index(): Index {
    if (!this.#index) {
      const index = new Index();
      for (const r of this.sql.exec(`SELECT path, size FROM git_files`).toArray()) index.set(r.path as string, Number(r.size));
      this.#index = index;
    }
    return this.#index;
  }

  /** Reads the list of files again from SQLite (after a transaction that rolled back). */
  forget() {
    this.#index = undefined;
    this.refsAt++;
  }

  /** Nothing waits: every write is in SQLite already. */
  async flush() {}

  readSync(p: string): Uint8Array | undefined {
    const path = clean(p);
    const size = this.index.files.get(path);
    if (size === undefined) return undefined;
    const rows = this.sql.exec(`SELECT data FROM git_parts WHERE path = ? ORDER BY idx`, path).toArray();
    if (rows.length === 1) return new Uint8Array(rows[0].data as ArrayBuffer);
    const out = new Uint8Array(size);
    let at = 0;
    for (const r of rows) {
      const part = new Uint8Array(r.data as ArrayBuffer);
      out.set(part, at);
      at += part.byteLength;
    }
    return out;
  }

  writeSync(p: string, data: Uint8Array | string) {
    const path = clean(p);
    this.#changed(path);
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const index = this.index;
    if (index.files.has(path)) this.sql.exec(`DELETE FROM git_parts WHERE path = ?`, path);
    else {
      this.#room(path);
      checkNewRef(path, { isFile: (p) => index.files.has(p), hasFilesUnder: (p) => index.dirs.has(p) });
    }
    let idx = 0;
    // Each part a view of `bytes`, not a copy: SQLite takes its bytes as the statement runs.
    for (let at = 0; at < bytes.byteLength || idx === 0; at += PART, idx++) {
      this.sql.exec(`INSERT INTO git_parts (path, idx, data) VALUES (?, ?, ?)`, path, idx, bytes.subarray(at, at + PART));
    }
    this.sql.exec(`INSERT OR REPLACE INTO git_files (path, size, parts) VALUES (?, ?, ?)`, path, bytes.byteLength, idx);
    index.set(path, bytes.byteLength);
  }

  deleteSync(p: string): boolean {
    const path = clean(p);
    if (!this.index.delete(path)) return false;
    this.#changed(path);
    this.sql.exec(`DELETE FROM git_parts WHERE path = ?`, path);
    this.sql.exec(`DELETE FROM git_files WHERE path = ?`, path);
    return true;
  }

  /** A file to be written a part at a time, started `at` (ms): its parts are dropped if it's never finished. */
  beginSync(p: string, at: number) {
    this.sql.exec(`INSERT OR REPLACE INTO git_unfinished (path, at) VALUES (?, ?)`, clean(p), at);
  }

  /** Part `idx` of a file being written a part at a time (or of any file): written now, the file not yet. */
  writePartSync(p: string, idx: number, data: Uint8Array) {
    this.sql.exec(`INSERT OR REPLACE INTO git_parts (path, idx, data) VALUES (?, ?, ?)`, clean(p), idx, data);
  }

  /** Part `idx` of a file, or of one being written. */
  partSync(p: string, idx: number): Uint8Array | undefined {
    const row = this.sql.exec(`SELECT data FROM git_parts WHERE path = ? AND idx = ?`, clean(p), idx).toArray()[0];
    return row && new Uint8Array(row.data as ArrayBuffer);
  }

  /** A file written a part at a time, `size` bytes in `parts` parts, made a file. */
  commitSync(p: string, size: number, parts: number) {
    const path = clean(p);
    if (!this.index.files.has(path)) this.#room(path);
    this.sql.exec(`INSERT OR REPLACE INTO git_files (path, size, parts) VALUES (?, ?, ?)`, path, size, parts);
    this.sql.exec(`DELETE FROM git_unfinished WHERE path = ?`, path);
    this.index.set(path, size);
  }

  /** The parts of a file being written, dropped (never a file's: one with a row stays). */
  dropPartsSync(p: string) {
    const path = clean(p);
    if (!this.index.files.has(path)) this.sql.exec(`DELETE FROM git_parts WHERE path = ?`, path);
    this.sql.exec(`DELETE FROM git_unfinished WHERE path = ?`, path);
  }

  /** Files being written that started before `before` (ms), dropped: their writer stopped. A query of an index when there are none. */
  sweepSync(before: number) {
    for (const r of this.sql.exec(`SELECT path FROM git_unfinished WHERE at < ?`, before).toArray()) this.dropPartsSync(r.path as string);
  }

  /** How many files there are (FILES_MAX bounds it). */
  get count(): number {
    return this.index.files.size;
  }

  /** Loose objects' ids, up to `limit` of them and about `bytes` (as stored, compressed), for Repo.packLoose. */
  looseSync(limit: number, bytes: number): string[] {
    const oids: string[] = [];
    let total = 0;
    const root = `${GITDIR}/objects`;
    for (const dir of this.listSync(root)) {
      if (!/^[0-9a-f]{2}$/.test(dir)) continue;
      for (const name of this.listSync(`${root}/${dir}`)) {
        if (!/^[0-9a-f]{38}$/.test(name)) continue;
        const size = this.index.files.get(`${root}/${dir}/${name}`) ?? 0;
        if (oids.length && (oids.length >= limit || total + size > bytes)) return oids;
        oids.push(dir + name);
        total += size;
      }
    }
    return oids;
  }

  /** Throws StoreFull when a new file at `path` would pass FILES_MAX (a pack's or a ref's, FILES_MAX and PACK_ROOM). */
  #room(path: string) {
    const ref = path.startsWith(`${GITDIR}/refs/`);
    const max = FILES_MAX + (ref || path.startsWith(`${PACKS}/`) ? PACK_ROOM : 0);
    if (this.index.files.size >= max) throw new StoreFull(FILES_MAX);
    if (ref && (this.index.dirs.get(GITDIR)?.get("refs") ?? 0) >= REFS_MAX) throw new TooManyRefs(REFS_MAX);
  }

  /** A file's size, or undefined when there's none. */
  sizeSync(p: string): number | undefined {
    return this.index.files.get(clean(p));
  }

  /** The names directly in a folder (none when nothing is under it). */
  listSync(p: string): string[] {
    return this.children(clean(p)) ?? [];
  }

  /** The names directly in a folder; undefined when nothing is under it. */
  private children(path: string): string[] | undefined {
    const kids = this.index.dirs.get(path);
    return kids ? [...kids.keys()] : undefined;
  }

  private isDir(path: string) {
    return path === "/" || this.index.dirs.has(path);
  }

  /** Bytes the repository takes. */
  get size(): number {
    let n = 0;
    for (const s of this.index.files.values()) n += s;
    return n;
  }

  promises = {
    readFile: async (p: string, opts?: unknown) => {
      const data = this.readSync(p);
      if (!data) throw fail(this.isDir(clean(p)) ? "EISDIR" : "ENOENT", clean(p));
      return utf8(opts) ? new TextDecoder().decode(data) : data;
    },
    writeFile: async (p: string, data: Uint8Array | string) => {
      // Written before this returns, so no copy: isomorphic-git may reuse its buffers after, and a pushed pack is held
      // once, not twice.
      this.writeSync(p, data);
    },
    unlink: async (p: string) => {
      if (!this.deleteSync(p)) throw fail("ENOENT", clean(p));
    },
    readdir: async (p: string) => {
      const path = clean(p);
      if (this.index.files.has(path)) throw fail("ENOTDIR", path);
      const names = this.children(path);
      if (!names) throw fail("ENOENT", path);
      return names;
    },
    // Folders exist while something is in them.
    mkdir: async (_p: string) => {},
    rmdir: async (p: string) => {
      if (this.children(clean(p))) throw fail("ENOTEMPTY", clean(p));
    },
    stat: async (p: string) => {
      const path = clean(p);
      const size = this.index.files.get(path);
      if (size !== undefined) return stats("file", size);
      if (this.isDir(path)) return stats("dir", 0);
      throw fail("ENOENT", path);
    },
    lstat: async (p: string) => this.promises.stat(p),
    readlink: async (p: string) => {
      throw fail("ENOENT", clean(p));
    },
    symlink: async (_target: string, p: string) => {
      throw fail("EPERM", clean(p));
    },
  };
}
