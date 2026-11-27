// What a fetch or a clone gets, worked out and sent the way git's upload-pack does it, from the object store
// (objects.ts) rather than through isomorphic-git (which made every object whole and deflated it again, holding the
// whole pack, and every object it made, until it was sent).
//
// Which objects: the commits from the wants back to those the client has (walked newest first, so the walk stops
// where the client's history starts), then every tree and blob of those commits but the ones in the trees of the
// commits at that edge, which the client has whole. An object the client has besides those may be sent again; one it
// lacks is never left out, and none that the wants don't reach is sent.
//
// How: each object's entry as its pack stored it, its bytes copied: a whole object as it is, a delta as a ref-delta on
// its base if its base is sent too (or, for a client that takes a thin pack, is at that edge). Any other object is
// made whole and deflated. The pack is made as it's sent, a part at a time, its checksum as it goes (sha1.ts); what's
// held at once is the list of objects and a few parts of packs.
import { zlibSync } from "fflate";
import type { Repo } from "../src/git";
import { DEFLATE_COST, entryAt, entryHeader, OFS_DELTA, REF_DELTA } from "../src/pack";
import { bytesOf, hexOf, type Made, type PackObjects } from "./objects";
import { Sha1 } from "./sha1";
import type { SqlFs } from "./sqlfs";

const dec = new TextDecoder();

/** How much of the pack is made at a time. */
const STEP = 256 * 1024;

/** What a byte of a stored entry costs to send, in bytes a delta copies (READ.budget's unit): the copy, and the pack's SHA-1 over it, which runs at about 430 MB/s here. */
export const SEND_COST = 8;

/** An object of the repository: from its pack (objects.ts), or a loose one isomorphic-git wrote. */
async function objectOf(repo: Repo<SqlFs>, store: PackObjects, oid: string): Promise<Made> {
  if (store.has(oid)) return store.object(oid);
  const o = await repo.readObject(oid);
  return { type: o.type as Made["type"], bytes: o.bytes };
}

/** A commit's tree, parents and time (its committer's), read from its text. */
function commitOf(bytes: Uint8Array): { tree: string; parents: string[]; time: number } {
  const text = dec.decode(bytes.subarray(0, Math.min(bytes.byteLength, 64 * 1024)));
  const head = text.slice(0, text.indexOf("\n\n") < 0 ? undefined : text.indexOf("\n\n"));
  const tree = /^tree ([0-9a-f]{40})$/m.exec(head)?.[1] ?? "";
  const parents = [...head.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((m) => m[1]);
  const time = Number(/^committer .* (\d+) [+-]\d{4}$/m.exec(head)?.[1] ?? 0);
  return { tree, parents, time };
}

/** A tree's entries: each one's id, and whether it's a tree (submodules, commits in other repositories, are left out). */
function* entriesOf(tree: Uint8Array): Generator<[string, boolean]> {
  for (let at = 0; at < tree.byteLength; ) {
    const space = tree.indexOf(0x20, at);
    const nul = tree.indexOf(0, space);
    if (space < 0 || nul < 0 || nul + 21 > tree.byteLength) return;
    // "40000" a tree, "160000" a submodule, the rest (100644, 100755, 120000) blobs.
    const len = space - at;
    const isTree = (len === 5 && tree[at] === 0x34) || (len === 6 && tree[at] === 0x30 && tree[at + 1] === 0x34);
    const submodule = len === 6 && tree[at] === 0x31 && tree[at + 1] === 0x36;
    const oid = hexOf(tree, nul + 1);
    at = nul + 21;
    if (!submodule) yield [oid, isTree];
  }
}

/**
 * The objects to send for `wants` to a client that has `haves` (commits), and the objects at the edge of its history
 * (in the trees of its commits next to the ones sent), which it has.
 */
export async function objectsToSend(repo: Repo<SqlFs>, store: PackObjects, wants: string[], haves: string[]): Promise<{ send: Set<string>; edge: Set<string> }> {
  const send = new Set<string>();
  /** Commits the client has (marked as they're found), and those queued to be sent. */
  const have = new Set<string>();
  const queued = new Set<string>();
  const seen = new Map<string, { parents: string[]; tree: string; time: number }>();
  /** Commits to walk, newest first (a heap); each with whether the client has it, and how many it doesn't. */
  const queue: { oid: string; time: number; has: boolean }[] = [];
  let lacking = 0;
  const push = async (oid: string, has: boolean) => {
    if (have.has(oid) || (!has && queued.has(oid))) return;
    (has ? have : queued).add(oid);
    let c = seen.get(oid);
    if (!c) {
      const o = await objectOf(repo, store, oid).catch(() => undefined);
      // A parent the repository lacks (a shallow clone's edge) ends that line.
      if (!o || o.type !== "commit") return;
      seen.set(oid, (c = commitOf(o.bytes)));
    }
    queue.push({ oid, time: c.time, has });
    if (!has) lacking++;
    for (let i = queue.length - 1; i > 0; ) {
      const up = (i - 1) >> 1;
      if (queue[up].time >= queue[i].time) break;
      [queue[up], queue[i]] = [queue[i], queue[up]];
      i = up;
    }
  };
  const pop = () => {
    const top = queue[0];
    const last = queue.pop()!;
    if (queue.length) {
      queue[0] = last;
      for (let i = 0; ; ) {
        const [l, r] = [2 * i + 1, 2 * i + 2];
        let m = i;
        if (l < queue.length && queue[l].time > queue[m].time) m = l;
        if (r < queue.length && queue[r].time > queue[m].time) m = r;
        if (m === i) break;
        [queue[m], queue[i]] = [queue[i], queue[m]];
        i = m;
      }
    }
    if (!top.has) lacking--;
    return top;
  };
  const edges = new Set<string>();
  // Tags among the wants are sent, and what they point at wanted in turn.
  const wanted: string[] = [];
  for (let oid of wants) {
    for (let i = 0; i < 16; i++) {
      const o = await objectOf(repo, store, oid);
      if (o.type !== "tag") break;
      send.add(oid);
      oid = /^object ([0-9a-f]{40})$/m.exec(dec.decode(o.bytes))?.[1] ?? oid;
    }
    wanted.push(oid);
  }
  for (const h of haves) await push(h, true);
  const trees: string[] = [];
  for (const w of wanted) {
    const o = await objectOf(repo, store, w);
    if (o.type === "commit") await push(w, false);
    else if (o.type === "tree") trees.push(w);
    else send.add(w);
  }
  // Newest first, until every commit left is one the client has: what it has marks its parents had too, before a
  // commit sent reaches them.
  while (lacking) {
    const { oid, has } = pop();
    const c = seen.get(oid)!;
    if (has) for (const p of c.parents) await push(p, true);
    else if (!have.has(oid)) {
      send.add(oid);
      trees.push(c.tree);
      for (const p of c.parents) await push(p, false);
    }
  }
  // The commits the client has next to the ones sent: their trees it has whole.
  for (const oid of send) for (const p of seen.get(oid)?.parents ?? []) if (have.has(p)) edges.add(seen.get(p)!.tree);
  const edge = new Set<string>();
  const walk = async (tree: string, into: Set<string>, skip?: Set<string>) => {
    if (into.has(tree) || skip?.has(tree)) return;
    into.add(tree);
    const o = await objectOf(repo, store, tree);
    for (const [oid, isTree] of entriesOf(o.bytes)) {
      if (isTree) await walk(oid, into, skip);
      else if (!skip?.has(oid)) into.add(oid);
    }
  };
  for (const t of edges) await walk(t, edge);
  for (const t of trees) await walk(t, send, edge);
  return { send, edge };
}

/**
 * The pack of `send`, made as it's read: each object's stored entry copied where it can be (see the top), the rest
 * made whole. `thin`: the client takes deltas on objects at `edge`, which it has. `count` is how many objects it holds.
 */
export function packOf(repo: Repo<SqlFs>, store: PackObjects, send: Set<string>, edge: Set<string>, thin: boolean): { count: number; stream: ReadableStream<Uint8Array> } {
  // What's sent, worked out before a byte is, and kept in typed arrays (some 30 bytes an object), so the sets and rows
  // go: each stored entry by pack and place (each pack's parts read once, in order), how it's sent, and a delta's base
  // id; then the loose objects.
  const count = send.size;
  const rows = [...store.rows([...send]).values()].sort((a, b) => a.pack - b.pack || a.at - b.at);
  const n = rows.length;
  const packs = new Uint32Array(n);
  const ats = new Uint32Array(n);
  const lens = new Uint32Array(n);
  /** COPY as stored, AS_REF a delta on its base by id, WHOLE made whole (its base isn't sent, nor had). */
  const forms = new Uint8Array(n);
  const baseIds = new Uint8Array(n * 20);
  const oids: string[] = [];
  const inRows = new Set<string>();
  rows.forEach((row, i) => {
    [packs[i], ats[i], lens[i]] = [row.pack, row.at, row.len];
    inRows.add(row.oid);
    if (!row.base) forms[i] = COPY;
    else if (send.has(row.base) || (thin && edge.has(row.base))) {
      forms[i] = AS_REF;
      bytesOf(row.base, baseIds, i * 20);
    } else {
      forms[i] = WHOLE;
      oids[i] = row.oid;
    }
  });
  const loose = [...send].filter((oid) => !inRows.has(oid));
  const sha = new Sha1();
  let out = new Uint8Array(STEP + 1024);
  let held = 0;
  const put = (bytes: Uint8Array) => {
    store.spend(SEND_COST * bytes.byteLength);
    if (held + bytes.byteLength > out.byteLength) {
      const more = new Uint8Array(Math.max(out.byteLength * 2, held + bytes.byteLength));
      more.set(out.subarray(0, held));
      out = more;
    }
    out.set(bytes, held);
    held += bytes.byteLength;
  };
  /** An object whole: its header, and its bytes deflated, counted as deflating is. */
  const whole = (o: Made) => {
    store.spend(DEFLATE_COST * o.bytes.byteLength);
    put(entryHeader(o.type, o.bytes.byteLength));
    put(zlibSync(o.bytes));
  };
  const copy = async (i: number) => {
    if (forms[i] === WHOLE) return whole(await objectOf(repo, store, oids[i]));
    const entry = store.entry({ pack: packs[i], at: ats[i], len: lens[i] });
    if (forms[i] === COPY) return put(entry);
    const head = entryAt(entry, 0);
    if (head.kind !== OFS_DELTA) return put(entry);
    // As a ref-delta: its base by id, the delta's data as stored.
    const h = entryHeader("blob", head.size);
    h[0] = (h[0] & 0x8f) | (REF_DELTA << 4);
    put(h);
    put(baseIds.subarray(i * 20, i * 20 + 20));
    put(entry.subarray(head.data));
  };
  let next = 0;
  let ended = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      start() {
        const head = new Uint8Array(12);
        head.set([0x50, 0x41, 0x43, 0x4b, 0, 0, 0, 2]);
        new DataView(head.buffer).setUint32(8, count);
        put(head);
      },
      async pull(controller) {
        while (held < STEP && !ended) {
          if (next < n) await copy(next++);
          else if (next < n + loose.length) whole(await objectOf(repo, store, loose[next++ - n]));
          else ended = true;
        }
        const chunk = out.slice(0, held);
        sha.update(chunk);
        held = 0;
        // Grown for a large object: back to its size.
        if (out.byteLength > 4 * STEP) out = new Uint8Array(STEP + 1024);
        if (chunk.byteLength) controller.enqueue(chunk);
        if (ended) {
          controller.enqueue(sha.digest());
          controller.close();
        }
      },
    },
    { highWaterMark: 0 },
  );
  return { count, stream };
}

const COPY = 0;
const AS_REF = 1;
const WHOLE = 2;
