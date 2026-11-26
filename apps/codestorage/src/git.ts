// One CodeStorage file = one bare git repository, real git objects through
// isomorphic-git on a file system: a RepoFs (fs.ts, the browser's IndexedDB)
// for a repository on this device, a SqlFs (backend/sqlfs.ts, the
// LiveWorker's SQLite) for one on the server. Nothing is checked out: the app
// reads trees and blobs from commits, and a commit is written straight from
// the changes the person made (path → new bytes, a blob already stored, or
// null to delete), so stock git clones it.
import git, { type CommitObject, type ReadCommitResult, type TagObject, type TreeEntry, type TreeObject } from "isomorphic-git";
import { buildBundle, parseBundle } from "./bundle";
import type { RepoFs } from "./fs";

/** The file system a repository lives in: isomorphic-git's promise fs, and flush() to save what changed. */
export interface GitFs {
  promises: RepoFs["promises"];
  flush(): Promise<void>;
}

export const GITDIR = "/git";
export const DEFAULT_BRANCH = "main";

export interface Author {
  name: string;
  email: string;
}

/** A blob the repository holds already (uploaded before a commit on the server). */
export interface BlobRef {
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
}

export type Commit = ReadCommitResult;

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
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
  /** Pack indexes, parsed once per open. */
  private cache = {};

  private constructor(readonly fs: F) {}

  /** The repository in `fs`, made (empty, on `main`) when there is none yet. */
  static async open<F extends GitFs>(fs: F): Promise<Repo<F>> {
    const repo = new Repo(fs);
    if (!(await fs.promises.stat(`${GITDIR}/HEAD`).catch(() => undefined))) {
      await git.init({ fs, gitdir: GITDIR, bare: true, defaultBranch: DEFAULT_BRANCH });
      await fs.flush();
    }
    return repo;
  }

  private get o() {
    return { fs: this.fs, gitdir: GITDIR, cache: this.cache };
  }

  /** Another tab saved this repository: forget parsed packs. */
  reset() {
    this.cache = {};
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

  async log(branch: string, depth = 300): Promise<Commit[]> {
    if (!(await this.head(branch))) return [];
    return git.log({ ...this.o, ref: `refs/heads/${branch}`, depth });
  }

  readCommit(oid: string): Promise<Commit> {
    return git.readCommit({ ...this.o, oid });
  }

  /** A folder of a commit's tree ("" is the root), folders first. */
  async list(commit: string, dir = ""): Promise<Entry[]> {
    try {
      const { tree } = await git.readTree({ ...this.o, oid: commit, ...(dir ? { filepath: dir } : {}) });
      return tree.map((e) => ({ name: e.path, path: dir ? `${dir}/${e.path}` : e.path, type: e.type, oid: e.oid, mode: e.mode })).sort(byKind);
    } catch {
      return [];
    }
  }

  /** A file of a commit; undefined when the commit has none at `path`. */
  async read(commit: string, path: string): Promise<Uint8Array | undefined> {
    try {
      return (await git.readBlob({ ...this.o, oid: commit, filepath: path })).blob;
    } catch {
      return undefined;
    }
  }

  async readBlob(oid: string): Promise<Uint8Array> {
    return (await git.readBlob({ ...this.o, oid })).blob;
  }

  /**
   * Commits `changes` on top of `branch` (its first commit if it has none) and moves the branch there. `expect`: the
   * commit the changes were made on (null: none yet); a branch that moved since throws MovedError.
   */
  async commit({ branch, message, author, changes, now = Date.now(), expect }: { branch: string; message: string; author: Author; changes: Changes; now?: number; expect?: string | null }): Promise<string> {
    const text = message.trim();
    if (!text) throw new Error("Write a commit message.");
    const parent = await this.head(branch);
    if (expect !== undefined && (expect ?? undefined) !== parent) throw new MovedError(branch);
    const base = parent ? (await this.readCommit(parent)).commit.tree : undefined;
    const split: [string[], Uint8Array | BlobRef | null][] = [];
    for (const [path, data] of changes) {
      const clean = cleanPath(path);
      if (!clean) throw new Error(`"${path}" can't be a file name in git.`);
      split.push([clean.split("/"), data]);
    }
    const tree = (await this.writeTree(base, split)) ?? (await git.writeTree({ fs: this.fs, gitdir: GITDIR, tree: [] }));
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
    try {
      // "content": a loose object's type is inside its compressed header.
      return (await git.readObject({ ...this.o, oid, format: "content" })).type as "blob" | "tree" | "commit" | "tag";
    } catch {
      return undefined;
    }
  }

  /** `base` with the changes under it applied; undefined when nothing is left in it. */
  private async writeTree(base: string | undefined, changes: [string[], Uint8Array | BlobRef | null][]): Promise<string | undefined> {
    const entries = new Map<string, TreeEntry>();
    if (base) for (const e of (await git.readTree({ ...this.o, oid: base })).tree) entries.set(e.path, e);
    const deeper = new Map<string, [string[], Uint8Array | BlobRef | null][]>();
    for (const [[name, ...rest], data] of changes) {
      if (rest.length) deeper.set(name, [...(deeper.get(name) ?? []), [rest, data]]);
      else if (data === null) entries.delete(name);
      else {
        const had = entries.get(name);
        let oid: string;
        if (data instanceof Uint8Array) oid = await git.writeBlob({ fs: this.fs, gitdir: GITDIR, blob: data });
        else if ((await this.typeOf(data.oid)) === "blob") oid = data.oid;
        else throw new Error(`No uploaded file ${data.oid} for ${name}.`);
        entries.set(name, { mode: had?.type === "blob" ? had.mode : "100644", path: name, oid, type: "blob" });
      }
    }
    for (const [name, sub] of deeper) {
      const had = entries.get(name);
      const oid = await this.writeTree(had?.type === "tree" ? had.oid : undefined, sub);
      if (oid) entries.set(name, { mode: "040000", path: name, oid, type: "tree" });
      else entries.delete(name);
    }
    if (!entries.size) return undefined;
    return git.writeTree({ fs: this.fs, gitdir: GITDIR, tree: [...entries.values()] });
  }

  /** What a commit changed against its first parent. */
  async changesIn(oid: string): Promise<FileChange[]> {
    const { commit } = await this.readCommit(oid);
    const before = commit.parent[0] ? (await this.readCommit(commit.parent[0])).commit.tree : undefined;
    return this.diffTrees(before, commit.tree, "");
  }

  private async diffTrees(a: string | undefined, b: string | undefined, prefix: string): Promise<FileChange[]> {
    if (a === b) return [];
    const read = async (oid?: string) => new Map(oid ? (await git.readTree({ ...this.o, oid })).tree.map((e) => [e.path, e]) : []);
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
    await git.branch({ fs: this.fs, gitdir: GITDIR, ref: name, object: from });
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

  /** The whole repository as a git bundle (`git clone repo.bundle`); undefined while it has no commits. */
  async exportBundle(): Promise<Uint8Array | undefined> {
    const refs = await this.refs();
    if (!refs.length) return undefined;
    const seen = new Set<string>();
    const walk = async (oid: string): Promise<void> => {
      if (seen.has(oid)) return;
      seen.add(oid);
      const obj = await git.readObject({ ...this.o, oid, format: "parsed" });
      if (obj.type === "commit") {
        const c = obj.object as CommitObject;
        await walk(c.tree);
        for (const p of c.parent) await walk(p);
      } else if (obj.type === "tag") {
        await walk((obj.object as TagObject).object);
      } else if (obj.type === "tree") {
        for (const e of obj.object as TreeObject) {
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
   * What a fetch needs: every object reachable from `wants` that isn't reachable from `haves` (commits the other side
   * has). Annotated tags among the wants come with what they point at.
   */
  async objectsFor(wants: string[], haves: string[]): Promise<string[]> {
    const have = new Set<string>();
    const tree = async (oid: string, into: Set<string>, skip?: Set<string>): Promise<void> => {
      if (into.has(oid) || skip?.has(oid)) return;
      into.add(oid);
      for (const e of (await git.readTree({ ...this.o, oid })).tree) {
        if (e.type === "tree") await tree(e.oid, into, skip);
        else if (e.type === "blob" && !skip?.has(e.oid)) into.add(e.oid);
      }
    };
    const commits = async (starts: string[], into: Set<string>, skip?: Set<string>) => {
      const queue = [...starts];
      while (queue.length) {
        const oid = queue.pop()!;
        if (into.has(oid) || skip?.has(oid)) continue;
        const obj = await git.readObject({ ...this.o, oid, format: "parsed" });
        into.add(oid);
        if (obj.type === "tag") queue.push((obj.object as TagObject).object);
        else if (obj.type === "commit") {
          const c = obj.object as CommitObject;
          await tree(c.tree, into, skip);
          queue.push(...c.parent);
        } else if (obj.type === "tree") await tree(oid, into, skip);
      }
    };
    await commits(haves.filter((h) => OID.test(h)), have);
    const send = new Set<string>();
    await commits(wants, send, have);
    return [...send];
  }

  /**
   * Stores a packfile as it came (with its index), so its objects are the repository's. A thin pack's deltas against
   * objects already here resolve too. Its objects, by id.
   */
  async storePack(pack: Uint8Array): Promise<string[]> {
    const file = `objects/pack/pack-${hex(pack.subarray(pack.length - 20))}.pack`;
    await this.fs.promises.writeFile(`${GITDIR}/${file}`, pack);
    const { oids } = await git.indexPack({ fs: this.fs, dir: GITDIR, gitdir: GITDIR, filepath: file, cache: this.cache });
    await this.fs.flush();
    return oids;
  }

  /** Fills an empty repository from a git bundle (`git bundle create x.bundle --all`): its branches, tags and history. */
  async importBundle(bytes: Uint8Array): Promise<void> {
    if ((await this.branches()).length) throw new Error("Bundles go into a new, empty repository.");
    const { refs, pack } = parseBundle(bytes);
    const branches = refs.filter(([, r]) => r.startsWith("refs/heads/")).map(([oid, r]) => [oid, r.slice(11)] as const);
    if (!branches.length) throw new Error("This bundle has no branches.");
    await this.storePack(pack);
    for (const [oid, ref] of refs) {
      if (ref.startsWith("refs/heads/") || ref.startsWith("refs/tags/")) await git.writeRef({ fs: this.fs, gitdir: GITDIR, ref, value: oid, force: true });
    }
    const head = refs.find(([, r]) => r === "HEAD")?.[0];
    const pick =
      branches.find(([oid, b]) => oid === head && (b === "main" || b === "master")) ??
      branches.find(([oid]) => oid === head) ??
      branches.find(([, b]) => b === "main" || b === "master") ??
      branches[0];
    await git.writeRef({ fs: this.fs, gitdir: GITDIR, ref: "HEAD", value: `refs/heads/${pick[1]}`, symbolic: true, force: true });
    await this.fs.flush();
  }
}
