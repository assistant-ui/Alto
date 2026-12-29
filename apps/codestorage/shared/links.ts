// What git's raw objects name: a commit its tree and parents, a tag what it is of (a folder's entries: tree.ts). git reads
// them by place, not by word: a line further down that says "tree" or "parent" is kept and means nothing. The page and the
// server read them here, so that neither counts a commit the other doesn't. Only Repo.readCommit (git.ts) has a commit's
// from isomorphic-git, which reads by place too, with all else the commit says: a second read of each would count twice
// towards what one request may read (backend/objects.ts).

const ascii = new TextDecoder("ascii");
const ID = /^[0-9a-f]{40}$/;

/** Whether `line` begins at `at`, with an id and a line's end after it. */
function names(bytes: Uint8Array, at: number, line: string): boolean {
  if (bytes[at + line.length + 40] !== 0x0a) return false;
  for (let i = 0; i < line.length; i++) if (bytes[at + i] !== line.charCodeAt(i)) return false;
  return true;
}
const idAt = (bytes: Uint8Array, at: number): string | undefined => {
  // git reads one in capitals, too.
  const id = ascii.decode(bytes.subarray(at, at + 40)).toLowerCase();
  return ID.test(id) ? id : undefined;
};

const TREE = "tree ";
const PARENT = "parent ";
const OBJECT = "object ";

/** Where in a commit its tree's id begins; undefined for one with none, which git doesn't read. */
export const treeAt = (commit: Uint8Array): number | undefined => (names(commit, 0, TREE) ? TREE.length : undefined);

/** A commit's tree. */
export const treeOf = (commit: Uint8Array): string | undefined => {
  const at = treeAt(commit);
  return at === undefined ? undefined : idAt(commit, at);
};

/** Where in a commit its parents' ids begin: those of the lines right after the tree's. */
export function parentsAt(commit: Uint8Array): number[] {
  const out: number[] = [];
  if (treeAt(commit) === undefined) return out;
  for (let at = TREE.length + 41; names(commit, at, PARENT); at += PARENT.length + 41) out.push(at + PARENT.length);
  return out;
}

/** A commit's parents, each once. */
export const parentsOf = (commit: Uint8Array): string[] => [...new Set(parentsAt(commit).flatMap((at) => idAt(commit, at) ?? []))];

/** What an annotated tag points at. */
export const targetOf = (tag: Uint8Array): string | undefined => (names(tag, 0, OBJECT) ? idAt(tag, OBJECT.length) : undefined);
