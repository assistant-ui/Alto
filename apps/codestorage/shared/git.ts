// One Forge file = one bare git repository, real git objects through
// isomorphic-git on a file system: a RepoFs (fs.ts, the browser's IndexedDB)
// for a repository on this device, a SqlFs (backend/sqlfs.ts, the
// LiveWorker's SQLite) for one on the server. Nothing is checked out: the app
// reads trees and blobs from commits, and a commit is written straight from
// the changes the person made (path → new bytes, a blob already stored, or
// null to delete), so stock git clones it.
import { cut } from "../../../packages/protocol/src/cut";
import git, { type TreeEntry } from "isomorphic-git";
import { exportBundle, fillFromBundle, importBundle, reachedFrom } from "./bundle";
import type { RepoFs } from "./fs";
import { hexOf } from "./hex";
import {
  activity,
  changedBlobIn,
  changesIn,
  languages,
  lastCommits,
  log,
  unlessFatal,
  type Activity,
  type Commit,
  type CommitInfo,
  type Log,
  type FileChange,
  type HistoryRepo,
  type LanguageBytes,
} from "./history";
import { parentsOf, treeOf } from "./links";
import { PromiseMemo } from "./memo";
import { indexPack } from "./pack";
import type { ObjectType } from "./pack-format";
import type { PackEntries } from "./pack-index";
import { GITDIR, PACKS, RefClash, validRef } from "./refs";
import { readTree, treeBytes, unsafeName } from "./tree";

/** The file system a repository lives in: isomorphic-git's promise fs, and flush() to save what changed. */
interface GitFs {
  promises: RepoFs["promises"];
  flush(): Promise<void>;
  /** Another number whenever a ref may have changed, where the store counts (the server's): till then `refs` needn't be read again. */
  readonly refsAt?: number;
}

export const DEFAULT_BRANCH = "main";

export interface Author {
  name: string;
  email: string;
}

/**
 * An author's name or email as git writes it (its ident.c): without "<", ">" or line breaks, which end it in a commit, and
 * without spaces, quotes, backslashes, commas or colons around it. One of nothing else is "".
 */
export const plainIdent = (typed: string) => typed.replace(/[\n\0<>]/g, "").replace(/^[\0- ,:;"\\']+|(?<![\0- ,:;"\\'])[\0- ,:;"\\']+$/g, "");

/** A blob the repository holds already (uploaded before a commit on the server). */
interface BlobRef {
  oid: string;
}

/** Staged changes: each path's new bytes, a stored blob, or null to delete it. */
export type Changes = Map<string, Uint8Array | BlobRef | null>;

/** A branch moved since the change was made on top of it. */
export class MovedError extends Error {
  constructor(readonly branch: string) {
    super(`${branch} moved since you started. Reload it and try again.`);
  }
}

export const ZERO_OID = "0".repeat(40);
export const OID = /^[0-9a-f]{40}$/;

export interface Entry {
  name: string;
  path: string;
  type: "blob" | "tree" | "commit";
  oid: string;
  mode: string;
}

/**
 * The most one object (a file, inflated) may be in a pack taken in, pushed or imported. A server repository runs in a
 * Worker of 128 MB: on the local cloud stack, a push of one 16 MB file that compresses to almost nothing (so it's the
 * indexing, not the pack) took the runtime about 36 MB above where it was.
 */
export const OBJECT_MAX = 16 * 1024 * 1024;
/**
 * The most a whole blob may be in a pack taken in: one past OBJECT_MAX (a real repository's GIF or video) is named as
 * it inflates, never held whole (indexPack), so it costs the push its pack's bytes and the work of inflating and hashing
 * it, counted. GitHub refuses files past 100 MB too. Such a blob is sent to clones as it's stored, but no delta may
 * build on it, and the app doesn't show it.
 */
export const BLOB_MAX = 100 * 1024 * 1024;

/**
 * Where a repository keeps its answers about commits (rows' last commits, activity, languages) across restarts: the
 * server's SQLite, so a LiveWorker that starts again doesn't walk the history again. A commit never changes, so an
 * answer never goes stale, until the way it's worked out changes: then its key's version goes up, and answers kept
 * under the old key are never read again.
 */
export interface Answers {
  get(key: string): unknown;
  put(key: string, value: unknown): void;
}

/**
 * Where a repository's packed objects are read from, when not from its pack files (the server's object store,
 * backend/objects.ts): isomorphic-git asks it about packs instead of reading them.
 */
export interface PackedObjects {
  /** Whether a pack holds `oid`. */
  has(oid: string): boolean;
  /** `oid`'s size without making it, if a pack holds it whole. */
  sizeOf(oid: string): number | undefined;
  /** Its type, if a pack holds it. */
  typeOf(oid: string): ObjectType | undefined;
  /** Its type and bytes; throws if no pack holds it. */
  read(oid: string): Promise<{ type: ObjectType; bytes: Uint8Array }>;
  /**
   * Its bytes, or undefined if it or an object it's made from would be past `max` bytes: seen on each one's header, or
   * its delta's, before it's made. Throws if no pack holds it.
   */
  readUpTo(oid: string, max: number): Promise<Uint8Array | undefined>;
  /** A pack just stored, named `name` (pack-<name>.pack), with what indexPack worked out of it. */
  added(name: string, entries: PackEntries): void;
  /** A request is done. */
  reset(): void;
}

/**
 * A cache for isomorphic-git whose packs are `packed`: isomorphic-git keeps the indexes of the packs it read under one
 * symbol (PackfileCache), each a GitPackIndex it asks has() of and read() from; this one answers for every pack, from
 * `packed`, so isomorphic-git never reads a pack or its index. (isomorphic-git 1.44: readObjectPacked, readPackIndex.)
 */
function packedCache(packed: PackedObjects): object {
  const index = {
    offsets: { has: (oid: string) => packed.has(oid) },
    pack: true,
    _checksumVerification: true,
    read: async ({ oid }: { oid: string }) => {
      const { type, bytes } = await packed.read(oid);
      return { type, format: "content", object: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
    },
  };
  const indexes = { get: () => index, set: () => {}, delete: () => {} };
  return new Proxy({}, { get: (target, key) => (typeof key === "symbol" && key.description === "PackfileCache" ? indexes : Reflect.get(target, key)) });
}

const byKind = (a: Entry, b: Entry) => (a.type === "tree") === (b.type === "tree") ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.type === "tree" ? -1 : 1;

/**
 * A path as a person typed or a zip named it, as tree segments: no empty,
 * "." or ".." segments and no ".git" (stock git refuses those trees).
 * Undefined when nothing usable is left.
 */
export function cleanPath(path: string): string | undefined {
  const segs = path.replace(/\\/g, "/").split("/").filter((s) => s && s !== ".");
  if (!segs.length || segs.some((s) => s === ".." || s.toLowerCase() === ".git" || s.includes("\0"))) return undefined;
  return segs.join("/");
}

/** Whether a symbolic link can hold `data`, the path it goes to. A file's text, edited or uploaded over a link, is a file: as a link it opens nowhere, and can fail the clone. */
export const isTarget = (data: Uint8Array) => data.length > 0 && data.length < 1024 && !data.includes(0x0a) && !data.includes(0);

export class Repo<F extends GitFs = GitFs> {
  /**
   * isomorphic-git's cache: each pack it read, whole, and its index parsed, until reset(). The server resets it after
   * each request (backend/index.ts), or it would hold every pack the repository has; with `packed`, it reads no pack.
   */
  private cache: object;
  /** Answers about one commit (rows' last commits, activity, languages): a commit never changes, so they keep. */
  private memo = new PromiseMemo();
  private readonly history: HistoryRepo;

  private constructor(
    readonly fs: F,
    private answers?: Answers,
    readonly packed?: PackedObjects,
  ) {
    this.cache = packed ? packedCache(packed) : {};
    this.history = {
      packed,
      head: (branch) => this.head(branch),
      readCommit: (oid) => this.readCommit(oid),
      readBlob: (oid) => this.readBlob(oid),
      tree: (oid) => this.tree(oid),
      folder: (from, dir) => this.folder(from, dir),
      known: (key) => this.known(key),
      remember: (key, make) => this.remember(key, make),
    };
  }

  /**
   * The repository in `fs`, made (empty, on `main`) when there is none yet; `answers` keeps what it works out, and
   * `packed` holds its packed objects.
   */
  static async open<F extends GitFs>(fs: F, answers?: Answers, packed?: PackedObjects): Promise<Repo<F>> {
    const repo = new Repo(fs, answers, packed);
    if (!(await fs.promises.stat(`${GITDIR}/HEAD`).catch(() => undefined))) {
      await git.init({ fs, gitdir: GITDIR, bare: true, defaultBranch: DEFAULT_BRANCH });
      await fs.flush();
    }
    return repo;
  }

  private get o() {
    return { fs: this.fs, gitdir: GITDIR, cache: this.cache };
  }

  /** Forgets the packs read (another tab saved this repository, or a request on the server is done). */
  reset() {
    if (this.packed) this.packed.reset();
    else this.cache = {};
  }

  async branches(): Promise<string[]> {
    return (await git.listBranches({ fs: this.fs, gitdir: GITDIR })).sort();
  }

  /** The branch HEAD names: the default one, what a clone checks out. */
  async defaultBranch(): Promise<string> {
    return (await git.currentBranch({ fs: this.fs, gitdir: GITDIR, test: false })) ?? DEFAULT_BRANCH;
  }

  async setDefaultBranch(branch: string) {
    await git.writeRef({ fs: this.fs, gitdir: GITDIR, ref: "HEAD", value: `refs/heads/${branch}`, symbolic: true, force: true });
    await this.fs.flush();
  }

  /** The commit a branch points at; undefined before its first commit. */
  async head(branch: string): Promise<string | undefined> {
    try {
      return await git.resolveRef({ fs: this.fs, gitdir: GITDIR, ref: `refs/heads/${branch}` });
    } catch {
      return undefined;
    }
  }

  /** A branch's commits, newest first; with `path`, only those that changed it (as `git log -- path`). */
  log(branch: string, depth = 300, path?: string): Promise<Log> {
    return log(this.history, branch, depth, path);
  }

  /**
   * For each entry of `dir` in `commit`, the newest commit that changed it: walking back, the first whose entry
   * differs from every parent's (so a merge counts only for what it changed itself). Entries older than the walk's
   * reach have none.
   */
  lastCommits(commit: string, dir = ""): Promise<Record<string, CommitInfo>> {
    return lastCommits(this.history, commit, dir);
  }

  /** How many commits lead to `commit`, by whom, and on which days. */
  activity(commit: string): Promise<Activity> {
    return activity(this.history, commit);
  }

  /** The languages of a commit's files, by bytes, most first. */
  languages(commit: string): Promise<LanguageBytes[]> {
    return languages(this.history, commit);
  }

  /** The repository's one-line description (git's own `description` file); "" when it has none. */
  async description(): Promise<string> {
    try {
      const text = String(await this.fs.promises.readFile(`${GITDIR}/description`, "utf8")).trim();
      return text.startsWith("Unnamed repository;") ? "" : text;
    } catch {
      return "";
    }
  }

  async setDescription(text: string): Promise<string> {
    const clean = cut(text.replace(/\s+/g, " ").trim(), 350);
    if (clean) await this.fs.promises.writeFile(`${GITDIR}/description`, `${clean}\n`);
    else await this.fs.promises.unlink(`${GITDIR}/description`).catch(() => {});
    await this.fs.flush();
    return clean;
  }

  /** An answer already worked out (in memory, being worked out, or kept), without working it out. */
  private async known<T>(key: string): Promise<T | undefined> {
    const got = this.memo.get<T>(key);
    if (got) return got.catch(() => undefined);
    return this.answers?.get(key) as T | undefined;
  }

  private remember<T>(key: string, make: () => Promise<T>): Promise<T> {
    return this.memo.remember(key, () => {
      const kept = this.answers?.get(key) as T | undefined;
      return kept !== undefined
        ? Promise.resolve(kept)
        : make().then((v) => {
            this.answers?.put(key, v);
            return v;
          });
    });
  }

  async readCommit(oid: string): Promise<Commit> {
    try {
      const c = await git.readCommit({ ...this.o, oid });
      // Ids may be written in capitals: as every other reading has them.
      return { ...c, commit: { ...c.commit, tree: c.commit.tree.toLowerCase(), parent: c.commit.parent.map((p) => p.toLowerCase()) } };
    } catch (e) {
      // isomorphic-git gives up on a commit whose author is written in no way it knows ("author nobody"): it has none, then.
      const { type, bytes } = await this.readObject(oid);
      if (type !== "commit") throw e;
      const text = new TextDecoder().decode(bytes);
      const end = text.indexOf("\n\n");
      const heads = (end < 0 ? text : text.slice(0, end)).split("\n");
      const tree = treeOf(bytes);
      if (!tree) throw e;
      const who = (key: string) => {
        const m = new RegExp(`^${key} (?:(.*) )?<(.*)> (\\d+) ([-+]\\d{4})$`).exec(heads.find((h) => h.startsWith(`${key} `)) ?? "");
        if (!m) return undefined;
        const [, name = "", email, at, zone] = m;
        // As git counts it: minutes behind UTC.
        return { name, email: email!, timestamp: Number(at), timezoneOffset: -Number(`${zone![0]}1`) * (Number(zone!.slice(1, 3)) * 60 + Number(zone!.slice(3))) };
      };
      return { oid, commit: { tree, parent: parentsOf(bytes), author: who("author"), committer: who("committer"), message: end < 0 ? "" : text.slice(end + 2) }, payload: "" };
    }
  }

  /** The tree `oid` is, or the one of the commit it is: its id and bytes. */
  private async rawTree(oid: string): Promise<{ oid: string; bytes: Uint8Array }> {
    const { type, bytes } = await this.readObject(oid);
    const of = type === "commit" ? treeOf(bytes) : undefined;
    if (of) return this.rawTree(of);
    if (type !== "tree") throw new Error(`${oid} is a ${type}, not a folder.`);
    return { oid, bytes };
  }
  /** The same with its entries (tree.ts). */
  private async tree(oid: string): Promise<{ oid: string; tree: TreeEntry[] }> {
    const at = await this.rawTree(oid);
    return { oid: at.oid, tree: readTree(at.bytes) };
  }

  /** What `path` is in the tree or commit `from`: undefined when nothing is there. */
  private async entryAt(from: string, path: string): Promise<TreeEntry | undefined> {
    let at: TreeEntry | undefined;
    for (const name of path.split("/")) {
      if (at && at.type !== "tree") return undefined;
      at = (await this.tree(at?.oid ?? from)).tree.find((e) => e.path === name);
      if (!at) return undefined;
    }
    return at;
  }

  /**
   * `path` as a change to the tree `base` means it. A page cleans what is typed or uploaded, so one cleanPath would change is
   * of a file or folder that was there under that name (`a\b`, or one a push made named "."): it is meant as it is. Where that
   * is gone it throws: cleaned, it would be another file's (a/b), written over or deleted unasked.
   */
  private async pathIn(base: string | undefined, path: string): Promise<string | undefined> {
    const clean = cleanPath(path);
    if (clean === undefined || clean === path) return clean;
    const names = path.split("/");
    for (let n = names.length; base && n > 0; n--) {
      const rest = names.slice(n).join("/");
      if (n < names.length && cleanPath(rest) !== rest) break;
      if (await this.entryAt(base, names.slice(0, n).join("/"))) return path;
    }
    throw new Error(`"${path}" can't be committed: what it was in isn't on this branch any more, and Forge makes no such name.`);
  }

  /** The folder `dir` ("" is the root) of a tree or commit; undefined when it has none there. */
  private async folder(from: string, dir: string): Promise<{ oid: string; bytes: Uint8Array } | undefined> {
    if (!dir) return this.rawTree(from);
    const at = await this.entryAt(from, dir);
    return at?.type === "tree" ? this.rawTree(at.oid) : undefined;
  }

  /** A folder of a commit's tree ("" is the root), folders first; empty when there is none. One that can't be read throws: it isn't empty. */
  async list(commit: string, dir = ""): Promise<Entry[]> {
    const at = await this.folder(commit, dir);
    return (at ? readTree(at.bytes) : []).map((e) => ({ name: e.path, path: dir ? `${dir}/${e.path}` : e.path, type: e.type, oid: e.oid, mode: e.mode })).sort(byKind);
  }

  /** A file of a commit; undefined when the commit has none at `path`. */
  async read(commit: string, path: string): Promise<Uint8Array | undefined> {
    const at = await this.entryAt(commit, path);
    return at?.type === "blob" ? this.readBlob(at.oid) : undefined;
  }

  /** A blob by its id (`_commit`, the one whose changes it's of, is the server's to check: src/server.ts). */
  async readBlob(oid: string, _commit?: string): Promise<Uint8Array> {
    return (await git.readBlob({ ...this.o, oid })).blob;
  }

  /**
   * Commits `changes` on top of `branch` (its first commit if it has none) and moves the branch there. `expect`: the
   * commit the changes were made on (null: none yet); a branch that moved since throws MovedError. `timezoneOffset`: the
   * author's (Date's getTimezoneOffset), where this runs in another zone.
   */
  async commit({ branch, message, author, changes, expect, timezoneOffset }: { branch: string; message: string; author: Author; changes: Changes; expect?: string | null; timezoneOffset?: number }): Promise<string> {
    const text = message.trim();
    if (!text) throw new Error("Write a commit message.");
    const [name, email] = [plainIdent(author.name), plainIdent(author.email)];
    if (!name || !email) throw new Error("Add your name and email: git records them with each commit.");
    const parent = await this.head(branch);
    if (expect !== undefined && (expect ?? undefined) !== parent) throw new MovedError(branch);
    const base = parent ? (await this.readCommit(parent)).commit.tree : undefined;
    const split: [string[], Uint8Array | BlobRef | null][] = [];
    for (const [path, data] of changes) {
      const clean = await this.pathIn(base, path);
      if (!clean) throw new Error(`"${path}" can't be a file name in git.`);
      split.push([clean.split("/"), data]);
    }
    const tree = (await this.writeTree(base, split, "")) ?? (await this.putTree([]));
    const now = Date.now();
    const who = { name, email, timestamp: Math.floor(now / 1000), timezoneOffset: timezoneOffset ?? new Date(now).getTimezoneOffset() };
    const oid = await git.writeCommit({
      fs: this.fs,
      gitdir: GITDIR,
      commit: { message: `${text}\n`, tree, parent: parent ? [parent] : [], author: who, committer: who },
    });
    // Something else may have moved the branch while this ran: check once more, then move it.
    if (expect !== undefined && (await this.head(branch)) !== parent) throw new MovedError(branch);
    await git.writeRef({ fs: this.fs, gitdir: GITDIR, ref: `refs/heads/${branch}`, value: oid, force: true });
    await this.fs.flush();
    return oid;
  }

  /** Stores a blob; its id. */
  async writeBlob(data: Uint8Array): Promise<string> {
    const oid = await git.writeBlob({ fs: this.fs, gitdir: GITDIR, blob: data });
    await this.fs.flush();
    return oid;
  }

  /** An object's type and raw content. */
  async readObject(oid: string): Promise<{ type: string; bytes: Uint8Array }> {
    const o = await git.readObject({ ...this.o, oid, format: "content" });
    return { type: o.type, bytes: o.object as Uint8Array };
  }

  /** An object's type, or undefined when the repository doesn't have it. */
  async typeOf(oid: string): Promise<"blob" | "tree" | "commit" | "tag" | undefined> {
    if (!OID.test(oid)) return undefined;
    const packed = this.packed?.typeOf(oid);
    if (packed) return packed;
    try {
      // "content": a loose object's type is inside its compressed header.
      return (await git.readObject({ ...this.o, oid, format: "content" })).type as "blob" | "tree" | "commit" | "tag";
    } catch (e) {
      return unlessFatal(e, undefined);
    }
  }

  /**
   * `base` (the folder `prefix`) with the changes under it applied; undefined when nothing is left in it. A file where a
   * folder is, or a folder where a file is, throws: the change would drop one silently. Deleting the one first is fine.
   */
  private async writeTree(base: string | undefined, changes: [string[], Uint8Array | BlobRef | null][], prefix: string): Promise<string | undefined> {
    const entries = new Map<string, TreeEntry>();
    const was = base ? (await this.tree(base)).tree : [];
    for (const e of was) entries.set(e.path, e);
    // git makes no such folder, but one made by hand can be pushed: written back, one of the two would be gone.
    if (entries.size < was.length) throw new Error(`${prefix || "This folder"} has two files of one name, so a commit here would drop one. Commit to it with git instead.`);
    for (const [[name], data] of changes) if (data !== null && !entries.has(name) && unsafeName(name)) throw new Error(`"${prefix}${name}" can't be a file name in git.`);
    // isomorphic-git reads a name that isn't UTF-8 with U+FFFD in it, and would write it back so: renamed, or two made one.
    const lossy = [...entries.keys()].find((n) => n.includes("\uFFFD"));
    if (lossy !== undefined) throw new Error(`${prefix}${lossy} has a name that isn't UTF-8, so a commit here would rename it. Commit to ${prefix || "this folder"} with git instead.`);
    const deeper = new Map<string, [string[], Uint8Array | BlobRef | null][]>();
    const files: [string, Uint8Array | BlobRef][] = [];
    for (const [[name, ...rest], data] of changes) {
      if (rest.length) deeper.set(name, [...(deeper.get(name) ?? []), [rest, data]]);
      else if (data === null) entries.delete(name);
      else files.push([name, data]);
    }
    for (const [name, sub] of deeper) {
      const had = entries.get(name);
      if (had && had.type !== "tree") throw new Error(`${prefix}${name} is a file, so nothing can go in it. Delete it first.`);
      const oid = await this.writeTree(had?.oid, sub, `${prefix}${name}/`);
      if (oid) entries.set(name, { mode: "040000", path: name, oid, type: "tree" });
      else entries.delete(name);
    }
    for (const [name, data] of files) {
      const had = entries.get(name);
      if (had?.type === "tree") throw new Error(`${prefix}${name} is a folder, so it can't be a file too. Delete what's in it first.`);
      // A submodule isn't shown, but its path is taken: a file doesn't replace it unseen.
      if (had?.type === "commit") throw new Error(`${prefix}${name} is a submodule, so it can't be a file too.`);
      let oid: string;
      if (data instanceof Uint8Array) oid = await git.writeBlob({ fs: this.fs, gitdir: GITDIR, blob: data });
      else if ((await this.typeOf(data.oid)) === "blob") oid = data.oid;
      else throw new Error(`No uploaded file ${data.oid} for ${name}.`);
      const file = had?.type !== "blob" || (had.mode === "120000" && !isTarget(data instanceof Uint8Array ? data : await this.readBlob(oid)));
      entries.set(name, { mode: file ? "100644" : had.mode, path: name, oid, type: "blob" });
    }
    if (!entries.size) return undefined;
    return this.putTree([...entries.values()]);
  }

  private putTree(entries: TreeEntry[]): Promise<string> {
    return git.writeObject({ fs: this.fs, gitdir: GITDIR, type: "tree", object: treeBytes(entries), format: "content" });
  }

  /** What a commit changed against its first parent: each file, with its lines added and removed when it's text. */
  changesIn(oid: string): Promise<FileChange[]> {
    return changesIn(this.history, oid);
  }

  /** Whether blob `blob` is a side of a file commit `oid` changed: a check, so no file is read. */
  changedBlobIn(oid: string, blob: string): Promise<boolean> {
    return changedBlobIn(this.history, oid, blob);
  }

  async createBranch(name: string, from: string) {
    // Branches under this name (name/x): isomorphic-git would call it taken; the reason is the clash.
    if (await this.fs.promises.stat(`${GITDIR}/refs/heads/${name}`).then((s) => s.isDirectory(), () => false)) throw new RefClash(`refs/heads/${name}`);
    if (!validRef(`refs/heads/${name}`)) throw new Error(`"${name}" can't be a branch name in git.`);
    // The ref alone: git.branch reads `from` again past the object store (a whole pack), and callers give a commit.
    try {
      await git.writeRef({ fs: this.fs, gitdir: GITDIR, ref: `refs/heads/${name}`, value: from });
    } catch (e) {
      // The library's words name refs and its options; these are the app's.
      const code = (e as { code?: string }).code;
      if (code === "AlreadyExistsError") throw new Error(`A branch named ${name} already exists.`);
      if (code === "InvalidRefNameError") throw new Error(`"${name}" can't be a branch name in git.`);
      throw e;
    }
    await this.fs.flush();
  }

  /** `expect`: the commit it was at when its deletion was asked for (undefined: no such branch). One that moved since stays: MovedError. */
  async deleteBranch(name: string, expect: string | undefined) {
    if (((await this.head(name)) ?? expect) !== expect) throw new MovedError(name);
    await git.deleteBranch({ fs: this.fs, gitdir: GITDIR, ref: name });
    await this.fs.flush();
  }

  private lastRefs?: { at: number; refs: readonly [string, string][] };
  /** Every ref a clone gets: HEAD first, then branches and tags, as [oid, name]. */
  async refs(): Promise<readonly [string, string][]> {
    const at = this.fs.refsAt;
    if (at !== undefined && this.lastRefs?.at === at) return this.lastRefs.refs;
    const refs = await this.readRefs();
    if (at !== undefined && at === this.fs.refsAt) this.lastRefs = { at, refs };
    return refs;
  }

  private async readRefs(): Promise<readonly [string, string][]> {
    const refs: [string, string][] = [];
    for (const b of await this.branches()) {
      const oid = await this.head(b);
      if (oid) refs.push([oid, `refs/heads/${b}`]);
    }
    for (const t of await git.listTags({ fs: this.fs, gitdir: GITDIR })) {
      refs.push([await git.resolveRef({ fs: this.fs, gitdir: GITDIR, ref: `refs/tags/${t}`, depth: 2 }), `refs/tags/${t}`]);
    }
    const head = await this.head(await this.defaultBranch());
    return head ? [[head, "HEAD"], ...refs] : refs;
  }

  /** The whole repository as a git bundle (`git clone repo.bundle`); undefined while it has no commits. */
  exportBundle(): Promise<Uint8Array | undefined> {
    return exportBundle(this);
  }

  /** A packfile of these objects (whole objects, no deltas). */
  async pack(oids: string[]): Promise<Uint8Array> {
    return (await git.packObjects({ ...this.o, oids })).packfile!;
  }

  /**
   * Stores a packfile as it came, with its index, so its objects are the repository's. A pack that's malformed, thin (a delta on an object outside it), holds an object over
   * OBJECT_MAX (a whole blob over BLOB_MAX), chains deltas deeper than DEPTH_MAX or is more work than PACK_BUDGET
   * throws PackError, having stored nothing. A server takes a push's pack from where it streamed in instead
   * (backend/intake.ts).
   */
  async storePack(pack: Uint8Array): Promise<void> {
    const { idx, entries } = await indexPack(pack, { max: OBJECT_MAX, blobMax: BLOB_MAX });
    // The pack first: git and isomorphic-git find a pack by its index.
    const name = `pack-${hexOf(pack, pack.length - 20)}`;
    const file = `${PACKS}/${name}`;
    await this.fs.promises.writeFile(`${file}.pack`, pack);
    await this.fs.promises.writeFile(`${file}.idx`, idx);
    await this.fs.flush();
    this.packed?.added(name, entries);
  }

  /**
   * Moves loose objects `oids` into one pack (storePack) and deletes them: each reads the same from the pack, and the
   * repository holds two files for them instead of one each (backend/sqlfs.ts FILES_MAX).
   */
  async packLoose(oids: string[]): Promise<void> {
    if (!oids.length) return;
    await this.storePack(await this.pack(oids));
    for (const oid of oids) await this.fs.promises.unlink(`${GITDIR}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`).catch(() => {});
    await this.fs.flush();
  }

  /** Which of `wanted` the history of `tips` holds (their commits and their parents', tags followed); stops once all are found. */
  reachedFrom(tips: string[], wanted: string[]): Promise<Set<string>> {
    return reachedFrom(this, tips, wanted);
  }

  /** Fills an empty repository from a git bundle (`git bundle create x.bundle --all`): its branches, tags and history. */
  importBundle(bytes: Uint8Array): Promise<void> {
    return importBundle(this, bytes);
  }

  /**
   * Fills an empty repository from a bundle whose header gave `refs`: `store` takes its pack in (storePack, or a
   * server's from where its upload is), then the refs are written.
   */
  fillFromBundle(refs: [string, string][], store: () => Promise<unknown>): Promise<void> {
    return fillFromBundle(this, refs, store);
  }
}
