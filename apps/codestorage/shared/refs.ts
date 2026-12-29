// A ref can't sit above or below another (refs/heads/a beside refs/heads/a/b), as git refuses: the store would keep
// both, but a ref under a file is never listed, and every later push to it fails. Both stores (fs.ts, the page's;
// backend/sqlfs.ts, the server's) check each ref file they create here, as it's written, so every write path is
// covered: a push, a commit to a new branch, New branch, a bundle.

/** The repository's git folder in both stores. */
export const GITDIR = "/git";

/** Where packfiles and their indexes live inside the repository. */
export const PACKS = `${GITDIR}/objects/pack`;

/** git check-ref-format, for the refs a push or a bundle may write: refs/heads/* and refs/tags/*. */
export function validRef(ref: string): boolean {
  if (!/^refs\/(heads|tags)\/./.test(ref) || ref.length > 255) return false;
  if (/[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|\/\.|\.lock(\/|$)|^\/|\/$|\.$/.test(ref)) return false;
  return ref !== "@";
}

/** A new file past what a repository may hold (backend/sqlfs.ts FILES_MAX): loose objects and refs are files. */
export class StoreFull extends Error {
  constructor(max: number) {
    super(
      `This repository holds ${max.toLocaleString("en-US")} files at most (loose objects and refs), and its loose objects are packed as it nears that. ` +
        "To make room, delete branches or tags you don't need, or push your changes with git: a push, a new branch's included, still goes.",
    );
    this.name = "StoreFull";
  }
}

/** A new branch or tag past what a repository may hold (backend/sqlfs.ts REFS_MAX). */
export class TooManyRefs extends StoreFull {
  constructor(max: number) {
    super(0);
    this.message = `This repository holds ${max.toLocaleString("en-US")} branches and tags at most. Delete ones you don't need first.`;
    this.name = "TooManyRefs";
  }
}

export class RefClash extends Error {
  constructor(readonly ref: string) {
    super(`${ref.replace(/^refs\/(heads|tags)\//, "")} can't be made: a branch or tag sits above or below it (as a/b beside a).`);
  }
}

/**
 * Throws RefClash when a new ref file at `path` would sit above or below another ref. `isFile` says whether a file is
 * at a path; `hasFilesUnder` whether any file is below one (a folder with nothing in it is no ref). Neither store
 * writes packed-refs, so loose files are every ref.
 */
export function checkNewRef(path: string, store: { isFile(path: string): boolean; hasFilesUnder(path: string): boolean }): void {
  if (!path.startsWith(`${GITDIR}/refs/`)) return;
  const ref = path.slice(GITDIR.length + 1);
  const parts = path.split("/");
  // "", "git", "refs", "heads", ...: a folder from refs/heads/<first> down.
  for (let i = 5; i < parts.length; i++) if (store.isFile(parts.slice(0, i).join("/"))) throw new RefClash(ref);
  if (store.hasFilesUnder(path)) throw new RefClash(ref);
}
