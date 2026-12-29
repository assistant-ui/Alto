// A transparency log's arithmetic, for the Alto Recovery Log (recovery-log.ts): the Merkle tree of RFC 9162 section 2.1
// (SHA-256, the same tree as RFC 6962's), its inclusion and consistency proofs, and signed tree heads as C2SP
// tlog-checkpoint notes with an Ed25519 log signature (c2sp.org/tlog-checkpoint, c2sp.org/signed-note, type 0x01).
// Nothing here is Alto's own: any CT or C2SP client checks what it makes. The log makes with it, a host checks with it.
import { b64 } from "../../b64";

export type Hash = Uint8Array;

const utf8 = (s: string) => new TextEncoder().encode(s);
const sha256 = async (...parts: Uint8Array[]): Promise<Hash> => new Uint8Array(await crypto.subtle.digest("SHA-256", concat(...parts)));

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
}

const same = (a: Hash, b: Hash) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Standard base64 in its one canonical spelling, or undefined. */
export function unb64(text: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return b64(bytes) === text ? bytes : undefined;
  } catch {
    return undefined;
  }
}

// --- The tree

export const leafHash = (leaf: string): Promise<Hash> => sha256(new Uint8Array([0]), utf8(leaf));
const nodeHash = (left: Hash, right: Hash): Promise<Hash> => sha256(new Uint8Array([1]), left, right);

/** The largest power of two below n (n > 1). */
function split(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

/** MTH: the root over `leaves` (their hashes). */
export async function rootOf(leaves: Hash[]): Promise<Hash> {
  if (!leaves.length) return sha256();
  if (leaves.length === 1) return leaves[0]!;
  const k = split(leaves.length);
  return nodeHash(await rootOf(leaves.slice(0, k)), await rootOf(leaves.slice(k)));
}

/** PATH(index, leaves): that the leaf at `index` is in the tree over `leaves`. */
export async function inclusionProof(index: number, leaves: Hash[]): Promise<Hash[]> {
  if (leaves.length <= 1) return [];
  const k = split(leaves.length);
  return index < k
    ? [...(await inclusionProof(index, leaves.slice(0, k))), await rootOf(leaves.slice(k))]
    : [...(await inclusionProof(index - k, leaves.slice(k))), await rootOf(leaves.slice(0, k))];
}

/** PROOF(first, leaves): that the tree over the first `first` leaves is a prefix of the one over them all. */
export async function consistencyProof(first: number, leaves: Hash[]): Promise<Hash[]> {
  if (first <= 0 || first >= leaves.length) return [];
  const sub = async (m: number, d: Hash[], whole: boolean): Promise<Hash[]> => {
    if (m === d.length) return whole ? [] : [await rootOf(d)];
    const k = split(d.length);
    return m <= k
      ? [...(await sub(m, d.slice(0, k), whole)), await rootOf(d.slice(k))]
      : [...(await sub(m - k, d.slice(k), false)), await rootOf(d.slice(0, k))];
  };
  return sub(first, leaves, true);
}

/** RFC 9162 section 2.1.3.2. */
export async function verifyInclusion(leaf: Hash, index: number, size: number, proof: Hash[], root: Hash): Promise<boolean> {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size) return false;
  let fn = index;
  let sn = size - 1;
  let r = leaf;
  for (const p of proof) {
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) {
      r = await nodeHash(p, r);
      while (fn % 2 === 0 && fn !== 0) ((fn = fn / 2), (sn = Math.floor(sn / 2)));
    } else {
      r = await nodeHash(r, p);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }
  return sn === 0 && same(r, root);
}

/** RFC 9162 section 2.1.4.2; every tree extends the empty one. */
export async function verifyConsistency(first: number, firstRoot: Hash, second: number, secondRoot: Hash, proof: Hash[]): Promise<boolean> {
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(second) || first < 0 || first > second) return false;
  if (first === second) return !proof.length && same(firstRoot, secondRoot);
  if (first === 0) return !proof.length;
  const path = Number.isInteger(Math.log2(first)) ? [firstRoot, ...proof] : proof;
  if (!path.length) return false;
  let fn = first - 1;
  let sn = second - 1;
  while (fn % 2 === 1) ((fn = Math.floor(fn / 2)), (sn = Math.floor(sn / 2)));
  let fr = path[0]!;
  let sr = path[0]!;
  for (const c of path.slice(1)) {
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) {
      fr = await nodeHash(c, fr);
      sr = await nodeHash(c, sr);
      while (fn % 2 === 0 && fn !== 0) ((fn = fn / 2), (sn = Math.floor(sn / 2)));
    } else {
      sr = await nodeHash(sr, c);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }
  return sn === 0 && same(fr, firstRoot) && same(sr, secondRoot);
}

// --- Signed tree heads

/** A signed note's Ed25519 signature type. */
const ED25519 = 1;

const keyId = async (name: string, publicKey: Uint8Array) => (await sha256(utf8(`${name}\n`), new Uint8Array([ED25519]), publicKey)).slice(0, 4);

/** The verifier key hosts pin: `<name>+<key id>+<base64 of type and key>`. */
export async function vkeyOf(name: string, publicKey: Uint8Array): Promise<string> {
  const id = [...(await keyId(name, publicKey))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${name}+${id}+${b64(concat(new Uint8Array([ED25519]), publicKey))}`;
}

/** The checkpoint of the log `origin` at `size`, signed by its Ed25519 key. */
export async function signCheckpoint(origin: string, size: number, root: Hash, privateKey: CryptoKey, publicKey: Uint8Array): Promise<string> {
  const text = `${origin}\n${size}\n${b64(root)}\n`;
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", privateKey, utf8(text)));
  return `${text}\n— ${origin} ${b64(concat(await keyId(origin, publicKey), sig))}\n`;
}

/** The text of a signed note that `vkey` signed; undefined for anything else. */
export async function openNote(note: string, vkey: string): Promise<string | undefined> {
  // The key's own base64 may hold a "+": only the first two part it.
  const [, name, id, encoded] = /^([^+\s]+)\+([0-9a-f]{8})\+(\S+)$/.exec(vkey) ?? [];
  const key = encoded && unb64(encoded);
  if (!name || !key || key.length !== 33 || key[0] !== ED25519 || (await vkeyOf(name, key.slice(1))) !== vkey) return undefined;
  const cut = note.lastIndexOf("\n\n");
  if (cut < 0 || !note.endsWith("\n")) return undefined;
  const text = note.slice(0, cut + 1);
  const pub = await crypto.subtle.importKey("raw", key.slice(1), "Ed25519", false, ["verify"]);
  let signed = false;
  for (const line of note.slice(cut + 2, -1).split("\n")) {
    const m = /^— (\S+) (\S+)$/.exec(line);
    const sig = m && unb64(m[2]!);
    if (!m || !sig || sig.length < 5) return undefined;
    const sigId = [...sig.slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (m[1] !== name || sigId !== id) continue;
    if (!(await crypto.subtle.verify("Ed25519", pub, sig.slice(4), utf8(text)))) return undefined;
    signed = true;
  }
  return signed ? text : undefined;
}

export interface TreeHead {
  size: number;
  root: Hash;
}

/** The tree head of a checkpoint `vkey` signed for the log of its name; undefined for anything else. */
export async function openCheckpoint(note: string, vkey: string): Promise<TreeHead | undefined> {
  const text = await openNote(note, vkey);
  const m = text && /^([^\n]+)\n(0|[1-9]\d*)\n([^\n]+)\n$/.exec(text);
  if (!m || m[1] !== vkey.split("+")[0]) return undefined;
  const root = unb64(m[3]!);
  const size = Number(m[2]);
  return root?.length === 32 && Number.isSafeInteger(size) ? { size, root } : undefined;
}
