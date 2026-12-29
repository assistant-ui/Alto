// A git tree (a folder) as its bytes: each entry's mode, name and id. isomorphic-git reads and writes them too, but refuses a
// whole folder for one name in it that a disk could take for another (`a\b.txt`, one of only spaces). git allows those, and
// Forge writes no files to a disk, so a folder a push brought is read with every name it has, and written back so.
import type { TreeEntry } from "isomorphic-git";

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
    const oid = Array.from(bytes.subarray(end + 1, end + 21), (b) => b.toString(16).padStart(2, "0")).join("");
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

/** The entries as a tree's bytes, in git's order: by their names' bytes, a folder's as if it ended in a slash. */
export function treeBytes(entries: readonly TreeEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const rows = entries.map((e) => ({ e, key: enc.encode(e.type === "tree" ? `${e.path}/` : e.path) })).sort((a, b) => compare(a.key, b.key));
  const parts = rows.map(({ e }) => {
    const head = enc.encode(`${e.mode.replace(/^0+/, "")} ${e.path}\0`);
    const row = new Uint8Array(head.length + 20);
    row.set(head);
    for (let i = 0; i < 20; i++) row[head.length + i] = parseInt(e.oid.slice(i * 2, i * 2 + 2), 16);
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
