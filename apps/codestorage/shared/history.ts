// Read-only commit history, activity, language breakdown, and tree diffs for a Repo.
import { isGenerated, lineCounter, tooLargeToDiff } from "alto-ui/diff-counts";
import type { CommitObject, ReadCommitResult, TreeEntry } from "isomorphic-git";
import { asText } from "./content";
import { isVendored, languageFor } from "./languages";
import { OBJECT_COST } from "./pack-format";
import { entryIn, namesChanged } from "./tree";

export interface FileChange {
  path: string;
  status: "added" | "modified" | "deleted";
  /** Blob ids before and after; submodules have none. */
  before?: string;
  after?: string;
  /**
   * Lines added and removed (lineCounter), so a page says them before it diffs: 0 and 0 for a binary file or a submodule,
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

/** What the clock said where madeBy's person made a commit, as `git log` has it: its date and time read as UTC (ms); undefined where it doesn't say when. */
export function madeThere(c: Commit): number | undefined {
  const { time } = madeBy(c);
  return time === undefined ? undefined : time - ((c.commit.author ?? c.commit.committer)?.timezoneOffset || 0) * 60_000;
}

/** A path's history; `cut`: PATH_WALK_MAX stopped the walk with commits left to look at, so there may be more of it. */
export type Log = Commit[] & { cut?: true };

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
  /** What the clock there said (madeThere). */
  there?: number;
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
  /** The oldest and the newest commit: when each was made, and what the clock there said (madeThere). None where no commit says when. */
  first?: { time: number; there: number };
  last?: { time: number; there: number };
  /** Commits per day, oldest first: [days since 1970, commits], by the date where each was made. */
  days: [number, number][];
}

export interface LanguageBytes {
  name: string;
  bytes: number;
}

/** How far back the counts in Activity go. */
const ACTIVITY_MAX = 10_000;
/** How many commits a folder's rows and a path's history look through. Not the newest ones: at a merge, a side the path doesn't come from is passed over. */
export const PATH_WALK_MAX = 2000;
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
 * `e` again, if it's one no read may take for "not there": the server's budget for a request, spent (an error with
 * `fatal` set, ReadTooMuch). What's missing reads as missing; a request that has read too much fails.
 */
export const unlessFatal = <T>(e: unknown, missing: T): T => {
  if ((e as { fatal?: boolean } | undefined)?.fatal) throw e;
  return missing;
};

/** A folder of one commit's tree: its own tree id and its bytes (tree.ts). */
interface FolderAt {
  oid: string;
  bytes: Uint8Array;
}

const infoOf = (c: Commit): CommitInfo => {
  const { name, ...rest } = madeBy(c);
  return { oid: c.oid, subject: c.commit.message.trim().split("\n")[0] ?? "", author: name, ...rest, there: madeThere(c) };
};
/** When it was committed, for the order of a walk: one that doesn't say comes last. */
const committed = (c: Commit) => c.commit.committer?.timestamp || 0;
/** One person across their commits: by email, else by name. */
const personKey = (a: { name: string; email: string }) => a.email.trim().toLowerCase() || a.name;
const splitPath = (path: string) => {
  const i = path.lastIndexOf("/");
  return [i < 0 ? "" : path.slice(0, i), path.slice(i + 1)] as const;
};

/** The read-only repository surface history queries walk and memoize over. */
export interface HistoryRepo {
  readonly packed?: {
    has(oid: string): boolean;
    sizeOf(oid: string): number | undefined;
    readUpTo(oid: string, max: number): Promise<Uint8Array | undefined>;
  };
  head(branch: string): Promise<string | undefined>;
  readCommit(oid: string): Promise<Commit>;
  readBlob(oid: string): Promise<Uint8Array>;
  tree(oid: string): Promise<{ oid: string; tree: TreeEntry[] }>;
  folder(from: string, dir: string): Promise<FolderAt | undefined>;
  known<T>(key: string): Promise<T | undefined>;
  remember<T>(key: string, make: () => Promise<T>): Promise<T>;
}

/** A branch's commits, newest first; with `path`, only those that changed it (as `git log -- path`). */
export async function log(repo: HistoryRepo, branch: string, depth = 300, path?: string): Promise<Log> {
  const head = await repo.head(branch);
  if (!head) return [];
  if (!path) {
    // One that can't be read throws: the branch isn't without commits.
    await repo.readCommit(head);
    const out: Commit[] = [];
    for await (const c of walk(repo, head, depth)) out.push(c);
    return out;
  }
  const got = await repo.remember(`log3:${head}:${depth}:${path}`, async () => {
    const [dir, name] = splitPath(path);
    /** What it is in each commit looked at, kept without the folder it is in. */
    const entries = new Map<string, Promise<string | undefined>>();
    const entry = (oid: string) => {
      let got = entries.get(oid);
      if (!got) entries.set(oid, (got = repo.folder(oid, dir).then((at) => at && entryIn(at.bytes, name)).catch((e: unknown) => unlessFatal(e, undefined))));
      return got;
    };
    const out: Commit[] = [];
    // The commits whose history the path's comes from: past a parent it's the same in, only that parent (git's
    // history simplification), so a merge that kept one side's version never credits the other side's.
    // Only commits passed on to are queued, so no clock skew between commits can skip one.
    const q = queue(repo);
    const seen = new Set<string>();
    await q.push(head);
    for (let n = 0; n < PATH_WALK_MAX && out.length < depth; n++) {
      const c = q.pop();
      if (!c) break;
      if (seen.has(c.oid)) continue;
      seen.add(c.oid);
      const mine = await entry(c.oid);
      const parents = await Promise.all(c.commit.parent.map(entry));
      // Not there, nor in any parent (a first commit without it): nothing to go on to.
      if (mine === undefined && parents.every((p) => p === undefined)) {
        if (c.commit.parent.length) await q.push(c.commit.parent[0]);
        continue;
      }
      const same = parents.findIndex((p) => p === mine);
      if (same >= 0) {
        await q.push(c.commit.parent[same]);
        continue;
      }
      for (const p of c.commit.parent) await q.push(p);
      out.push(leanCommit(c));
    }
    // One looked at already may be queued again: only another is left to look at.
    let next = out.length < depth ? q.pop() : undefined;
    while (next && seen.has(next.oid)) next = q.pop();
    return { commits: out, cut: !!next };
  });
  return got.cut ? Object.assign(got.commits, { cut: true as const }) : got.commits;
}

/**
 * For each entry of `dir` in `commit`, the newest commit that changed it: walking back, the first whose entry
 * differs from every parent's (so a merge counts only for what it changed itself). Entries older than the walk's
 * reach have none.
 */
export function lastCommits(repo: HistoryRepo, commit: string, dir = ""): Promise<Record<string, CommitInfo>> {
  const key = (oid: string) => `last3:${oid}:${dir}`;
  return repo.remember(key(commit), async () => {
    const folder = folders(repo, dir);
    // From an earlier commit's answer: what each newer commit changed in the folder, oldest first, the newest winning.
    const found = await since<Record<string, CommitInfo>>(repo, commit, key);
    if (found) {
      const out: Record<string, CommitInfo> = Object.assign(Object.create(null), found.base);
      let before = await folder(found.after[0].commit.parent[0]);
      for (const c of found.after) {
        const mine = await folder(c.oid);
        if (mine && mine.oid !== before?.oid) for (const name of changed(mine, before)) out[name] = infoOf(c);
        before = mine;
      }
      const there = new Set(before && changed(before));
      return Object.fromEntries(Object.entries(out).filter(([name]) => there.has(name)));
    }
    const top = await folder(commit);
    const left = new Set(top && changed(top));
    // With no prototype: a file may be named __proto__.
    const out: Record<string, CommitInfo> = Object.create(null);
    // Each commit's names still looked for in it: past a parent an entry is the same in, only that parent (git's
    // history simplification), so a merge that kept one side's version never credits the other side's.
    // Only commits passed on to are queued, each with its names (again, if more come after it was looked at: clock
    // skew between commits), so none is skipped.
    const live = new Map<string, Set<string>>();
    const q = queue(repo);
    const pass = async (oid: string, names: Set<string>) => {
      if (!names.size) return;
      const got = live.get(oid);
      if (got) for (const n of names) got.add(n);
      else live.set(oid, names);
      await q.push(oid);
    };
    await pass(commit, new Set(left));
    for (let n = 0; n < PATH_WALK_MAX && left.size; n++) {
      const c = q.pop();
      if (!c) break;
      let names = live.get(c.oid);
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
      // Each goes on to the first parent it is the same in. Only those that changed are gone through: most of a folder didn't.
      for (const [i, p] of parents.entries()) {
        const differ = new Set<string>();
        for (const name of changed(mine, p)) if (names.delete(name)) differ.add(name);
        await pass(c.commit.parent[i], names);
        names = differ;
      }
      for (const name of names) {
        out[name] = infoOf(c);
        left.delete(name);
      }
    }
    return out;
  });
}

/** How many commits lead to `commit`, by whom, and on which days. */
export function activity(repo: HistoryRepo, commit: string): Promise<Activity> {
  const key = (oid: string) => `activity3:${oid}`;
  return repo.remember(key(commit), async () => {
    const people = new Map<string, Contributor>();
    const days = new Map<number, number>();
    let commits = 0;
    let more = false;
    let first: Activity["first"];
    let last: Activity["last"];
    const tally = (c: Commit, newer: boolean) => {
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
      const there = madeThere(c)!;
      if (!first || t < first.time) first = { time: t, there };
      if (!last || t > last.time) last = { time: t, there };
      const day = Math.floor(there / 86_400_000);
      days.set(day, (days.get(day) ?? 0) + 1);
    };
    // An earlier commit's counts plus the commits since, when they all fit.
    const found = await since<Activity>(repo, commit, key);
    if (found && !found.base.more && found.base.commits + found.after.length <= ACTIVITY_MAX) {
      ({ commits, first, last } = found.base);
      for (const p of found.base.contributors) people.set(personKey(p), { ...p });
      for (const [day, n] of found.base.days) days.set(day, n);
      for (const c of found.after) tally(c, true);
    } else {
      // Newest first.
      for await (const c of walk(repo, commit, ACTIVITY_MAX + 1)) {
        if (commits === ACTIVITY_MAX) {
          more = true;
          break;
        }
        tally(c, false);
      }
    }
    return {
      commits,
      more,
      contributors: [...people.values()].sort((x, y) => y.commits - x.commits || (y.last ?? 0) - (x.last ?? 0)),
      first,
      last,
      days: [...days].sort((x, y) => x[0] - y[0]),
    };
  });
}

/** The languages of a commit's files, by bytes, most first (languageFor and isVendored say what counts). */
export function languages(repo: HistoryRepo, commit: string): Promise<LanguageBytes[]> {
  return repo.remember(`languages:${commit}`, async () => {
    const bytes = new Map<string, number>();
    let files = 0;
    const visit = async (tree: string, prefix: string): Promise<void> => {
      for (const e of (await repo.tree(tree)).tree) {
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
        const size = repo.packed?.sizeOf(e.oid) ?? (await repo.readBlob(e.oid)).byteLength;
        bytes.set(lang, (bytes.get(lang) ?? 0) + size);
      }
    };
    await visit(commit, "");
    return [...bytes].map(([name, n]) => ({ name, bytes: n })).sort((a, b) => b.bytes - a.bytes);
  });
}

/** What a commit changed against its first parent: each file, with its lines added and removed when it's text. */
export async function changesIn(repo: HistoryRepo, oid: string): Promise<FileChange[]> {
  const files = await filesChangedIn(repo, oid);
  const lines = lineCounter();
  let left = COUNT_MAX;
  for (const f of files) left = await count(repo, f, left, lines);
  return files;
}

/** Whether blob `blob` is a side of a file commit `oid` changed: a check, so no file is read. */
export async function changedBlobIn(repo: HistoryRepo, oid: string, blob: string): Promise<boolean> {
  return (await filesChangedIn(repo, oid)).some((f) => f.before === blob || f.after === blob);
}

/** Commits reachable from `start`, newest first by commit time, at most `max`. A parent the repository lacks (a shallow clone's edge) ends that line. */
async function* walk(repo: HistoryRepo, start: string, max: number): AsyncGenerator<Commit> {
  const seen = new Set([start]);
  const q = queue(repo);
  await q.push(start);
  for (let n = 0; n < max; n++) {
    const c = q.pop();
    if (!c) return;
    yield c;
    for (const p of c.commit.parent) {
      if (seen.has(p)) continue;
      seen.add(p);
      await q.push(p);
    }
  }
}

/**
 * Commits to look at, the newest by commit time first: one queued already isn't queued twice, and one the repository
 * lacks (a shallow clone's edge) isn't queued.
 */
function queue(repo: HistoryRepo) {
  const items: Commit[] = [];
  const queued = new Set<string>();
  return {
    push: async (oid: string) => {
      if (queued.has(oid)) return;
      queued.add(oid);
      try {
        items.push(await repo.readCommit(oid));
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

/** The names in the folder `mine` that are another file or folder in `before`, or not there. */
const changed = (mine: FolderAt, before?: FolderAt) => namesChanged(mine.bytes, before?.bytes ?? new Uint8Array());

/** How much of the folders read a walk keeps: every commit's of a folder of 1,000 files would be past a Worker's memory. */
const FOLDERS_KEPT = 8 * 1024 * 1024;

/** `dir` in any commit's tree, for one walk: those read last are kept, as a commit's own comes soon after it was read as a parent's. */
function folders(repo: HistoryRepo, dir: string): (commit: string) => Promise<FolderAt | undefined> {
  const seen = new Map<string, FolderAt | undefined>();
  let kept = 0;
  return async (commit) => {
    if (seen.has(commit)) return seen.get(commit);
    const at = await repo.folder(commit, dir).catch((e: unknown) => unlessFatal(e, undefined));
    if (seen.has(commit)) return at;
    seen.set(commit, at);
    kept += at?.bytes.length ?? 0;
    for (const [old, was] of seen) {
      if (kept <= FOLDERS_KEPT) break;
      seen.delete(old);
      kept -= was?.bytes.length ?? 0;
    }
    return at;
  };
}

/**
 * The newest ancestor of `commit` with an answer already worked out (`key` names it), reached through commits of one
 * parent each, at most SINCE_MAX back; and the commits after it, oldest first. None past a merge or the first commit.
 */
async function since<T>(repo: HistoryRepo, commit: string, key: (oid: string) => string): Promise<{ base: T; after: Commit[] } | undefined> {
  const after: Commit[] = [];
  let at = commit;
  for (let i = 0; i < SINCE_MAX; i++) {
    const c = await repo.readCommit(at).catch((e: unknown) => unlessFatal(e, undefined));
    if (c?.commit.parent.length !== 1) return undefined;
    after.unshift(c);
    at = c.commit.parent[0];
    const base = await repo.known<T>(key(at));
    if (base !== undefined) return { base, after };
  }
  return undefined;
}

async function filesChangedIn(repo: HistoryRepo, oid: string): Promise<FileChange[]> {
  const { commit } = await repo.readCommit(oid);
  const before = commit.parent[0] ? (await repo.readCommit(commit.parent[0])).commit.tree : undefined;
  return diffTrees(repo, before, commit.tree, "");
}

/**
 * Sets a changed file's lines added and removed (`lines` counts them), whether a tool wrote it and whether it's too
 * large to diff (tooLargeToDiff); what's left of `left` (COUNT_MAX) after its reads. A submodule or a binary file has no
 * lines: 0 and 0. Uncounted (no lines set), and nothing left, when a side would pass what's left; uncounted when a side
 * can't be read: an object the repository lacks, a delta made from one past OBJECT_MAX, or the request's read budget spent.
 */
async function count(repo: HistoryRepo, f: FileChange, left: number, lines: ReturnType<typeof lineCounter>): Promise<number> {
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
      bytes = left < OBJECT_COST ? undefined : repo.packed?.has(oid) ? await repo.packed.readUpTo(oid, left - OBJECT_COST) : await repo.readBlob(oid);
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
  Object.assign(f, lines(a, b), isGenerated(b || a) && { generated: true }, tooLargeToDiff(a, b) && { tooLarge: true });
  return left;
}

async function diffTrees(repo: HistoryRepo, a: string | undefined, b: string | undefined, prefix: string): Promise<FileChange[]> {
  if (a === b) return [];
  const read = async (oid?: string) => new Map(oid ? (await repo.tree(oid)).tree.map((e) => [e.path, e]) : []);
  const [ea, eb] = await Promise.all([read(a), read(b)]);
  const out: FileChange[] = [];
  for (const name of [...new Set([...ea.keys(), ...eb.keys()])].sort()) {
    const x = ea.get(name);
    const y = eb.get(name);
    if (x && y && x.oid === y.oid && x.mode === y.mode) continue;
    const path = prefix + name;
    const xTree = x?.type === "tree" ? x.oid : undefined;
    const yTree = y?.type === "tree" ? y.oid : undefined;
    if (xTree || yTree) out.push(...(await diffTrees(repo, xTree, yTree, `${path}/`)));
    const xFile = x && x.type !== "tree" ? x : undefined;
    const yFile = y && y.type !== "tree" ? y : undefined;
    if (!xFile && !yFile) continue;
    const blob = (e?: TreeEntry) => (e?.type === "blob" ? e.oid : undefined);
    out.push({ path, status: !xFile ? "added" : !yFile ? "deleted" : "modified", before: blob(xFile), after: blob(yFile) });
  }
  return out;
}
