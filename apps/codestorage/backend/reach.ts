// Which commits a repository's refs reach, kept in its own SQLite and carried across ref changes, so a question about
// a commit (the app's calls, a git want of a commit that isn't a ref's tip) is a row looked up, never a walk.
//
// Each commit the refs reach has a row in git_reached with how many hold it there: the refs at it (a commit once,
// however many refs are at it), and the commits of the set it's a parent of (an annotated tag holds what it points at).
// A row is walked once its parents are counted. So when the refs move:
// - a ref made at a commit the set holds counts it once more: nothing to walk;
// - a fast-forward or a new ref: its new commits are walked down to where they meet the set, no further;
// - a ref deleted or moved away counts its old commit once less. A commit nothing holds any more is taken out, and its
//   parents count once less in turn, and so on down: only the commits no ref reaches now are read again. A merged
//   branch deleted takes out nothing; a force-push takes out the commits it dropped. New commits are walked before
//   anything is taken out, so a fast-forward's old tip is held again by its child before its ref lets go of it.
// Moves while the set is still being made (a repository's first time) add to that work, and never start it over.
// Every row that's held is reached (up its children to a ref: a history has no cycles), so a row is a yes. A no needs
// the set whole: nothing left to walk, nothing left to take out.
//
// The set is of the refs as they were when last brought up to date (git_reached_state.tips), and is checked against
// them on every question. A push brings it up to date in its own turn at the gate, charged to it; a question that finds
// it behind (the app's own commits moved a ref, or a repository from before the set) does so in a turn of its own.
// Never outside the gate.
//
// Rows changed are held in memory and written, with the refs they're of, in one transaction every CHECKPOINT_ROWS rows and
// when the work stops: work cut off (its request's budget spent, or its LiveWorker aborted) loses only what came after
// the last write, and the next goes on from there. It stops while its request still has RESERVE of its budget to answer
// with; a question it hasn't reached the answer to by then is told to ask again (StillWalking). So a history of any
// length is walked in parts.
import { OID, type Repo } from "../src/git";
import { ifThere } from "./fetch";
import { NoTurn } from "./gate";
import { bytesOf, hexOf, READ_BUDGET, ReadTooMuch, type PackObjects } from "./objects";
import type { Sql, SqlFs } from "./sqlfs";

/** How many rows change between writes. */
const CHECKPOINT_ROWS = 20_000;
/**
 * What a commit read costs besides its read's own (its row, inflate and bytes), in READ_BUDGET's unit: its rows
 * looked up and written, and the work around them. With its read's, about 21 µs in node, as READ_BUDGET's unit runs
 * (2.9 GB/s).
 */
const REACH_COST = 52 * 1024;
/** How much of its budget a request keeps from the work, to answer with. */
const RESERVE = READ_BUDGET / 4;

/** The walk of what the refs reach isn't done yet: ask again in a moment. */
export class StillWalking extends Error {
  constructor() {
    super("CodeStorage is still finding what this repository's branches and tags reach: try again in a moment.");
  }
}

const ascii = new TextDecoder("ascii");
const blob = (v: unknown) => (v == null ? new Uint8Array() : v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer));
/** Ids (hex) as one run of 20-byte ids, and back. */
const runOf = (ids: string[]) => {
  const out = new Uint8Array(ids.length * 20);
  ids.forEach((id, i) => bytesOf(id, out, i * 20));
  return out;
};
const idsOf = (run: Uint8Array) => Array.from({ length: run.byteLength / 20 }, (_, i) => hexOf(run, i * 20));

/** A commit's parents, each once, from its header: its tree's line, then a line a parent. */
function parentsOf(bytes: Uint8Array): string[] {
  const out = new Set<string>();
  let at = bytes[0] === 0x74 /* tree */ ? 46 : 0;
  while (bytes[at] === 0x70 /* parent */ && bytes[at + 47] === 0x0a) {
    const id = ascii.decode(bytes.subarray(at + 7, at + 47));
    if (!OID.test(id)) break;
    out.add(id);
    at += 48;
  }
  return [...out];
}

/** What an annotated tag points at. */
export const targetOf = (bytes: Uint8Array) => {
  const id = ascii.decode(bytes.subarray(7, 47));
  return bytes[0] === 0x6f /* object */ && OID.test(id) ? id : undefined;
};

/** A turn at the gate for heavy work. */
type Turn = <T>(fn: () => Promise<T>) => Promise<T>;

/** A commit's row: how many hold it, and whether its parents are counted. */
interface Row {
  refs: number;
  walked: boolean;
}

export class Reach {
  constructor(
    private sql: Sql,
    private store: PackObjects,
    private transaction: <T>(fn: () => T) => T = (fn) => fn(),
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS git_reached (oid BLOB PRIMARY KEY, refs INTEGER NOT NULL, walked INTEGER NOT NULL) WITHOUT ROWID`);
    // What's left to walk, and to take out, found without a scan.
    sql.exec(`CREATE INDEX IF NOT EXISTS git_reached_todo ON git_reached (oid) WHERE walked = 0`);
    sql.exec(`CREATE INDEX IF NOT EXISTS git_reached_gone ON git_reached (oid) WHERE refs = 0`);
    sql.exec(`CREATE TABLE IF NOT EXISTS git_reached_state (one INTEGER PRIMARY KEY CHECK (one = 0), tips BLOB NOT NULL)`);
  }

  /** The refs the set is of, if there's a set. */
  #kept(): string[] | undefined {
    const r = this.sql.exec(`SELECT tips FROM git_reached_state`).toArray()[0];
    return r && idsOf(blob(r.tips));
  }

  /** The refs' commits (and tags), sorted, each once. */
  async #tips(repo: Repo<SqlFs>): Promise<string[]> {
    return [...new Set((await repo.refs()).map(([oid]) => oid))].sort();
  }

  #row(oid: string): Row | undefined {
    const r = this.sql.exec(`SELECT refs, walked FROM git_reached WHERE oid = ?`, bytesOf(oid)).toArray()[0];
    return r && { refs: Number(r.refs), walked: !!Number(r.walked) };
  }

  /** Whether some row is still to walk (`walked = 0`) or to take out (`refs = 0`). */
  #any(where: "walked = 0" | "refs = 0"): boolean {
    return this.sql.exec(`SELECT 1 AS one FROM git_reached WHERE ${where} LIMIT 1`).toArray().length > 0;
  }

  #ids(where: "walked = 0" | "refs = 0"): string[] {
    return this.sql
      .exec(`SELECT oid FROM git_reached WHERE ${where}`)
      .toArray()
      .map((r) => hexOf(blob(r.oid)));
  }

  /** What `oid` holds: a commit's parents, a tag's object; read and counted. */
  async #holds(repo: Repo<SqlFs>, oid: string): Promise<string[]> {
    const o = await ifThere(repo, this.store, oid);
    this.store.spend(REACH_COST);
    if (o?.type === "commit") return parentsOf(o.bytes);
    const to = o?.type === "tag" ? targetOf(o.bytes) : undefined;
    return to ? [to] : [];
  }

  /**
   * Whether the refs reach `commit`, as far as the set says without more work: undefined while it's behind the refs,
   * or still has something to walk (and doesn't hold it) or to take out.
   */
  async known(repo: Repo<SqlFs>, commit: string): Promise<boolean | undefined> {
    const tips = await this.#tips(repo);
    // A ref's own commit, whatever the set says (one the app's own commit just moved a ref to, say).
    if (tips.includes(commit)) return true;
    const kept = this.#kept();
    if (!kept || tips.join() !== kept.join()) return undefined;
    // While something's being taken out, what it holds may be counted still.
    if (this.#any("refs = 0")) return undefined;
    if (this.#row(commit)) return true;
    return this.#any("walked = 0") ? undefined : false;
  }

  /**
   * The set brought up to the refs as they are: what's no longer held taken out, then what's new walked, within the
   * request's budget (in a turn at the gate). Whether it's whole now.
   */
  async update(repo: Repo<SqlFs>): Promise<boolean> {
    const tips = await this.#tips(repo);
    let kept = this.#kept();
    const first = !kept;
    if (!kept) {
      // No set yet (rows of a write cut off before its refs were, if any, go).
      this.sql.exec(`DELETE FROM git_reached`);
      kept = [];
    }
    /** Rows changed since the last write; null, taken out. */
    const changed = new Map<string, Row | null>();
    const row = (oid: string) => (changed.has(oid) ? (changed.get(oid) ?? undefined) : this.#row(oid));
    const todo = this.#ids("walked = 0");
    const gone = this.#ids("refs = 0");
    const hold = (oid: string) => {
      const r = row(oid);
      changed.set(oid, { refs: (r?.refs ?? 0) + 1, walked: r?.walked ?? false });
      if (!r?.walked) todo.push(oid);
    };
    const release = (oid: string) => {
      const r = row(oid);
      if (!r) return;
      changed.set(oid, { ...r, refs: r.refs - 1 });
      if (r.refs === 1) gone.push(oid);
    };
    let of = kept;
    const write = () => {
      if (!changed.size && of === kept && !first) return;
      this.transaction(() => {
        // 33 rows a statement: 99 bindings, of the 100 a Durable Object's SQLite takes.
        const set = [...changed].filter(([, r]) => r) as [string, Row][];
        for (let i = 0; i < set.length; i += 33) {
          const some = set.slice(i, i + 33);
          this.sql.exec(
            `INSERT INTO git_reached (oid, refs, walked) VALUES ${some.map(() => "(?, ?, ?)").join(",")} ON CONFLICT(oid) DO UPDATE SET refs = excluded.refs, walked = excluded.walked`,
            ...some.flatMap(([oid, r]) => [bytesOf(oid), r.refs, r.walked ? 1 : 0]),
          );
        }
        const out = [...changed].filter(([, r]) => !r).map(([oid]) => bytesOf(oid));
        for (let i = 0; i < out.length; i += 100) this.sql.exec(`DELETE FROM git_reached WHERE oid IN (${out.slice(i, i + 100).map(() => "?").join(",")})`, ...out.slice(i, i + 100));
        this.sql.exec(`INSERT INTO git_reached_state (one, tips) VALUES (0, ?) ON CONFLICT(one) DO UPDATE SET tips = excluded.tips`, runOf(of));
      });
      changed.clear();
    };
    try {
      if (tips.join() !== kept.join()) {
        // The refs' own holds are written with the refs they're of, all or none: under the old refs they'd be counted
        // again next time, and one hold too many keeps a commit no ref reaches answering yes.
        of = tips;
        const was = new Set(kept);
        const now = new Set(tips);
        try {
          for (const t of tips) if (!was.has(t)) hold(t);
          for (const t of kept) if (!now.has(t)) release(t);
        } catch (e) {
          changed.clear();
          of = kept;
          throw e;
        }
      }
      for (;;) {
        if (!gone.length && !todo.length) return true;
        if (this.store.left() < RESERVE) return false;
        if (todo.length) {
          // Walked first: new commits count what they meet (a fast-forward's old tip, say) before anything is let go,
          // so nothing they reach is taken out on the way.
          const oid = todo.pop()!;
          const r = row(oid);
          if (!r || r.walked || r.refs === 0) continue;
          const parents = await this.#holds(repo, oid);
          changed.set(oid, { ...r, walked: true });
          for (const p of parents) hold(p);
        } else {
          // Then taken out: what nothing holds now, and so on down.
          const oid = gone.pop()!;
          const r = row(oid);
          if (!r || r.refs > 0) continue;
          if (r.walked) for (const p of await this.#holds(repo, oid)) release(p);
          changed.set(oid, null);
        }
        if (changed.size >= CHECKPOINT_ROWS) write();
      }
    } finally {
      write();
    }
  }

  /**
   * Whether a ref (a branch or a tag) reaches `commit`: at once for an id that's no commit here (its type is in the
   * index), else from the set; one behind the refs is brought up to date first, in `turn` (a turn at the gate).
   * StillWalking if the work hasn't reached the answer within the request's budget.
   */
  async reached(repo: Repo<SqlFs>, commit: string, turn: Turn): Promise<boolean> {
    if ((await repo.typeOf(commit)) !== "commit") return false;
    const known = await this.known(repo, commit);
    if (known !== undefined) return known;
    return turn(async () => {
      await this.#updateSome(repo);
      const after = await this.known(repo, commit);
      if (after === undefined) throw new StillWalking();
      return after;
    });
  }

  /**
   * Whether deleting `ref` may take out commits no other ref reaches (git branch -d's "not fully merged"): no other
   * ref is at its commit, and no commit the set holds is its child. The set is made whole first, in `turn`; one that
   * isn't by then (no turn, or the walk outlasts the request) answers yes, so a delete is never held up by the walk
   * and never let through unasked while unsure.
   */
  async mayLose(repo: Repo<SqlFs>, ref: string, turn: Turn): Promise<boolean> {
    const refs = await repo.refs();
    const tip = refs.find(([, r]) => r === ref)?.[0];
    if (!tip || refs.some(([oid, r]) => oid === tip && r !== ref)) return false;
    const tips = await this.#tips(repo);
    const whole = () => this.#kept()?.join() === tips.join() && !this.#any("refs = 0") && !this.#any("walked = 0");
    if (!whole()) {
      const done = await turn(() => this.#updateSome(repo)).catch((e: unknown) => {
        if (e instanceof NoTurn) return false;
        throw e;
      });
      if (!done) return true;
    }
    return this.#row(tip)?.refs === 1;
  }

  /** update(), as far as the request's budget goes: a read past it stops the work as running out of budget does. */
  async #updateSome(repo: Repo<SqlFs>): Promise<boolean> {
    try {
      return await this.update(repo);
    } catch (e) {
      if (!(e instanceof ReadTooMuch)) throw e;
      return false;
    }
  }
}
