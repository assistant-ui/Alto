// A copy of assistant-ui/board packages/cli/src/session-compare.ts at 46e5a595c0d3a053e316c5e72028081c5f8698a0: change it there, then pnpm -C packages/cli sync:board.
/**
 * A lane read from its board, compared row by row with what its agent's Alto session brings (session-lane.ts,
 * `compare`), before the session takes over. Counted in `session-compare.json` beside boards.json, by board, with the
 * newest differences: which row, never what it says.
 *
 * - `same`: brought as the board has it, signature and all; `late` of them, more than LATE_MS after the board's.
 * - `missing`: the board's, not brought within WAIT_MS. `extra`: brought, and not the board's. `changed`: not the same.
 */
import { join } from "node:path";
import { configDir, readJson, writeJson } from "./config.ts";
import type { LaneRow } from "./client.ts";

const LATE_MS = 5_000;
/** How long either way has to bring a row: past a connection's age, and the 30 s a session's stream of one type may be down. */
const WAIT_MS = 90_000;
const LOOK_MS = 10_000;
/** Differences kept, the newest. */
const KEPT = 200;

type Difference = { at: string; what: "missing" | "extra" | "changed" | "late"; seq: number; type: string; ms?: number };
export type Compared = { since: string; until: string; same: number; late: number; missing: number; extra: number; changed: number; differences: Difference[] };

export const comparedFile = () => join(configDir(), "session-compare.json");

/** A row's JSON, whatever order its names came in. */
const text = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** Whether a session listening `since` then (none: not yet) is to bring a row. Never a `routed` one: only its place in the lane. */
export function expected(row: LaneRow, since: number | undefined): boolean {
  if (since === undefined || row.type === "routed") return false;
  return (typeof row.at === "number" ? row.at : Date.parse(row.at)) > since;
}

type Seen = { at: number; row: LaneRow };

export class Comparison {
  readonly #board: string;
  readonly #since: () => number | undefined;
  readonly #shown = new Map<number, Seen>();
  readonly #brought = new Map<number, Seen>();
  /** Rows paired already, so one brought again counts once. */
  readonly #done = new Set<number>();
  #from: number | undefined;
  /** `since`: when the session began to listen (none: not yet); nothing from before it is expected of it. */
  constructor(board: string, since: () => number | undefined, signal: AbortSignal) {
    this.#board = board;
    this.#since = since;
    const look = setInterval(() => {
      try {
        this.#look();
      } catch {
        // Not counted (a full disk, say): the channel goes on, as it does without it.
      }
    }, LOOK_MS);
    look.unref();
    signal.addEventListener("abort", () => clearInterval(look), { once: true });
  }
  /** Where the board's lane is first read from: an older row the session brings isn't extra. */
  starts(from: number) {
    this.#from ??= from;
  }
  shown(row: LaneRow) {
    if (!this.#done.has(row.seq)) this.#shown.set(row.seq, { at: Date.now(), row });
  }
  brought(row: LaneRow) {
    if (!this.#done.has(row.seq) && !this.#brought.has(row.seq)) this.#brought.set(row.seq, { at: Date.now(), row });
  }
  #look() {
    const now = Date.now();
    const count = { same: 0, late: 0, missing: 0, extra: 0, changed: 0 };
    const differences: Difference[] = [];
    const differs = (what: Difference["what"], { row }: Seen, ms?: number) => {
      count[what]++;
      differences.push({ at: new Date(now).toISOString(), what, seq: row.seq, type: row.type, ...(ms !== undefined && { ms }) });
    };
    for (const [seq, board] of this.#shown) {
      const session = this.#brought.get(seq);
      if (!session && now - board.at < WAIT_MS) continue;
      this.#shown.delete(seq);
      this.#brought.delete(seq);
      this.#done.add(seq);
      if (!session) {
        if (expected(board.row, this.#since())) differs("missing", board);
      } else if (text(session.row) !== text(board.row)) differs("changed", board);
      else {
        count.same++;
        if (session.at - board.at > LATE_MS) differs("late", board, session.at - board.at);
      }
    }
    for (const [seq, session] of this.#brought) {
      if (now - session.at < WAIT_MS) continue;
      this.#brought.delete(seq);
      if (this.#from !== undefined && seq > this.#from) differs("extra", session);
    }
    const all = readJson<Record<string, Compared>>(comparedFile(), {});
    const at = new Date(now).toISOString();
    const had = all[this.#board] ?? { since: at, until: at, same: 0, late: 0, missing: 0, extra: 0, changed: 0, differences: [] };
    if (this.#since() === undefined) return;
    for (const k of Object.keys(count) as (keyof typeof count)[]) had[k] += count[k];
    writeJson(comparedFile(), { ...all, [this.#board]: { ...had, until: at, differences: [...had.differences, ...differences].slice(-KEPT) } });
  }
}
