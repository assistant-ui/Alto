// One Forge file = one bare git repository, real git objects through
// isomorphic-git on a file system: a RepoFs (fs.ts, the browser's IndexedDB)
// for a repository on this device, a SqlFs (backend/sqlfs.ts, the
// LiveWorker's SQLite) for one on the server. Nothing is checked out: the app
// reads trees and blobs from commits, and a commit is written straight from
// the changes the person made (path → new bytes, a blob already stored, or
// null to delete), so stock git clones it.
import { isGenerated, lineCounts, tooLargeToDiff } from "alto-ui/diff-counts";
import git, { type CommitObject, type ReadCommitResult, type TreeEntry } from "isomorphic-git";
import { buildBundle, parseBundle } from "./bundle";
import { asText } from "./content";
import type { RepoFs } from "./fs";
import { isVendored, languageFor } from "./languages";
import { indexPack, OBJECT_COST, type ObjectType, type PackEntries } from "./pack";

export type { ObjectType };

/** The file system a repository lives in: isomorphic-git's promise fs, and flush() to save what changed. */
interface GitFs {
  promises: RepoFs["promises"];
  flush(): Promise<void>;
}

import { parentsOf, targetOf, treeOf } from "./links";
import { GITDIR, RefClash, validRef } from "./refs";
import { readTree, treeBytes, unsafeName } from "./tree";
export { GITDIR, RefClash, StoreFull, TooManyRefs } from "./refs";
export const DEFAULT_BRANCH = "main";

export interface Author {
  name: string;
  email: string;
}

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

export interface FileChange {
  path: string;
  status: "added" | "modified" | "deleted";
  /** Blob ids before and after; submodules have none. */
  before?: string;
  after?: string;
  /**
   * Lines added and removed (lineCounts), so a page says them before it diffs: 0 and 0 for a binary file or a submodule,
   * which have no lines; none when they weren't counted (past COUNT_MAX, or a side couldn't be read).
   */
  add?: number;
  del?: number;
  /** A side of it is binary, so it has no lines, as git counts it. */
  binary?: true;
  /** It says that a tool wrote it (isGenerated). */
  generated?: true;
  /** Too large to diff here (tooLargeToDiff). */
  tooLarge?: true;
}

/** Whether a changed path is a submodule: a commit, not a blob, on a side it has. */
export const isSubmodule = (f: FileChange) => (!f.before && f.status !== "added") || (!f.after && f.status !== "deleted");

/** A commit. git writes who made it and who committed it, but a push may bring one with neither: madeBy says who, whichever it has. */
export type Commit = Omit<ReadCommitResult, "commit"> & { commit: Omit<CommitObject, "author" | "committer"> & Partial<Pick<CommitObject, "author" | "committer">> };

/** Who made a commit: its author, else its committer, else nobody ("", ""); and when (ms), undefined where it doesn't say. */
export function madeBy(c: Commit): { name: string; email: string; time?: number } {
  const a = c.commit.author ?? c.commit.committer;
  const at = a?.timestamp;
  // Over the server's JSON, a time that is no number comes as null.
  return { name: a?.name ?? "", email: a?.email ?? "", ...(Number.isFinite(at) && { time: at! * 1000 }) };
}

/** A commit as a list sends it: without its raw text or signature, which the pages don't show (two thirds of the bytes). */
export const leanCommit = (c: Commit): Commit => ({ oid: c.oid, commit: { ...c.commit, gpgsig: undefined }, payload: "" });

/** A commit as a list shows it: its first line, who, and when (author time, ms). */
export interface CommitInfo {
  oid: string;
  subject: string;
  author: string;
  email: string;
  /** None: it doesn't say. */
  time?: number;
}

export interface Contributor {
  name: string;
  email: string;
  commits: number;
  /** Their oldest and newest commit, ms; none where no commit of theirs says when. */
  first?: number;
  last?: number;
}

/** Who made a branch's history and when. */
export interface Activity {
  /** Commits counted, walking back from the commit (at most ACTIVITY_MAX). */
  commits: number;
  /** There are more than that. */
  more: boolean;
  /** Most commits first. */
  contributors: Contributor[];
  /** Commits per day, oldest first: [days since 1970 (UTC), commits]. */
  days: [number, number][];
}

export interface LanguageBytes {
  name: string;
  bytes: number;
}

/** How far back the counts in Activity go. */
const ACTIVITY_MAX = 10_000;
/** How far back a folder's rows and a path's history look for the commit that last changed them. */
const PATH_WALK_MAX = 2000;
/** How many files the language bar reads at most. */
const LANGUAGE_FILES_MAX = 5000;
/**
 * How much changesIn reads to count a commit's lines: each blob's bytes and OBJECT_COST more. It stops at the file that
 * would pass it: the server's store refuses that file on its size before making it (readUpTo), so it's left uncounted;
 * a repository on this device can only read it whole, so it's counted. The files after it are left uncounted, so a
 * commit of any size shows quickly and its request stays within a Worker's CPU.
 * In the app's stub, counting 1,000 files of 3,000 lines took 2.2 s, and 5,000 small files 0.5 s; held to this, their
 * pages showed 0.3 s and 0.1 s later than with no counting. 100 files of 3,000 lines (27 MB) are counted whole.
 */
const COUNT_MAX = 32 * 1024 * 1024;
/** How many commits back an answer about a commit builds on an earlier commit's answer, instead of walking the history. */
const SINCE_MAX = 200;
/**
 * The most one object (a file, inflated) may be in a pack taken in, pushed or imported. A server repository runs in a
 * Worker of 128 MB: on the local cloud stack, a push of one 16 MB file that compresses to almost nothing (so it's the
 * indexing, not the pack) took the runtime about 36 MB above where it was.
 */
export const OBJECT_MAX = 16 * 1024 * 1024;
/**
 * The most a whole blob may be in a pack taken in: one past OBJECT_MAX (a real repository's GIF or video) is named as
 * it inflates, never held whole (pack.ts), so it costs the push its pack's bytes and the work of inflating and hashing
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
 * `e` again, if it's one no read may take for "not there": the server's budget for a request, spent (an error with
 * `fatal` set, backend/objects.ts). What's missing reads as missing; a request that has read too much fails.
 */
const unlessFatal = <T>(e: unknown, missing: T): T => {
  if ((e as { fatal?: boolean } | undefined)?.fatal) throw e;
  return missing;
};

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

/** A folder of one commit's tree: its own tree id and each entry's mode and id, by name. */
interface FolderAt {
  oid: string;
  entries: Map<string, string>;
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const infoOf = (c: Commit): CommitInfo => {
  const { name, ...rest } = madeBy(c);
  return { oid: c.oid, subject: c.commit.message.trim().split("\n")[0] ?? "", author: name, ...rest };
};
/** When it was committed, for the order of a walk: one that doesn't say comes last. */
const committed = (c: Commit) => c.commit.committer?.timestamp || 0;
/** One person across their commits: by email, else by name. */
const personKey = (a: { name: string; email: string }) => a.email.trim().toLowerCase() || a.name;
const splitPath = (path: string) => {
  const i = path.lastIndexOf("/");
  return [i < 0 ? "" : path.slice(0, i), path.slice(i + 1)] as const;
};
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

export class Repo<F extends GitFs = GitFs> {
  /**
   * isomorphic-git's cache: each pack it read, whole, and its index parsed, until reset(). The server resets it after
   * each request (backend/index.ts), or it would hold every pack the repository has; with `packed`, it reads no pack.
   */
  private cache: object;
  /** Answers about one commit (rows' last commits, activity, languages): a commit never changes, so they keep. */
  private memo = new Map<string, Promise<unknown>>();

  private constructor(
    readonly fs: F,
    private answers?: Answers,
    readonly packed?: PackedObjects,
  ) {
    this.cache = packed ? packedCache(packed) : {};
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
  async log(branch: string, depth = 300, path?: string): Promise<Commit[]> {
    const head = await this.head(branch);
    if (!head) return [];
    if (!path) {
      // One that can't be read throws: the branch isn't without commits.
      await this.readCommit(head);
      const out: Commit[] = [];
      for await (const c of this.walk(head, depth)) out.push(c);
      return out;
    }
    return this.remember(`log2:${head}:${depth}:${path}`, async () => {
      const [dir, name] = splitPath(path);
      const folder = this.folders(dir);
      const out: Commit[] = [];
      // The commits whose history the path's comes from: past a parent it's the same in, only that parent (git's
      // history simplification), so a merge that kept one side's version never credits the other side's.
      // Only commits passed on to are queued, so no clock skew between commits can skip one.
      const queue = this.queue();
      const seen = new Set<string>();
      await queue.push(head);
      for (let n = 0; n < PATH_WALK_MAX && out.length < depth; n++) {
        const c = queue.pop();
        if (!c) break;
        if (seen.has(c.oid)) continue;
        seen.add(c.oid);
        const mine = (await folder(c.oid))?.entries.get(name);
        const parents = await Promise.all(c.commit.parent.map(async (p) => (await folder(p))?.entries.get(name)));
        // Not there, nor in any parent (a first commit without it): nothing to go on to.
        if (mine === undefined && parents.every((p) => p === undefined)) {
          if (c.commit.parent.length) await queue.push(c.commit.parent[0]);
          continue;
        }
        const same = parents.findIndex((p) => p === mine);
        if (same >= 0) {
          await queue.push(c.commit.parent[same]);
          continue;
        }
        for (const p of c.commit.parent) await queue.push(p);
        out.push(leanCommit(c));
      }
      return out;
    });
  }

  /**
   * For each entry of `dir` in `commit`, the newest commit that changed it: walking back, the first whose entry
   * differs from every parent's (so a merge counts only for what it changed itself). Entries older than the walk's
   * reach have none.
   */
  lastCommits(commit: string, dir = ""): Promise<Record<string, CommitInfo>> {
    const key = (oid: string) => `last2:${oid}:${dir}`;
    return this.remember(key(commit), async () => {
      const folder = this.folders(dir);
      // From an earlier commit's answer: what each newer commit changed in the folder, oldest first, the newest winning.
      const since = await this.since<Record<string, CommitInfo>>(commit, key);
      if (since) {
        const out: Record<string, CommitInfo> = Object.assign(Object.create(null), since.base);
        let before = await folder(since.after[0].commit.parent[0]);
        for (const c of since.after) {
          const mine = await folder(c.oid);
          if (mine && mine.oid !== before?.oid) for (const [name, e] of mine.entries) if (before?.entries.get(name) !== e) out[name] = infoOf(c);
          before = mine;
        }
        return Object.fromEntries(Object.entries(out).filter(([name]) => before?.entries.has(name)));
      }
      const left = new Set((await folder(commit))?.entries.keys());
      // With no prototype: a file may be named __proto__.
      const out: Record<string, CommitInfo> = Object.create(null);
      // Each commit's names still looked for in it: past a parent an entry is the same in, only that parent (git's
      // history simplification), so a merge that kept one side's version never credits the other side's.
      // Only commits passed on to are queued, each with its names (again, if more come after it was looked at: clock
      // skew between commits), so none is skipped.
      const live = new Map<string, Set<string>>();
      const queue = this.queue();
      const pass = async (oid: string, names: Iterable<string>) => {
        const got = live.get(oid) ?? new Set<string>();
        for (const n of names) if (left.has(n)) got.add(n);
        if (!got.size) return;
        live.set(oid, got);
        await queue.push(oid);
      };
      await pass(commit, left);
      for (let n = 0; n < PATH_WALK_MAX && left.size; n++) {
        const c = queue.pop();
        if (!c) break;
        const names = live.get(c.oid);
        live.delete(c.oid);
        if (!names) continue;
        const mine = await folder(c.oid);
        if (!mine) continue;
        const parents = await Promise.all(c.commit.parent.map(folder));
        // The folder is as it was in a parent: nothing in it changed here.
        const sameFolder = parents.findIndex((p) => p?.oid === mine.oid);
        if (sameFolder >= 0) {
          await pass(c.commit.parent[sameFolder], names);
          continue;
        }
        for (const name of names) {
          if (!left.has(name)) continue;
          const e = mine.entries.get(name);
          if (e === undefined) continue;
          const same = parents.findIndex((p) => p?.entries.get(name) === e);
          if (same >= 0) {
            await pass(c.commit.parent[same], [name]);
            continue;
          }
          out[name] = infoOf(c);
          left.delete(name);
        }
      }
      return out;
    });
  }

  /** How many commits lead to `commit`, by whom, and on which days. */
  activity(commit: string): Promise<Activity> {
    const key = (oid: string) => `activity:${oid}`;
    return this.remember(key(commit), async () => {
      const people = new Map<string, Contributor>();
      const days = new Map<number, number>();
      let commits = 0;
      let more = false;
      const count = (c: Commit, newer: boolean) => {
        commits++;
        const a = madeBy(c);
        const t = a.time;
        const id = personKey(a);
        const p = people.get(id);
        if (p) {
          p.commits++;
          if (t !== undefined) Object.assign(p, { first: Math.min(p.first ?? t, t), last: Math.max(p.last ?? t, t) });
          // A person keeps the name they use now.
          if (newer) Object.assign(p, { name: a.name, email: a.email });
        } else people.set(id, { name: a.name, email: a.email, commits: 1, first: t, last: t });
        if (t === undefined) return;
        const day = Math.floor(t / 86_400_000);
        days.set(day, (days.get(day) ?? 0) + 1);
      };
      // An earlier commit's counts plus the commits since, when they all fit.
      const since = await this.since<Activity>(commit, key);
      if (since && !since.base.more && since.base.commits + since.after.length <= ACTIVITY_MAX) {
        commits = since.base.commits;
        for (const p of since.base.contributors) people.set(personKey(p), { ...p });
        for (const [day, n] of since.base.days) days.set(day, n);
        for (const c of since.after) count(c, true);
      } else {
        // Newest first.
        for await (const c of this.walk(commit, ACTIVITY_MAX + 1)) {
          if (commits === ACTIVITY_MAX) {
            more = true;
            break;
          }
          count(c, false);
        }
      }
      return {
        commits,
        more,
        contributors: [...people.values()].sort((x, y) => y.commits - x.commits || (y.last ?? 0) - (x.last ?? 0)),
        days: [...days].sort((x, y) => x[0] - y[0]),
      };
    });
  }

  /** The languages of a commit's files, by bytes, most first (languages.ts says what counts). */
  languages(commit: string): Promise<LanguageBytes[]> {
    return this.remember(`languages:${commit}`, async () => {
      const bytes = new Map<string, number>();
      let files = 0;
      const visit = async (tree: string, prefix: string): Promise<void> => {
        for (const e of (await this.tree(tree)).tree) {
          const path = prefix + e.path;
          if (e.type === "tree") {
            if (!isVendored(path)) await visit(e.oid, `${path}/`);
            continue;
          }
          // Symlinks and submodules aren't code.
          if (e.type !== "blob" || e.mode === "120000" || files >= LANGUAGE_FILES_MAX) continue;
          const lang = languageFor(path);
          if (!lang) continue;
          files++;
          // Its size from its entry when it's stored whole: never made (a blob past OBJECT_MAX can't be).
          const size = this.packed?.sizeOf(e.oid) ?? (await this.readBlob(e.oid)).byteLength;
          bytes.set(lang, (bytes.get(lang) ?? 0) + size);
        }
      };
      await visit(commit, "");
      return [...bytes].map(([name, n]) => ({ name, bytes: n })).sort((a, b) => b.bytes - a.bytes);
    });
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
    const clean = text.replace(/\s+/g, " ").trim().slice(0, 350);
    if (clean) await this.fs.promises.writeFile(`${GITDIR}/description`, `${clean}\n`);
    else await this.fs.promises.unlink(`${GITDIR}/description`).catch(() => {});
    await this.fs.flush();
    return clean;
  }

  /** Commits reachable from `start`, newest first by commit time, at most `max`. A parent the repository lacks (a shallow clone's edge) ends that line. */
  private async *walk(start: string, max: number): AsyncGenerator<Commit> {
    const seen = new Set([start]);
    const queue = this.queue();
    await queue.push(start);
    for (let n = 0; n < max; n++) {
      const c = queue.pop();
      if (!c) return;
      yield c;
      for (const p of c.commit.parent) {
        if (seen.has(p)) continue;
        seen.add(p);
        await queue.push(p);
      }
    }
  }

  /**
   * Commits to look at, the newest by commit time first: one queued already isn't queued twice, and one the repository
   * lacks (a shallow clone's edge) isn't queued.
   */
  private queue() {
    const items: Commit[] = [];
    const queued = new Set<string>();
    return {
      push: async (oid: string) => {
        if (queued.has(oid)) return;
        queued.add(oid);
        try {
          items.push(await this.readCommit(oid));
        } catch (e) {
          queued.delete(oid);
          unlessFatal(e, undefined);
        }
      },
      pop: (): Commit | undefined => {
        if (!items.length) return undefined;
        let i = 0;
        for (let j = 1; j < items.length; j++) if (committed(items[j]) > committed(items[i])) i = j;
        const [c] = items.splice(i, 1);
        queued.delete(c.oid);
        return c;
      },
    };
  }

  /** `dir` in any commit's tree, read once per commit for one walk. */
  private folders(dir: string): (commit: string) => Promise<FolderAt | undefined> {
    const seen = new Map<string, Promise<FolderAt | undefined>>();
    return (commit) => {
      let got = seen.get(commit);
      if (!got) {
        got = this.folder(commit, dir)
          .then((at) => at && { oid: at.oid, entries: new Map(at.tree.map((e) => [e.path, `${e.mode} ${e.oid}`])) })
          .catch((e: unknown) => unlessFatal(e, undefined));
        seen.set(commit, got);
      }
      return got;
    };
  }

  /** An answer already worked out (in memory, being worked out, or kept), without working it out. */
  private async known<T>(key: string): Promise<T | undefined> {
    const got = this.memo.get(key) as Promise<T> | undefined;
    if (got) return got.catch(() => undefined);
    return this.answers?.get(key) as T | undefined;
  }

  /**
   * The newest ancestor of `commit` with an answer already worked out (`key` names it), reached through commits of one
   * parent each, at most SINCE_MAX back; and the commits after it, oldest first. None past a merge or the first commit.
   */
  private async since<T>(commit: string, key: (oid: string) => string): Promise<{ base: T; after: Commit[] } | undefined> {
    const after: Commit[] = [];
    let at = commit;
    for (let i = 0; i < SINCE_MAX; i++) {
      const c = await this.readCommit(at).catch((e: unknown) => unlessFatal(e, undefined));
      if (c?.commit.parent.length !== 1) return undefined;
      after.unshift(c);
      at = c.commit.parent[0];
      const base = await this.known<T>(key(at));
      if (base !== undefined) return { base, after };
    }
    return undefined;
  }

  private remember<T>(key: string, make: () => Promise<T>): Promise<T> {
    let got = this.memo.get(key) as Promise<T> | undefined;
    if (!got) {
      const kept = this.answers?.get(key) as T | undefined;
      got =
        kept !== undefined
          ? Promise.resolve(kept)
          : make().then((v) => {
              this.answers?.put(key, v);
              return v;
            });
      got.catch(() => this.memo.delete(key));
      this.memo.set(key, got);
      if (this.memo.size > 64) this.memo.delete(this.memo.keys().next().value!);
    }
    return got;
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

  /** The tree `oid` is, or the one of the commit it is: its id and entries (tree.ts). */
  private async tree(oid: string): Promise<{ oid: string; tree: TreeEntry[] }> {
    const { type, bytes } = await this.readObject(oid);
    const of = type === "commit" ? treeOf(bytes) : undefined;
    if (of) return this.tree(of);
    if (type !== "tree") throw new Error(`${oid} is a ${type}, not a folder.`);
    return { oid, tree: readTree(bytes) };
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
  private async folder(from: string, dir: string): Promise<{ oid: string; tree: TreeEntry[] } | undefined> {
    if (!dir) return this.tree(from);
    const at = await this.entryAt(from, dir);
    return at?.type === "tree" ? this.tree(at.oid) : undefined;
  }

  /** A folder of a commit's tree ("" is the root), folders first; empty when there is none. One that can't be read throws: it isn't empty. */
  async list(commit: string, dir = ""): Promise<Entry[]> {
    const { tree } = (await this.folder(commit, dir)) ?? { tree: [] };
    return tree.map((e) => ({ name: e.path, path: dir ? `${dir}/${e.path}` : e.path, type: e.type, oid: e.oid, mode: e.mode })).sort(byKind);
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
   * commit the changes were made on (null: none yet); a branch that moved since throws MovedError.
   */
  async commit({ branch, message, author, changes, expect }: { branch: string; message: string; author: Author; changes: Changes; expect?: string | null }): Promise<string> {
    const text = message.trim();
    if (!text) throw new Error("Write a commit message.");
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
    const who = { name: author.name, email: author.email, timestamp: Math.floor(now / 1000), timezoneOffset: new Date(now).getTimezoneOffset() };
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
      entries.set(name, { mode: had?.type === "blob" ? had.mode : "100644", path: name, oid, type: "blob" });
    }
    if (!entries.size) return undefined;
    return this.putTree([...entries.values()]);
  }

  private putTree(entries: TreeEntry[]): Promise<string> {
    return git.writeObject({ fs: this.fs, gitdir: GITDIR, type: "tree", object: treeBytes(entries), format: "content" });
  }

  /** What a commit changed against its first parent: each file, with its lines added and removed when it's text. */
  async changesIn(oid: string): Promise<FileChange[]> {
    const files = await this.filesChangedIn(oid);
    let left = COUNT_MAX;
    for (const f of files) left = await this.count(f, left);
    return files;
  }

  /** Whether blob `blob` is a side of a file commit `oid` changed: a check, so no file is read. */
  async changedBlobIn(oid: string, blob: string): Promise<boolean> {
    return (await this.filesChangedIn(oid)).some((f) => f.before === blob || f.after === blob);
  }

  private async filesChangedIn(oid: string): Promise<FileChange[]> {
    const { commit } = await this.readCommit(oid);
    const before = commit.parent[0] ? (await this.readCommit(commit.parent[0])).commit.tree : undefined;
    return this.diffTrees(before, commit.tree, "");
  }

  /**
   * Sets a changed file's lines added and removed, whether a tool wrote it and whether it's too large to diff
   * (tooLargeToDiff); what's left of `left` (COUNT_MAX) after its reads. A submodule or a binary file has no lines: 0
   * and 0. Uncounted (no lines set), and nothing left, when a side would pass what's left; uncounted when a side can't
   * be read: an object the repository lacks, a delta made from one past OBJECT_MAX, or the request's read budget spent.
   */
  private async count(f: FileChange, left: number): Promise<number> {
    if (isSubmodule(f)) {
      Object.assign(f, { add: 0, del: 0 });
      return left;
    }
    const texts: string[] = [];
    for (const oid of [f.before, f.after]) {
      if (!oid) {
        texts.push("");
        continue;
      }
      let bytes: Uint8Array | undefined;
      try {
        bytes = left < OBJECT_COST ? undefined : this.packed?.has(oid) ? await this.packed.readUpTo(oid, left - OBJECT_COST) : await this.readBlob(oid);
      } catch {
        return left - OBJECT_COST;
      }
      if (!bytes) return 0;
      left -= bytes.byteLength + OBJECT_COST;
      const text = asText(bytes);
      if (text === undefined) {
        Object.assign(f, { add: 0, del: 0, binary: true });
        return left;
      }
      texts.push(text);
    }
    const [a, b] = texts as [string, string];
    Object.assign(f, lineCounts(a, b), isGenerated(b || a) && { generated: true }, tooLargeToDiff(a, b) && { tooLarge: true });
    return left;
  }

  private async diffTrees(a: string | undefined, b: string | undefined, prefix: string): Promise<FileChange[]> {
    if (a === b) return [];
    const read = async (oid?: string) => new Map(oid ? (await this.tree(oid)).tree.map((e) => [e.path, e]) : []);
    const [ea, eb] = await Promise.all([read(a), read(b)]);
    const out: FileChange[] = [];
    for (const name of [...new Set([...ea.keys(), ...eb.keys()])].sort()) {
      const x = ea.get(name);
      const y = eb.get(name);
      if (x && y && x.oid === y.oid && x.mode === y.mode) continue;
      const path = prefix + name;
      const xTree = x?.type === "tree" ? x.oid : undefined;
      const yTree = y?.type === "tree" ? y.oid : undefined;
      if (xTree || yTree) out.push(...(await this.diffTrees(xTree, yTree, `${path}/`)));
      const xFile = x && x.type !== "tree" ? x : undefined;
      const yFile = y && y.type !== "tree" ? y : undefined;
      if (!xFile && !yFile) continue;
      const blob = (e?: TreeEntry) => (e?.type === "blob" ? e.oid : undefined);
      out.push({ path, status: !xFile ? "added" : !yFile ? "deleted" : "modified", before: blob(xFile), after: blob(yFile) });
    }
    return out;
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

  async deleteBranch(name: string) {
    await git.deleteBranch({ fs: this.fs, gitdir: GITDIR, ref: name });
    await this.fs.flush();
  }

  /** Every ref a clone gets: HEAD first, then branches and tags, as [oid, name]. */
  async refs(): Promise<[string, string][]> {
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

  /**
   * The whole repository as a git bundle (`git clone repo.bundle`); undefined while it has no commits. Made whole, for
   * a repository on this device; the server sends its bundle as it makes it (backend/fetch.ts).
   */
  async exportBundle(): Promise<Uint8Array | undefined> {
    const refs = await this.refs();
    if (!refs.length) return undefined;
    const seen = new Set<string>();
    const walk = async (oid: string): Promise<void> => {
      if (seen.has(oid)) return;
      seen.add(oid);
      const { type, bytes } = await this.readObject(oid);
      if (type === "commit") {
        const { commit } = await this.readCommit(oid);
        await walk(commit.tree);
        for (const p of commit.parent) await walk(p);
      } else if (type === "tag") {
        const of = targetOf(bytes);
        if (!of) throw new Error("A tag of this repository is damaged.");
        await walk(of);
      } else if (type === "tree") {
        for (const e of readTree(bytes)) {
          if (e.type === "tree") await walk(e.oid);
          else if (e.type === "blob") seen.add(e.oid);
        }
      }
    };
    for (const [oid] of refs) await walk(oid);
    return buildBundle(refs, await this.pack([...seen]));
  }

  /** A packfile of these objects (whole objects, no deltas). */
  async pack(oids: string[]): Promise<Uint8Array> {
    return (await git.packObjects({ ...this.o, oids })).packfile!;
  }

  /**
   * Stores a packfile as it came, with its index, so its objects are the repository's. A pack that's malformed, thin (a delta on an object outside it), holds an object over
   * OBJECT_MAX (a whole blob over BLOB_MAX), chains deltas deeper than DEPTH_MAX or is more work than PACK_BUDGET
   * throws PackError (pack.ts), having stored nothing. A server takes a push's pack from where it streamed in instead
   * (backend/intake.ts).
   */
  async storePack(pack: Uint8Array): Promise<void> {
    const { idx, entries } = await indexPack(pack, { max: OBJECT_MAX, blobMax: BLOB_MAX });
    // The pack first: git and isomorphic-git find a pack by its index.
    const name = `pack-${hex(pack.subarray(pack.length - 20))}`;
    const file = `${GITDIR}/objects/pack/${name}`;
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
  async reachedFrom(tips: string[], wanted: string[]): Promise<Set<string>> {
    const want = new Set(wanted);
    const found = new Set<string>();
    if (!want.size) return found;
    const seen = new Set<string>();
    const stack = [...tips];
    while (stack.length && found.size < want.size) {
      const oid = stack.pop()!;
      if (seen.has(oid)) continue;
      seen.add(oid);
      if (want.has(oid)) found.add(oid);
      const type = await this.typeOf(oid);
      if (type === "commit") stack.push(...((await this.readCommit(oid).catch(() => undefined))?.commit.parent ?? []));
      else if (type === "tag") {
        const of = targetOf((await this.readObject(oid)).bytes);
        if (of) stack.push(of);
      }
    }
    return found;
  }

  /** Fills an empty repository from a git bundle (`git bundle create x.bundle --all`): its branches, tags and history. */
  async importBundle(bytes: Uint8Array): Promise<void> {
    const { refs, pack } = parseBundle(bytes);
    await this.fillFromBundle(refs, () => this.storePack(pack));
  }

  /**
   * Fills an empty repository from a bundle whose header gave `refs`: `store` takes its pack in (storePack, or a
   * server's from where its upload is: backend/index.ts), then the refs are written.
   */
  async fillFromBundle(refs: [string, string][], store: () => Promise<unknown>): Promise<void> {
    if ((await this.branches()).length || (await git.listTags({ fs: this.fs, gitdir: GITDIR })).length) throw new Error("Bundles go into a new, empty repository.");
    const kept = refs.filter(([, r]) => r.startsWith("refs/heads/") || r.startsWith("refs/tags/"));
    // A clone's other branches are only under refs/remotes/<remote>/: each becomes a branch of its name, unless the
    // bundle has one by that name. And a HEAD on a commit no branch is at (a detached checkout) gets a branch, so
    // neither its commits nor the checkout git clone would give are lost.
    // One of a clone's remote branches that is a kept ref's folder, or has one as its folder, doesn't take its name: the
    // bundle's own branches and tags come first, and both can't be refs. Its commit is kept under another name when
    // nothing else reaches it.
    const named = new Set(kept.map(([, r]) => r));
    /** Remote branches left out for a name taken: kept under another name below, when nothing kept reaches them. */
    const aside: [string, string, string][] = [];
    for (const [oid, r] of refs) {
      const [, remote, name] = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(r) ?? [];
      if (!remote || !name || name === "HEAD") continue;
      if (named.has(`refs/heads/${name}`) || folderClash(`refs/heads/${name}`, named)) {
        aside.push([oid, remote, name]);
        continue;
      }
      named.add(`refs/heads/${name}`);
      kept.push([oid, `refs/heads/${name}`]);
    }
    const head = refs.find(([, r]) => r === "HEAD")?.[0];
    if (head && !kept.some(([oid, r]) => oid === head && r.startsWith("refs/heads/"))) {
      const name = `refs/heads/detached-${head.slice(0, 7)}`;
      if (!named.has(name)) kept.push([head, name]);
    }
    const branches = kept.filter(([, r]) => r.startsWith("refs/heads/")).map(([oid, r]) => [oid, r.slice(11)] as const);
    if (!branches.length) throw new Error("This bundle has no branches.");
    // Every ref checked before any is written, so a bad bundle leaves no refs (a ref git refuses, one above or below
    // another, or one naming an object its pack lacks): only its pack, which nothing reaches.
    for (const [, ref] of kept) if (!validRef(ref)) throw new Error(`The bundle names a ref git refuses: ${ref}.`);
    // A ref above another is one of its folders: each ref's folders looked up in the set of names (not a sort: a-b
    // sorts between a and a/b).
    const names = new Set(kept.map(([, r]) => r));
    for (const name of names) if (aboveIn(name, names)) throw new RefClash(name);
    await store();
    for (const [oid, ref] of kept) {
      const type = await this.typeOf(oid);
      if (!type) throw new Error(`The bundle's ${ref} names ${oid.slice(0, 7)}, which its pack lacks.`);
      if (ref.startsWith("refs/heads/") && type !== "commit") throw new Error(`The bundle's branch ${ref.slice(11)} names a ${type}, not a commit.`);
    }
    // A fetched commit only a left-out remote branch names (a fetch not merged into the branch of that name) would be
    // lost: it becomes a branch of its own, <remote>-<name>, or with its folders flattened (<remote>-a-b for a/b) when a
    // branch is one of those folders.
    const reached = await this.reachedFrom(
      kept.map(([oid]) => oid),
      aside.map(([oid]) => oid),
    );
    for (const [oid, remote, name] of aside) {
      if (reached.has(oid) || (await this.typeOf(oid)) !== "commit") continue;
      reached.add(oid);
      const stems = [`refs/heads/${remote}-${name}`, `refs/heads/${remote}-${name.replaceAll("/", "-")}`];
      const ref = stems.flatMap((stem) => Array.from({ length: 99 }, (_, n) => (n ? `${stem}-${n + 1}` : stem))).find((r) => validRef(r) && !names.has(r) && !folderClash(r, names));
      if (!ref) throw new Error(`No branch name is free for ${remote}/${name}, whose commits nothing else in the bundle reaches.`);
      names.add(ref);
      kept.push([oid, ref]);
    }
    for (const [oid, ref] of kept) await git.writeRef({ fs: this.fs, gitdir: GITDIR, ref, value: oid, force: true });
    const pick =
      branches.find(([oid, b]) => oid === head && (b === "main" || b === "master")) ??
      branches.find(([oid]) => oid === head) ??
      branches.find(([, b]) => b === "main" || b === "master") ??
      branches[0];
    await git.writeRef({ fs: this.fs, gitdir: GITDIR, ref: "HEAD", value: `refs/heads/${pick[1]}`, symbolic: true, force: true });
    await this.fs.flush();
  }
}

/** Whether one of `ref`'s folders (refs/heads/a of refs/heads/a/b) is a ref in `names`. */
function aboveIn(ref: string, names: ReadonlySet<string>): boolean {
  const parts = ref.split("/");
  for (let i = 3; i < parts.length; i++) if (names.has(parts.slice(0, i).join("/"))) return true;
  return false;
}

/** Whether `ref` can't sit beside `names`: one of its folders is one of them, or it is one of theirs. */
function folderClash(ref: string, names: ReadonlySet<string>): boolean {
  if (aboveIn(ref, names)) return true;
  for (const n of names) if (n.startsWith(`${ref}/`)) return true;
  return false;
}
