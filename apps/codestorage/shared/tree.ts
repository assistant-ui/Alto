// A git tree (a folder) as its bytes: each entry's mode, name and id. isomorphic-git reads and writes them too, but refuses a
// whole folder for one name in it that a disk could take for another (`a\b.txt`, one of only spaces). git allows those, and
// Forge writes no files to a disk, so a folder a push brought is read with every name it has, and written back so.
import type { TreeEntry } from "isomorphic-git";
import { bytesOf, hexOf } from "./hex";

// A name may begin with a byte order mark, which a decoder drops unless told: read without it, it would be written back as another.
const text = new TextDecoder("utf-8", { ignoreBOM: true });

/** Its entries, in git's order. A name that isn't UTF-8 has U+FFFD in it. */
export function readTree(bytes: Uint8Array): TreeEntry[] {
  const out: TreeEntry[] = [];
  for (let at = 0; at < bytes.length; ) {
    const space = bytes.indexOf(0x20, at);
    const end = bytes.indexOf(0, space);
    if (space < 0 || end < 0 || end + 21 > bytes.length) throw new Error("A folder of this repository is damaged.");
    const mode = text.decode(bytes.subarray(at, space)).padStart(6, "0");
    const oid = hexOf(bytes, end + 1);
    out.push({ mode, path: text.decode(bytes.subarray(space + 1, end)), oid, type: mode === "040000" ? "tree" : mode === "160000" ? "commit" : "blob" });
    at = end + 21;
  }
  return out;
}

const compare = (a: Uint8Array, b: Uint8Array) => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
};

/** Where the entry that starts at `at` ends: its mode and name have no NUL, and its id has 20 bytes. */
function endOf(bytes: Uint8Array, at: number): number {
  const nul = bytes.indexOf(0, at);
  if (nul < 0 || nul + 21 > bytes.length) throw new Error("A folder of this repository is damaged.");
  return nul + 21;
}
/** Where its mode starts: some tools wrote a folder's as 040000. */
const modeOf = (bytes: Uint8Array, at: number) => {
  while (bytes[at] === 0x30) at++;
  return at;
};
const nameOf = (bytes: Uint8Array, at: number, end: number) => bytes.subarray(bytes.indexOf(0x20, at) + 1, end - 21);
/** Its name as git sorts it: a folder's (the one mode that begins with a 4) as if it ended in a slash. */
const keyOf = (bytes: Uint8Array, at: number, end: number) => {
  const name = nameOf(bytes, at, end);
  return bytes[modeOf(bytes, at)] === 0x34 ? Uint8Array.of(...name, 0x2f) : name;
};

/**
 * The names whose entry in the folder `mine` isn't in `other`, both a tree's bytes. Nothing is made of the entries they share:
 * a walk of the history compares a folder of thousands of files with itself a commit earlier, thousands of times.
 */
export function namesChanged(mine: Uint8Array, other: Uint8Array): string[] {
  const out: string[] = [];
  for (let i = 0, j = 0; i < mine.length; ) {
    const end = endOf(mine, i);
    let [a, b] = [modeOf(mine, i), modeOf(other, j)];
    while (a < end && mine[a] === other[b]) (a++, b++);
    if (a === end) {
      [i, j] = [end, b];
      continue;
    }
    const otherEnd = j < other.length ? endOf(other, j) : undefined;
    const by = otherEnd === undefined ? -1 : compare(keyOf(mine, i, end), keyOf(other, j, otherEnd));
    if (by <= 0) {
      out.push(text.decode(nameOf(mine, i, end)));
      i = end;
    }
    if (by >= 0) j = otherEnd!;
  }
  return out;
}

/** The mode and id of `name` in a tree's bytes, to compare with another's; undefined when it isn't there. */
export function entryIn(bytes: Uint8Array, name: string): string | undefined {
  const want = new TextEncoder().encode(name);
  // One that isn't UTF-8 is known by what it was read as (readTree).
  const lossy = name.includes("\uFFFD");
  for (let at = 0; at < bytes.length; ) {
    const end = endOf(bytes, at);
    const its = nameOf(bytes, at, end);
    if (lossy ? text.decode(its) === name : its.length === want.length && !compare(its, want)) return `${text.decode(bytes.subarray(modeOf(bytes, at), its.byteOffset - bytes.byteOffset))}${hexOf(bytes, end - 20)}`;
    at = end;
  }
  return undefined;
}

/** The entries as a tree's bytes, in git's order: by their names' bytes, a folder's as if it ended in a slash. */
export function treeBytes(entries: readonly TreeEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const rows = entries.map((e) => ({ e, key: enc.encode(e.type === "tree" ? `${e.path}/` : e.path) })).sort((a, b) => compare(a.key, b.key));
  const parts = rows.map(({ e }) => {
    const head = enc.encode(`${e.mode.replace(/^0+/, "")} ${e.path}\0`);
    const row = new Uint8Array(head.length + 20);
    row.set(head);
    bytesOf(e.oid, row, head.length);
    return row;
  });
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Whether a new name could be .git or the folder above to Windows or a Mac (git's verify_path): Forge makes none. */
export function unsafeName(name: string): boolean {
  const seen = name.replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, "").split(":")[0]!.toLowerCase();
  let end = seen.length;
  while (end && (seen[end - 1] === "." || seen[end - 1] === " ")) end--;
  const bare = seen.slice(0, end);
  return /[\\/]/.test(name) || (!bare && !!seen) || bare === ".git" || /^\.?git~[1-9]$/.test(bare);
}
