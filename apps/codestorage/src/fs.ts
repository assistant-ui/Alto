// A bare git repository's files (HEAD, config, refs/, objects/) as
// isomorphic-git reads and writes them, held in memory. Writes are queued
// until flush(), which hands the whole queue to `save` at once (store.ts
// writes it in one IndexedDB transaction), so a commit lands whole or not
// at all. Directories aren't stored: a file's parents exist while it does.

import { checkNewRef } from "./refs";

type Save = (puts: Map<string, Uint8Array>, dels: Set<string>) => Promise<void>;

const fail = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
const clean = (p: string) => (`/${p}`.replace(/\/+/g, "/").replace(/\/$/, "") || "/");
const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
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

export class RepoFs {
  private files = new Map<string, Uint8Array>();
  private dirs = new Set<string>(["/"]);
  private puts = new Map<string, Uint8Array>();
  private dels = new Set<string>();

  constructor(
    private save: Save,
    files: Iterable<[string, Uint8Array]> = [],
  ) {
    this.load(files);
  }

  /** Replaces everything held with `files` (another tab saved this repo). */
  load(files: Iterable<[string, Uint8Array]>) {
    this.files.clear();
    this.dirs = new Set(["/"]);
    for (const [path, data] of files) this.put(clean(path), data);
  }

  /** Every file, for tests and export. */
  entries(): [string, Uint8Array][] {
    return [...this.files];
  }

  get size() {
    let n = 0;
    for (const d of this.files.values()) n += d.byteLength;
    return n;
  }

  /** Saves what changed since the last flush. */
  async flush() {
    if (!this.puts.size && !this.dels.size) return;
    const puts = this.puts;
    const dels = this.dels;
    this.puts = new Map();
    this.dels = new Set();
    await this.save(puts, dels);
  }

  private put(path: string, data: Uint8Array) {
    this.files.set(path, data);
    for (let d = parentOf(path); !this.dirs.has(d); d = parentOf(d)) this.dirs.add(d);
  }

  private children(path: string): string[] {
    const prefix = path === "/" ? "/" : `${path}/`;
    const names = new Set<string>();
    for (const p of [...this.files.keys(), ...this.dirs]) {
      if (p !== path && p.startsWith(prefix) && !p.slice(prefix.length).includes("/")) names.add(p.slice(prefix.length));
    }
    return [...names];
  }

  // The fs isomorphic-git uses (its `promises` client).
  promises = {
    readFile: async (p: string, opts?: unknown) => {
      const path = clean(p);
      const data = this.files.get(path);
      if (!data) throw fail(this.dirs.has(path) ? "EISDIR" : "ENOENT", path);
      return utf8(opts) ? new TextDecoder().decode(data) : data;
    },
    writeFile: async (p: string, data: Uint8Array | string) => {
      const path = clean(p);
      const under = (d: string) => [...this.files.keys()].some((f) => f.startsWith(`${d}/`));
      // The same rule as the server's store (refs.ts), and as there, a folder is only while files are in it: an empty
      // one left by a deleted ref (a/b) doesn't stop a file in its place (a).
      if (!this.files.has(path)) checkNewRef(path, { isFile: (f) => this.files.has(f), hasFilesUnder: under });
      if (this.dirs.has(path)) {
        if (under(path)) throw fail("EISDIR", path);
        for (const d of [...this.dirs]) if (d === path || d.startsWith(`${path}/`)) this.dirs.delete(d);
      }
      // A copy: isomorphic-git may reuse its buffers, and IndexedDB stores plain bytes.
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
      this.put(path, bytes);
      this.puts.set(path, bytes);
      this.dels.delete(path);
    },
    unlink: async (p: string) => {
      const path = clean(p);
      if (!this.files.delete(path)) throw fail("ENOENT", path);
      this.puts.delete(path);
      this.dels.add(path);
      // A file's parents exist while it does, as on the server (sqlfs.ts): a deleted a/b leaves room for a branch a.
      for (let d = parentOf(path); d !== "/" && ![...this.files.keys()].some((f) => f.startsWith(`${d}/`)); d = parentOf(d)) this.dirs.delete(d);
    },
    readdir: async (p: string) => {
      const path = clean(p);
      if (this.files.has(path)) throw fail("ENOTDIR", path);
      if (!this.dirs.has(path)) throw fail("ENOENT", path);
      return this.children(path);
    },
    mkdir: async (p: string) => {
      const path = clean(p);
      // A ref folder under a ref (main/x for main/x/y): isomorphic-git makes the folder after the write fails, so the
      // clash is named here too, not as ENOENT.
      checkNewRef(path, { isFile: (f) => this.files.has(f), hasFilesUnder: () => false });
      if (this.files.has(path) || this.dirs.has(path)) throw fail("EEXIST", path);
      if (!this.dirs.has(parentOf(path))) throw fail("ENOENT", path);
      this.dirs.add(path);
    },
    rmdir: async (p: string) => {
      const path = clean(p);
      if (!this.dirs.has(path)) throw fail("ENOENT", path);
      if (this.children(path).length) throw fail("ENOTEMPTY", path);
      this.dirs.delete(path);
    },
    stat: async (p: string) => {
      const path = clean(p);
      const data = this.files.get(path);
      if (data) return stats("file", data.byteLength);
      if (this.dirs.has(path)) return stats("dir", 0);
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
