// Which commits a repository's refs reach, kept in its own SQLite (git_reach) and carried across ref changes, so a
// question about a commit (the app's calls, a git want of a commit that isn't a ref's tip) is a row looked up, never a
// walk of the history.
//
// The set is of the refs as they were when it was last brought up to date (git_reach_state.tips), and the refs are
// checked against that on every question. When they've moved:
// - a ref made or moved to a commit the set holds (a tag at an old commit) changes nothing to walk;
// - a fast-forward or a new ref is walked from its new commits down to where they meet the set, no further;
// - a ref deleted, or moved back (a force-push), may leave commits nothing reaches in the set, unless the new commits
//   met its old tip on their way down. Otherwise the set is found again from all the refs (a new generation: rows of
//   older ones are taken as not there, and go once it's done).
// A push brings it up to date in its own turn at the gate (charged to it); any other question that finds it behind
// (the app's own commits moved a ref, or a repository from before the set was kept) does so in a turn of its own.
// Never outside the gate.
//
// A walk goes on from where it stopped: what it found, and what it has left to walk (git_reach_todo), are written
// together in one transaction every CHECKPOINT commits and when it stops, so a walk cut off (its request's budget
// spent, or its LiveWorker aborted) loses only what came after. It stops while its request still has RESERVE of its
// budget to answer with; a question it hasn't reached the answer to by then is told to ask again (StillWalking). So a
// history of any length is walked in parts, and no request runs past its budget.
import { OID, type Repo } from "../src/git";
import { ifThere, WALK_COST } from "./fetch";
import { bytesOf, hexOf, READ, ReadTooMuch, type PackObjects } from "./objects";
import type { Sql, SqlFs } from "./sqlfs";

/** How many commits a walk finds between writes of what it found and what it has left. */
export const CHECKPOINT = { commits: 20_000 };
/** What a commit walked costs, in READ.budget's unit: its read (WALK_COST and its bytes), its row looked up and written. */
export const REACH_COST = WALK_COST + 4 * 1024;
/** How much of its budget a request keeps from a walk, to answer with. */
const RESERVE = () => READ.budget / 4;

/** The walk of what the refs reach isn't done yet: ask again in a moment. */
export class StillWalking extends Error {
  constructor() {
    super("CodeStorage is still finding what this repository's branches and tags reach: try again in a moment.");
  }
}

const ascii = new TextDecoder("ascii");
const blob = (v: unknown) => (v == null ? new Uint8Array() : v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer));
/** Ids (hex) as one run of 20-byte ids, and back. */
const runOf = (ids: Iterable<string>) => {
  const list = [...ids];
  const out = new Uint8Array(list.length * 20);
  list.forEach((id, i) => bytesOf(id, out, i * 20));
  return out;
};
const idsOf = (run: Uint8Array) => Array.from({ length: run.byteLength / 20 }, (_, i) => hexOf(run, i * 20));

/** A commit's parents, from its header: its tree's line, then a line a parent. */
function parentsOf(bytes: Uint8Array): string[] {
  const out: string[] = [];
  let at = bytes[0] === 0x74 /* tree */ ? 46 : 0;
  while (bytes[at] === 0x70 /* parent */ && bytes[at + 47] === 0x0a) {
    const id = ascii.decode(bytes.subarray(at + 7, at + 47));
    if (!OID.test(id)) break;
    out.push(id);
    at += 48;
  }
  return out;
}

/** What an annotated tag points at. */
const targetOf = (bytes: Uint8Array) => {
  const id = ascii.decode(bytes.subarray(7, 47));
  return bytes[0] === 0x6f /* object */ && OID.test(id) ? id : undefined;
};

interface State {
  /** The generation of git_reach's rows that are the set. */
  gen: number;
  /** The refs' commits (and tags) it's of, sorted. */
  tips: string[];
  /** Old tips a walk of new commits must meet for the set to stay as it is; one it doesn't, and it's found again. */
  pending: Set<string>;
  /** Commits left to walk (git_reach_todo). */
  left: number;
  /** Rows of older generations may be left. */
  stale: boolean;
}

export class Reach {
  constructor(
    private sql: Sql,
    private store: PackObjects,
    private transaction: <T>(fn: () => T) => T = (fn) => fn(),
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS git_reach (oid BLOB PRIMARY KEY, gen INTEGER NOT NULL) WITHOUT ROWID`);
    sql.exec(`CREATE TABLE IF NOT EXISTS git_reach_todo (oid BLOB PRIMARY KEY) WITHOUT ROWID`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS git_reach_state (one INTEGER PRIMARY KEY CHECK (one = 0), gen INTEGER NOT NULL, tips BLOB NOT NULL, pending BLOB NOT NULL, left INTEGER NOT NULL, stale INTEGER NOT NULL)`,
    );
  }

  #state(): State | undefined {
    const r = this.sql.exec(`SELECT gen, tips, pending, left, stale FROM git_reach_state`).toArray()[0];
    if (!r) return undefined;
    return { gen: Number(r.gen), tips: idsOf(blob(r.tips)), pending: new Set(idsOf(blob(r.pending))), left: Number(r.left), stale: !!Number(r.stale) };
  }

  #save(st: State) {
    this.sql.exec(
      `INSERT INTO git_reach_state (one, gen, tips, pending, left, stale) VALUES (0, ?, ?, ?, ?, ?) ON CONFLICT(one) DO UPDATE SET gen = excluded.gen, tips = excluded.tips, pending = excluded.pending, left = excluded.left, stale = excluded.stale`,
      st.gen,
      runOf(st.tips),
      runOf(st.pending),
      st.left,
      st.stale ? 1 : 0,
    );
  }

  /** The refs' commits (and tags), sorted, each once. */
  async #tips(repo: Repo<SqlFs>): Promise<string[]> {
    return [...new Set((await repo.refs()).map(([oid]) => oid))].sort();
  }

  #gen(oid: string): number | undefined {
    const r = this.sql.exec(`SELECT gen FROM git_reach WHERE oid = ?`, bytesOf(oid)).toArray()[0];
    return r ? Number(r.gen) : undefined;
  }

  /** `ids` added to git_reach as of generation `gen`, and to git_reach_todo: a statement a hundred. */
  #add(table: "git_reach" | "git_reach_todo", ids: string[], gen = 0) {
    for (let i = 0; i < ids.length; i += 100) {
      const some = ids.slice(i, i + 100).map((id) => bytesOf(id));
      if (table === "git_reach") {
        this.sql.exec(`INSERT INTO git_reach (oid, gen) VALUES ${some.map(() => `(?, ${gen})`).join(",")} ON CONFLICT(oid) DO UPDATE SET gen = excluded.gen`, ...some);
      } else this.sql.exec(`INSERT OR IGNORE INTO git_reach_todo (oid) VALUES ${some.map(() => "(?)").join(",")}`, ...some);
    }
  }

  /** The set found again from `tips`: a new generation, every tip to walk. */
  #again(tips: string[], gen: number): State {
    const st: State = { gen: gen + 1, tips, pending: new Set(), left: 0, stale: true };
    this.transaction(() => {
      this.sql.exec(`DELETE FROM git_reach_todo`);
      this.#add("git_reach_todo", tips);
      st.left = tips.length;
      this.#save(st);
    });
    return st;
  }

  /**
   * Whether the refs reach `commit`, as far as the set says without a walk: undefined while it's behind the refs, or
   * its walk hasn't reached that far.
   */
  async known(repo: Repo<SqlFs>, commit: string): Promise<boolean | undefined> {
    const tips = await this.#tips(repo);
    // A ref's own commit, whatever the set says (one the app's own commit just moved a ref to, say).
    if (tips.includes(commit)) return true;
    const st = this.#state();
    if (!st || tips.join() !== st.tips.join()) return undefined;
    // Rows of this generation are all reached, unless an old tip is still to be met (they may hold what it alone did).
    const has = this.#gen(commit) === st.gen;
    if (has && !st.pending.size) return true;
    if (!st.left && !st.pending.size) return false;
    return undefined;
  }

  /**
   * The set brought up to the refs as they are, and walked on within the request's budget (in a turn at the gate):
   * whether it's whole now.
   */
  async update(repo: Repo<SqlFs>): Promise<boolean> {
    const tips = await this.#tips(repo);
    let st = this.#state();
    if (!st) st = this.#again(tips, 0);
    else if (tips.join() !== st.tips.join()) {
      const was = new Set(st.tips);
      const now = new Set(tips);
      const added = tips.filter((t) => !was.has(t));
      const removed = st.tips.filter((t) => !now.has(t));
      if (removed.length && (st.left || st.pending.size)) st = this.#again(tips, st.gen);
      else {
        // Walked from the new tips down to the set; each old tip gone must be met on the way.
        const next: State = { ...st, tips, pending: new Set([...st.pending, ...removed]) };
        this.transaction(() => {
          this.#add("git_reach_todo", added);
          next.left = Number(this.sql.exec(`SELECT COUNT(*) AS n FROM git_reach_todo`).toArray()[0].n);
          this.#save(next);
        });
        st = next;
      }
    }
    if (!st.left && !st.pending.size) return true;
    return this.#walk(repo, st);
  }

  /** The walk, on from git_reach_todo: whether the set is whole when it stops. */
  async #walk(repo: Repo<SqlFs>, start: State): Promise<boolean> {
    let st = start;
    const stack = this.sql.exec(`SELECT oid FROM git_reach_todo`).toArray().map((r) => hexOf(blob(r.oid)));
    /** Found since the last write. */
    const found = new Set<string>();
    const write = () => {
      this.transaction(() => {
        this.#add("git_reach", [...found], st.gen);
        this.sql.exec(`DELETE FROM git_reach_todo`);
        this.#add("git_reach_todo", stack);
        st.left = Number(this.sql.exec(`SELECT COUNT(*) AS n FROM git_reach_todo`).toArray()[0].n);
        if (!st.left && !st.pending.size && st.stale) {
          this.sql.exec(`DELETE FROM git_reach WHERE gen < ?`, st.gen);
          st.stale = false;
        }
        this.#save(st);
      });
      found.clear();
    };
    try {
      for (;;) {
        while (stack.length) {
          if (this.store.left() < RESERVE()) return false;
          const oid = stack.pop()!;
          if (found.has(oid) || this.#gen(oid) === st.gen) {
            st.pending.delete(oid);
            continue;
          }
          let o;
          try {
            o = await ifThere(repo, this.store, oid);
            this.store.spend(REACH_COST);
          } catch (e) {
            // Its request's budget spent: the next walk reads it again.
            stack.push(oid);
            throw e;
          }
          found.add(oid);
          if (o?.type === "tag") {
            const to = targetOf(o.bytes);
            if (to) stack.push(to);
          } else if (o?.type === "commit") stack.push(...parentsOf(o.bytes));
          if (found.size >= CHECKPOINT.commits) write();
        }
        if (!st.pending.size) return true;
        // An old tip the new commits never met: what the refs reach is found again, from all of them.
        write();
        st = this.#again(st.tips, st.gen);
        stack.push(...st.tips);
      }
    } finally {
      write();
    }
  }

  /**
   * Whether a ref (a branch or a tag) reaches `commit`: at once for an id that's no commit here (its type is in the
   * index), else from the set; one behind the refs is brought up to date first, in `turn` (a turn at the gate).
   * StillWalking if the walk hasn't reached the answer within the request's budget.
   */
  async reached(repo: Repo<SqlFs>, commit: string, turn: <T>(fn: () => Promise<T>) => Promise<T>): Promise<boolean> {
    if ((await repo.typeOf(commit)) !== "commit") return false;
    const known = await this.known(repo, commit);
    if (known !== undefined) return known;
    return turn(async () => {
      try {
        await this.update(repo);
      } catch (e) {
        if (!(e instanceof ReadTooMuch)) throw e;
      }
      const after = await this.known(repo, commit);
      if (after === undefined) throw new StillWalking();
      return after;
    });
  }
}
