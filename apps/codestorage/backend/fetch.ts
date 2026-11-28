// What a fetch or a clone gets, worked out and sent the way git's upload-pack does it, from the object store
// (objects.ts) rather than through isomorphic-git (which made every object whole and deflated it again, holding the
// whole pack, and every object it made, until it was sent).
//
// Which objects: the commits from the wants back to those the client has (walked newest first, so the walk stops
// where the client's history starts), then every tree and blob of those commits but the ones in the trees of the
// commits at that edge, which the client has whole. An object the client has besides those may be sent again; one it
// lacks is never left out, and none that the wants don't reach is sent. Only what the repository's refs reach may be
// wanted (Reach): a branch deleted takes its objects out of what anyone can fetch.
//
// How: each object's entry as its pack stored it, its bytes copied: a whole object as it is, a delta as a ref-delta on
// its base if its base is sent too (or, for a client that takes a thin pack, is at that edge). Any other object is
// made whole and deflated. The pack is made as it's sent, a part at a time, its checksum as it goes (sha1.ts).
//
// What's held for it is a table of ids (Oids: 20 bytes and a few flags an object, numbered, never a string each) and
// a few typed arrays a commit, some 50 bytes an object in all, at most FETCH.objects of them; every object the walk
// reads or meets is counted against the request's budget (objects.ts) at what it costs.
import { zlibSync } from "fflate";
import type { Repo } from "../src/git";
import { DEFLATE_COST, entryAt, entryHeader, OFS_DELTA, REF_DELTA } from "../src/pack";
import { bytesOf, hexOf, Kept, ReadTooMuch, withBudget, budgetNow, type Made, type PackObjects } from "./objects";
import { Sha1 } from "./sha1";
import type { SqlFs } from "./sqlfs";

/** How much of the pack is made at a time. */
const STEP = 256 * 1024;

/** What a byte of a stored entry costs to send, in bytes a delta copies (READ.budget's unit): the copy, and the pack's SHA-1 over it, which runs at about 430 MB/s here. */
export const SEND_COST = 8;
/**
 * What reading a commit or a tree in the walk costs besides its bytes and OBJECT_COST (its row, its inflate, its
 * parse, its place in the walk): with them, about 8 µs in node, as READ.budget's unit runs (2.9 GB/s).
 */
export const WALK_COST = 16 * 1024;
/** What an entry of a tree the walk meets costs (its id looked up, or added), and what an object costs to copy into the pack besides its bytes: about 0.3 µs. */
export const MEET_COST = 1024;
/** What planning an object's place in the pack costs (its row found, put in order): about 2 µs. */
export const PLAN_COST = 6 * 1024;

/** The most objects one fetch may send, or its walk meet: some 50 bytes each held while it's worked out and sent. */
export const FETCH = { objects: 400_000 };

/** Too many objects for one fetch. */
export class TooManyObjects extends ReadTooMuch {
  constructor() {
    super(`this fetch would send more than ${FETCH.objects} objects: fetch a branch at a time`);
  }
}

const SEND = 1;
const HAVE = 2;
const QUEUED = 4;
const EDGE = 8;
const COMMIT = 16;

/** Object ids, each numbered by its place: 20 bytes, its flags, and (a commit's) its time, tree and parents. */
export class Oids {
  ids = new Uint8Array(1024 * 20);
  flags = new Uint8Array(1024);
  times = new Float64Array(1024);
  trees = new Int32Array(1024);
  parentsAt = new Int32Array(1024);
  parentsN = new Uint16Array(1024);
  parents = new Int32Array(1024);
  #parentsUsed = 0;
  count = 0;
  #slots = new Int32Array(2048);

  constructor(
    /** Ids and flags only, no commit's time, tree or parents (Reach): some 30 bytes an id. */
    readonly lean = false,
    /** The most ids it may hold, and what's thrown past that. */
    private max: () => number = () => FETCH.objects,
    private tooMany: () => Error = () => new TooManyObjects(),
  ) {}

  /** What it holds, in bytes. */
  get bytes(): number {
    const ids = this.ids.byteLength + this.flags.byteLength + this.#slots.byteLength;
    return this.lean ? ids : ids + this.times.byteLength + this.trees.byteLength + this.parentsAt.byteLength + this.parentsN.byteLength + this.parents.byteLength;
  }

  #hash(b: Uint8Array, at: number) {
    return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
  }

  #same(i: number, b: Uint8Array, at: number) {
    const ids = this.ids;
    const o = i * 20;
    for (let k = 0; k < 20; k++) if (ids[o + k] !== b[at + k]) return false;
    return true;
  }

  /** The number of the id at `at` of `b`, or -1. */
  find(b: Uint8Array, at = 0): number {
    const mask = this.#slots.length - 1;
    for (let s = this.#hash(b, at) & mask; ; s = (s + 1) & mask) {
      const v = this.#slots[s];
      if (!v) return -1;
      if (this.#same(v - 1, b, at)) return v - 1;
    }
  }

  /** The number of the id at `at` of `b`, added if it's new (`max` at most). */
  add(b: Uint8Array, at = 0): number {
    const mask = this.#slots.length - 1;
    let s = this.#hash(b, at) & mask;
    for (; ; s = (s + 1) & mask) {
      const v = this.#slots[s];
      if (!v) break;
      if (this.#same(v - 1, b, at)) return v - 1;
    }
    if (this.count >= this.max()) throw this.tooMany();
    const i = this.count++;
    if (i === this.flags.length) this.#grow();
    this.ids.set(b.subarray(at, at + 20), i * 20);
    if (this.count * 2 > this.#slots.length) this.#rehash();
    else this.#slots[s] = i + 1;
    return i;
  }

  addHex(hex: string): number {
    return this.add(bytesOf(hex));
  }

  findHex(hex: string): number {
    return this.find(bytesOf(hex));
  }

  hex(i: number): string {
    return hexOf(this.ids, i * 20);
  }

  /** Commit `i`'s time, tree and parents. */
  setCommit(i: number, time: number, tree: number, parents: number[]) {
    this.flags[i] |= COMMIT;
    this.times[i] = time;
    this.trees[i] = tree;
    if (this.#parentsUsed + parents.length > this.parents.length) {
      const more = new Int32Array(Math.max(this.parents.length * 2, this.#parentsUsed + parents.length));
      more.set(this.parents);
      this.parents = more;
    }
    this.parentsAt[i] = this.#parentsUsed;
    this.parentsN[i] = parents.length;
    this.parents.set(parents, this.#parentsUsed);
    this.#parentsUsed += parents.length;
  }

  parentsOf(i: number): Int32Array {
    return this.parents.subarray(this.parentsAt[i], this.parentsAt[i] + this.parentsN[i]);
  }

  #grow() {
    const n = this.flags.length * 2;
    const more = <T extends Uint8Array | Float64Array | Int32Array | Uint16Array>(a: T, size: number): T => {
      const b = new (a.constructor as new (n: number) => T)(size);
      b.set(a);
      return b;
    };
    if (this.lean) {
      [this.ids, this.flags] = [more(this.ids, n * 20), more(this.flags, n)];
      return;
    }
    [this.ids, this.flags, this.times, this.trees, this.parentsAt, this.parentsN] = [
      more(this.ids, n * 20),
      more(this.flags, n),
      more(this.times, n),
      more(this.trees, n),
      more(this.parentsAt, n),
      more(this.parentsN, n),
    ];
  }

  #rehash() {
    const slots = new Int32Array(this.#slots.length * 2);
    const mask = slots.length - 1;
    for (let i = 0; i < this.count; i++) {
      let s = this.#hash(this.ids, i * 20) & mask;
      while (slots[s]) s = (s + 1) & mask;
      slots[s] = i + 1;
    }
    this.#slots = slots;
  }
}

/** An object of the repository: from its pack (objects.ts; not kept, if `once`), or a loose one isomorphic-git wrote. */
async function objectOf(repo: Repo<SqlFs>, store: PackObjects, oid: string, once = false): Promise<Made> {
  if (store.has(oid)) return store.object(oid, once);
  const o = await repo.readObject(oid);
  return { type: o.type as Made["type"], bytes: o.bytes };
}

/** An object read once, or undefined if the repository lacks it (a budget spent still throws). */
const ifThere = (repo: Repo<SqlFs>, store: PackObjects, oid: string) =>
  objectOf(repo, store, oid, true).catch((e: unknown) => {
    if (e instanceof ReadTooMuch) throw e;
    return undefined;
  });

const NL = 0x0a;
/** Each byte's value as a hex digit (lower case, as git writes them), 255 for one that isn't. */
const DIGIT = new Uint8Array(256).fill(255);
for (let i = 0; i < 16; i++) DIGIT["0123456789abcdef".charCodeAt(i)] = i;
/** The 40 hex digits at `at` of `b` as their 20 bytes, into `out`; false if they aren't hex. */
function hexBytes(b: Uint8Array, at: number, out: Uint8Array): boolean {
  for (let i = 0; i < 20; i++) {
    const hi = DIGIT[b[at + 2 * i]];
    const lo = DIGIT[b[at + 2 * i + 1]];
    if (hi === 255 || lo === 255) return false;
    out[i] = (hi << 4) | lo;
  }
  return true;
}

/** A commit's tree, parents (each added to `oids`) and time (its committer's), read from its header's lines. */
function commitOf(bytes: Uint8Array, oids: Oids): { tree: number; parents: number[]; time: number } {
  const id = new Uint8Array(20);
  let tree = -1;
  let time = 0;
  const parents: number[] = [];
  for (let at = 0; at < bytes.byteLength; ) {
    let end = bytes.indexOf(NL, at);
    if (end < 0) end = bytes.byteLength;
    if (end === at) break;
    const word = bytes[at];
    if (word === 0x74 /* tree */ && end - at === 45 && hexBytes(bytes, at + 5, id)) tree = oids.add(id);
    else if (word === 0x70 /* parent */ && end - at === 47 && hexBytes(bytes, at + 7, id)) parents.push(oids.add(id));
    else if (word === 0x63 /* committer */ && bytes[at + 1] === 0x6f && bytes[at + 2] === 0x6d && bytes[at + 3] === 0x6d && bytes[at + 4] === 0x69) {
      // "committer Name <email> <time> <zone>": the time is the second word from the end.
      let zone = end - 1;
      while (zone > at && bytes[zone] !== 0x20) zone--;
      let from = zone - 1;
      while (from > at && bytes[from] !== 0x20) from--;
      time = 0;
      for (let k = from + 1; k < zone; k++) time = time * 10 + (bytes[k] - 0x30);
      if (!Number.isFinite(time) || time < 0) time = 0;
    }
    at = end + 1;
  }
  return { tree, parents, time };
}

/**
 * Each entry of a tree, added to `oids`: its number and whether it's a tree (submodules, commits in other
 * repositories, are left out).
 */
function eachEntry(tree: Uint8Array, oids: Oids, fn: (i: number, isTree: boolean) => void) {
  for (let at = 0; at < tree.byteLength; ) {
    const space = tree.indexOf(0x20, at);
    const nul = tree.indexOf(0, space);
    if (space < 0 || nul < 0 || nul + 21 > tree.byteLength) return;
    // "40000" a tree, "160000" a submodule, the rest (100644, 100755, 120000) blobs.
    const len = space - at;
    const isTree = (len === 5 && tree[at] === 0x34) || (len === 6 && tree[at] === 0x30 && tree[at + 1] === 0x34);
    const submodule = len === 6 && tree[at] === 0x31 && tree[at + 1] === 0x36;
    at = nul + 21;
    if (!submodule) fn(oids.add(tree, nul + 1), isTree);
  }
}

/** A plan for a fetch: the objects to send (SEND) and those at the edge of the client's history (EDGE), numbered in `oids`. */
export interface Plan {
  oids: Oids;
  /** How many are to be sent. */
  count: number;
  has(oid: string): boolean;
  add(oid: string): void;
}

/**
 * The objects to send for `wants` to a client that has `haves` (commits), and the objects at the edge of its history
 * (in the trees of its commits next to the ones sent), which it has.
 */
export async function objectsToSend(repo: Repo<SqlFs>, store: PackObjects, wants: string[], haves: string[]): Promise<Plan> {
  const oids = new Oids();
  const flags = () => oids.flags;
  const spend = (bytes: number) => store.spend(bytes);
  /** Commits to walk, newest first: a heap of their numbers, each times 2 and plus 1 if the client has it. */
  let queue = new Int32Array(1024);
  let size = 0;
  let lacking = 0;
  const later = (a: number, b: number) => oids.times[queue[a] >> 1] > oids.times[queue[b] >> 1];
  const swap = (a: number, b: number) => ([queue[a], queue[b]] = [queue[b], queue[a]]);
  /** Commit `i` read (once), so its time, tree and parents are known; false if the repository lacks it or it's no commit. */
  const read = async (i: number): Promise<boolean> => {
    if (flags()[i] & COMMIT) return true;
    const o = await ifThere(repo, store, oids.hex(i));
    spend(WALK_COST);
    if (!o || o.type !== "commit") return false;
    const c = commitOf(o.bytes, oids);
    oids.setCommit(i, c.time, c.tree, c.parents);
    return true;
  };
  const push = async (i: number, has: boolean) => {
    const f = flags()[i];
    if (f & HAVE || (!has && f & QUEUED)) return;
    flags()[i] |= has ? HAVE : QUEUED;
    // A parent the repository lacks (a shallow clone's edge) ends that line.
    if (!(await read(i))) return;
    if (size === queue.length) {
      const more = new Int32Array(queue.length * 2);
      more.set(queue);
      queue = more;
    }
    queue[size] = (i << 1) | (has ? 1 : 0);
    if (!has) lacking++;
    for (let k = size++; k > 0; ) {
      const up = (k - 1) >> 1;
      if (!later(k, up)) break;
      swap(k, up);
      k = up;
    }
  };
  const pop = () => {
    const top = queue[0];
    queue[0] = queue[--size];
    for (let k = 0; ; ) {
      const [l, r] = [2 * k + 1, 2 * k + 2];
      let m = k;
      if (l < size && later(l, m)) m = l;
      if (r < size && later(r, m)) m = r;
      if (m === k) break;
      swap(k, m);
      k = m;
    }
    if (!(top & 1)) lacking--;
    return top;
  };
  const trees: number[] = [];
  const send = (i: number) => (flags()[i] |= SEND);
  // Tags among the wants are sent, and what they point at wanted in turn.
  const id = new Uint8Array(20);
  const wanted: number[] = [];
  for (const w of wants) {
    let i = oids.addHex(w);
    for (let k = 0; k < 16; k++) {
      const o = await objectOf(repo, store, oids.hex(i));
      spend(WALK_COST);
      if (o.type === "commit") {
        wanted.push(i);
        break;
      }
      if (o.type !== "tag") {
        if (o.type === "tree") trees.push(i);
        send(i);
        break;
      }
      send(i);
      const at = new TextDecoder().decode(o.bytes.subarray(0, 48));
      if (!/^object [0-9a-f]{40}/.test(at) || !hexBytes(o.bytes, 7, id)) break;
      i = oids.add(id);
    }
  }
  const had = haves.map((h) => oids.addHex(h));
  for (const h of had) await push(h, true);
  for (const w of wanted) await push(w, false);
  // Newest first, until every commit left is one the client has: what it has marks its parents had too, before a
  // commit sent reaches them.
  while (lacking) {
    const top = pop();
    const i = top >> 1;
    if (top & 1) for (const p of oids.parentsOf(i)) await push(p, true);
    else if (!(flags()[i] & HAVE)) {
      send(i);
      if (oids.trees[i] >= 0) trees.push(oids.trees[i]);
      for (const p of oids.parentsOf(i)) await push(p, false);
    }
  }
  // The commits the client said it has, and those it has next to the ones sent: their trees it has whole. (Only one
  // whose commit was read: a parent the repository lacks has no tree to go by.)
  const edges: number[] = [];
  for (const h of had) if (flags()[h] & COMMIT && oids.trees[h] >= 0) edges.push(oids.trees[h]);
  for (let i = 0; i < oids.count; i++) {
    if ((flags()[i] & (SEND | COMMIT)) !== (SEND | COMMIT)) continue;
    for (const p of oids.parentsOf(i)) if (flags()[p] & HAVE && flags()[p] & COMMIT && oids.trees[p] >= 0) edges.push(oids.trees[p]);
  }
  /** Every tree and blob under `tree` marked `mark` (and those marked `skip` left out, with what's under them). */
  const walk = async (tree: number, mark: number, skip: number) => {
    const stack = [tree];
    while (stack.length) {
      const t = stack.pop()!;
      if (flags()[t] & (mark | skip)) continue;
      flags()[t] |= mark;
      const o = await objectOf(repo, store, oids.hex(t));
      spend(WALK_COST);
      if (o.type !== "tree") continue;
      eachEntry(o.bytes, oids, (e, isTree) => {
        spend(MEET_COST);
        if (isTree) stack.push(e);
        else if (!(flags()[e] & (mark | skip))) flags()[e] |= mark;
      });
    }
  };
  for (const t of edges) await walk(t, EDGE, 0);
  for (const t of trees) await walk(t, SEND, EDGE);
  let count = 0;
  for (let i = 0; i < oids.count; i++) if (flags()[i] & SEND) count++;
  return {
    oids,
    get count() {
      return count;
    },
    has: (oid) => {
      const i = oids.findHex(oid);
      return i >= 0 && (oids.flags[i] & SEND) !== 0;
    },
    add: (oid) => {
      const i = oids.addHex(oid);
      if (!(oids.flags[i] & SEND)) count++;
      oids.flags[i] |= SEND;
    },
  };
}

/** What the isolate keeps of the walks that find what refs reach (Reach), for every repository it runs. */
export const REACH_KEPT = 16 * 1024 * 1024;
const reaches = new Kept<Reach>(REACH_KEPT, REACH_KEPT);
const enc = new TextEncoder();
const AN_ID = new Uint8Array(20);

/** A commit's parents, from its header (its tree's line, then a line a parent), each added to `ids` and onto `stack`. */
function pushParents(bytes: Uint8Array, ids: Oids, stack: number[]) {
  let at = bytes[0] === 0x74 /* tree */ ? 46 : 0;
  while (bytes[at] === 0x70 /* parent */ && bytes[at + 47] === NL && hexBytes(bytes, at + 7, AN_ID)) {
    stack.push(ids.add(AN_ID));
    at += 48;
  }
}

/**
 * Which commits a repository's refs reach, found as they're asked about: a walk from the refs (tags peeled) down their
 * history that goes on from where it stopped, kept by the isolate (within REACH_KEPT, some 30 bytes a commit) while
 * the refs stay as they are. So the history is walked at most once for the refs as they are, however many ask and
 * whatever they ask about: once it's walked, a commit no ref reaches is known for one at once. Two asking at once never
 * walk twice (one waits for the other). The walk counts against the budget of the request it goes on for, and one
 * whose budget runs out leaves the rest for the next. At most FETCH.objects commits.
 */
export class Reach {
  readonly #ids = new Oids(
    true,
    () => FETCH.objects,
    () => new ReadTooMuch(`this repository's history is more than ${FETCH.objects} commits to look through`),
  );
  readonly #stack: number[];
  readonly #tips: Set<string>;
  #done = false;
  /** Why the walk can't go on (its table is full): every answer from then on. */
  #broken?: unknown;
  #turn: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly key: string,
    tips: string[],
  ) {
    this.#tips = new Set(tips);
    // From the first tip (HEAD's) down first.
    this.#stack = tips.map((t) => this.#ids.addHex(t)).reverse();
  }

  /** The walk for refs at `tips` in the repository `store` holds: the one the isolate keeps, else a new one. */
  static of(store: PackObjects, tips: string[]): Reach {
    const key = `${store.id}:${hexOf(new Sha1().update(enc.encode([...new Set(tips)].sort().join(" "))).digest())}`;
    let r = reaches.get(key);
    if (!r) {
      r = new Reach(key, tips);
      reaches.set(key, r, r.size);
    }
    return r;
  }

  /** What it holds, in bytes. */
  get size(): number {
    return this.#ids.bytes + this.#stack.length * 8;
  }

  /** Whether the refs reach `commit`, a commit of the repository's. */
  async has(repo: Repo<SqlFs>, store: PackObjects, commit: string): Promise<boolean> {
    const known = this.#known(commit);
    if (known !== undefined) return known;
    const walk = this.#turn.then(() => this.#walk(repo, store, commit));
    this.#turn = walk.catch(() => undefined);
    return walk;
  }

  #known(commit: string): boolean | undefined {
    if (this.#broken) throw this.#broken;
    if (this.#tips.has(commit)) return true;
    const i = this.#ids.findHex(commit);
    if (i >= 0 && this.#ids.flags[i] & HAVE) return true;
    return this.#done ? false : undefined;
  }

  /** The walk, on from where it stopped, until it meets `commit` or has walked it all. */
  async #walk(repo: Repo<SqlFs>, store: PackObjects, commit: string): Promise<boolean> {
    const known = this.#known(commit);
    if (known !== undefined) return known;
    const ids = this.#ids;
    const stack = this.#stack;
    try {
      while (stack.length) {
        const i = stack.pop()!;
        if (ids.flags[i] & HAVE) continue;
        const hex = ids.hex(i);
        let o: Made | undefined;
        try {
          o = await ifThere(repo, store, hex);
          store.spend(WALK_COST);
        } catch (e) {
          // Its request's budget spent: the next walk reads it again.
          stack.push(i);
          throw e;
        }
        try {
          if (o?.type === "tag" && hexBytes(o.bytes, 7, AN_ID)) stack.push(ids.add(AN_ID));
          else if (o?.type === "commit") pushParents(o.bytes, ids, stack);
        } catch (e) {
          this.#broken = e;
          throw e;
        }
        ids.flags[i] |= HAVE;
        if (hex === commit) return true;
      }
      this.#done = true;
      return false;
    } finally {
      reaches.set(this.key, this, this.size);
    }
  }
}

/**
 * Whether a ref of the repository (a branch or a tag) reaches `commit`: at once for an id that's no commit of it (its
 * type is in the index), else by the refs' Reach.
 */
export async function reached(repo: Repo<SqlFs>, store: PackObjects, commit: string): Promise<boolean> {
  if ((await repo.typeOf(commit)) !== "commit") return false;
  return Reach.of(store, (await repo.refs()).map(([oid]) => oid)).has(repo, store, commit);
}

/**
 * The pack of `plan`'s objects, made as it's read: each object's stored entry copied where it can be (see the top),
 * the rest made whole. `thin`: the client takes deltas on objects at the edge, which it has. `count` is how many
 * objects it holds. What it reads is counted against the budget of the request that asked for it.
 */
export function packOf(repo: Repo<SqlFs>, store: PackObjects, plan: Plan, thin: boolean): { count: number; stream: ReadableStream<Uint8Array> } {
  const budget = budgetNow();
  const { oids } = plan;
  const count = plan.count;
  // What's sent, worked out before a byte is, in typed arrays (some 25 bytes an object besides `oids`): each stored
  // entry's object, pack, place and length, how it's sent and its delta's base (by number), put in order of pack and
  // place (each pack's parts read once, in order); then the loose objects.
  store.spend(PLAN_COST * count);
  const nums = new Int32Array(count);
  for (let i = 0, k = 0; i < oids.count; i++) if (oids.flags[i] & SEND) nums[k++] = i;
  const objs = new Int32Array(count);
  const packs = new Uint32Array(count);
  const ats = new Uint32Array(count);
  const lens = new Uint32Array(count);
  const bases = new Int32Array(count);
  /** COPY as stored, AS_REF a delta on its base by id, WHOLE made whole (its base isn't sent, nor had). */
  const forms = new Uint8Array(count);
  const stored = new Uint8Array(oids.count);
  let n = 0;
  store.eachRow(
    count,
    (k) => oids.ids.subarray(nums[k] * 20, nums[k] * 20 + 20),
    (k, pack, at, len, base) => {
      const i = nums[k];
      stored[i] = 1;
      [objs[n], packs[n], ats[n], lens[n]] = [i, pack, at, len];
      const b = base ? oids.find(base) : -1;
      bases[n] = b;
      forms[n] = !base ? COPY : b >= 0 && (oids.flags[b] & SEND || (thin && oids.flags[b] & EDGE)) ? AS_REF : WHOLE;
      n++;
    },
  );
  const order = new Uint32Array(n).map((_, j) => j).sort((a, b) => packs[a] - packs[b] || ats[a] - ats[b]);
  const loose: string[] = [];
  for (let k = 0; k < count; k++) if (!stored[nums[k]]) loose.push(oids.hex(nums[k]));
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
  const copy = async (j: number) => {
    store.spend(MEET_COST);
    if (forms[j] === WHOLE) return whole(await objectOf(repo, store, oids.hex(objs[j])));
    const entry = store.entry({ pack: packs[j], at: ats[j], len: lens[j] });
    if (forms[j] === COPY) return put(entry);
    const head = entryAt(entry, 0);
    if (head.kind !== OFS_DELTA) return put(entry);
    // As a ref-delta: its base by id, the delta's data as stored.
    const h = entryHeader("blob", head.size);
    h[0] = (h[0] & 0x8f) | (REF_DELTA << 4);
    put(h);
    put(oids.ids.subarray(bases[j] * 20, bases[j] * 20 + 20));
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
      // Each part in the budget of the request it's for, whichever request's read asks for it.
      pull: (controller) =>
        withBudget(budget, async () => {
          while (held < STEP && !ended) {
            if (next < n) await copy(order[next++]);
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
        }),
    },
    { highWaterMark: 0 },
  );
  return { count, stream };
}

const COPY = 0;
const AS_REF = 1;
const WHOLE = 2;
