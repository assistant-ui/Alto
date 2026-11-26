// The repository's files (HEAD, config, refs/, objects/, packs) in the
// LiveWorker's own SQLite, as isomorphic-git reads and writes them. Each file
// is one row plus its bytes in parts of at most 1 MB (a SQLite value holds at
// most 2 MB), so a pushed pack of up to 100 MB fits. Directories aren't
// stored: a file's parents exist while it does. Writes go straight to SQLite;
// the sync methods let a caller read and update refs in one transaction.

/** The slice of a Durable Object's SQLite this needs. */
export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

const PART = 1024 * 1024;
const fail = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
const clean = (p: string) => `/${p}`.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
const utf8 = (opts: unknown) => opts === "utf8" || (opts as { encoding?: string } | undefined)?.encoding === "utf8";

function stats(type: "file" | "dir", size: number) {
  return {
    type,
    mode: type === "file" ? 0o100644 : 0o40000,
    size,
    ino: 0,
    mtimeMs: 0,
    ctimeMs: 0,
    uid: 1,
    gid: 1,
    dev: 1,
    isFile: () => type === "file",
    isDirectory: () => type === "dir",
    isSymbolicLink: () => false,
  };
}

export class SqlFs {
  constructor(private sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS git_files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, parts INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS git_parts (path TEXT NOT NULL, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, idx))`);
  }

  /** Nothing waits: every write is in SQLite already. */
  async flush() {}

  readSync(p: string): Uint8Array | undefined {
    const path = clean(p);
    const row = this.sql.exec(`SELECT size FROM git_files WHERE path = ?`, path).toArray()[0];
    if (!row) return undefined;
    const out = new Uint8Array(Number(row.size));
    let at = 0;
    for (const r of this.sql.exec(`SELECT data FROM git_parts WHERE path = ? ORDER BY idx`, path).toArray()) {
      const part = new Uint8Array(r.data as ArrayBuffer);
      out.set(part, at);
      at += part.byteLength;
    }
    return out;
  }

  writeSync(p: string, data: Uint8Array | string) {
    const path = clean(p);
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    this.sql.exec(`DELETE FROM git_parts WHERE path = ?`, path);
    let idx = 0;
    for (let at = 0; at < bytes.byteLength || idx === 0; at += PART, idx++) {
      this.sql.exec(`INSERT INTO git_parts (path, idx, data) VALUES (?, ?, ?)`, path, idx, bytes.slice(at, at + PART));
    }
    this.sql.exec(`INSERT OR REPLACE INTO git_files (path, size, parts) VALUES (?, ?, ?)`, path, bytes.byteLength, idx);
  }

  deleteSync(p: string): boolean {
    const path = clean(p);
    const had = this.sql.exec(`SELECT 1 FROM git_files WHERE path = ?`, path).toArray().length > 0;
    this.sql.exec(`DELETE FROM git_parts WHERE path = ?`, path);
    this.sql.exec(`DELETE FROM git_files WHERE path = ?`, path);
    return had;
  }

  /** The names directly in a folder; undefined when nothing is under it. */
  private children(path: string): string[] | undefined {
    const prefix = path === "/" ? "/" : `${path}/`;
    // Every path under the prefix sorts between it and the prefix with its last "/" raised by one.
    const rows = this.sql.exec(`SELECT path FROM git_files WHERE path > ? AND path < ?`, prefix, `${prefix.slice(0, -1)}0`).toArray();
    if (!rows.length) return undefined;
    return [...new Set(rows.map((r) => (r.path as string).slice(prefix.length).split("/")[0]))];
  }

  /** Bytes the repository takes. */
  get size(): number {
    return Number(this.sql.exec(`SELECT COALESCE(SUM(size), 0) AS n FROM git_files`).toArray()[0]?.n ?? 0);
  }

  promises = {
    readFile: async (p: string, opts?: unknown) => {
      const data = this.readSync(p);
      if (!data) throw fail(this.children(clean(p)) ? "EISDIR" : "ENOENT", clean(p));
      return utf8(opts) ? new TextDecoder().decode(data) : data;
    },
    writeFile: async (p: string, data: Uint8Array | string) => {
      // A copy: isomorphic-git may reuse its buffers.
      this.writeSync(p, typeof data === "string" ? data : new Uint8Array(data));
    },
    unlink: async (p: string) => {
      if (!this.deleteSync(p)) throw fail("ENOENT", clean(p));
    },
    readdir: async (p: string) => {
      const path = clean(p);
      if (this.readSync(path)) throw fail("ENOTDIR", path);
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
      const row = this.sql.exec(`SELECT size FROM git_files WHERE path = ?`, path).toArray()[0];
      if (row) return stats("file", Number(row.size));
      if (path === "/" || this.children(path)) return stats("dir", 0);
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
