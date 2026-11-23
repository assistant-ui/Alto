// Schedules for actors: env.appos.schedule() and onSchedule(), the same on every host.
//
// One implementation, used by the cloud's supervisor (worker.ts, AppRunner) and, through the host kit
// (host/kit.ts), by any other appOS host. It needs two things from the runtime it runs on:
//   - a SQLite to keep its table in (`exec`: the supervisor's own, never the app's);
//   - one primitive, "wake me at T, at least once" (`setAlarm`): a Durable Object alarm in the cloud,
//     Pinboard's ctx.alarm on a Mac. The runtime calls `run()` when it fires.
//
// Delivery is at least once (docs/backend.md, "Schedules"): a schedule's row goes only after its handler
// resolved. A handler that throws, or a process that dies under it, is tried again after 5 s, doubling up to
// 5 min, LIMITS.attempts times in all; then the schedule is dropped. A handler can run twice for one schedule
// and must be idempotent; `id` is the same on every try and `attempt` counts from 1.

/** Runs one statement and returns its rows (empty for a write). */
export type ScheduleExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];

export interface ScheduleRuntime {
  exec: ScheduleExec;
  /** Wake `run()` at `at` (ms since the epoch), replacing any earlier wake; null: no wake is needed. */
  setAlarm(at: number | null): Promise<void> | void;
  now?(): number;
  log?(event: string, fields: Record<string, unknown>): void;
}

export const SCHEDULE_LIMITS = {
  /** Pending schedules per actor. */
  pending: 100,
  dataBytes: 16 * 1024,
  /** A schedule is at most this far ahead. */
  aheadMs: 366 * 86400_000,
  /** Tries before a schedule whose handler keeps throwing is dropped (about a day at the 5 min cap). */
  attempts: 300,
  /** The wait before the second try; it doubles up to retryMaxMs. */
  retryMs: 5_000,
  retryMaxMs: 5 * 60_000,
  /** Due schedules delivered per wake; the rest go on the next one, at once. */
  batch: 20,
} as const;

/** What delivers one schedule to the app: resolves when onSchedule resolved, throws when it threw. */
export type Deliver = (id: string, data: unknown, info: { attempt: number }) => Promise<unknown>;

export class Schedules {
  readonly #rt: ScheduleRuntime;

  constructor(runtime: ScheduleRuntime) {
    this.#rt = runtime;
    runtime.exec(`CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, at INTEGER, data TEXT)`);
    try {
      // How many times its handler threw.
      runtime.exec(`ALTER TABLE schedules ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0`);
    } catch {
      // Added already.
    }
  }

  #now() {
    return this.#rt.now?.() ?? Date.now();
  }

  /** env.appos.schedule(when, data): runs onSchedule(data) at `at` (ms). Returns the schedule's id. */
  async schedule(at: unknown, data: unknown): Promise<string> {
    if (typeof at !== "number" || !Number.isFinite(at)) throw new Error("schedule(when): a delay in ms or a Date.");
    const now = this.#now();
    const when = Math.max(at, now);
    if (when > now + SCHEDULE_LIMITS.aheadMs) throw new Error("schedule(): at most a year ahead.");
    const text = JSON.stringify(data ?? null);
    if (text.length > SCHEDULE_LIMITS.dataBytes) throw new Error("schedule(): data is over 16 KB.");
    const n = this.#rt.exec(`SELECT count(*) AS n FROM schedules`)[0]!.n as number;
    if (n >= SCHEDULE_LIMITS.pending) throw new Error(`schedule(): at most ${SCHEDULE_LIMITS.pending} pending.`);
    const id = crypto.randomUUID();
    this.#rt.exec(`INSERT INTO schedules (id, at, data) VALUES (?, ?, ?)`, id, when, text);
    await this.arm();
    return id;
  }

  /** env.appos.cancelSchedule(id). */
  async cancel(id: unknown): Promise<boolean> {
    if (typeof id !== "string") return false;
    this.#rt.exec(`DELETE FROM schedules WHERE id = ?`, id);
    await this.arm();
    return true;
  }

  /** Sets the runtime's wake to the earliest pending schedule (or none). */
  async arm(): Promise<void> {
    const next = this.#rt.exec(`SELECT min(at) AS at FROM schedules`)[0]!.at as number | null;
    await this.#rt.setAlarm(next ?? null);
  }

  /**
   * The runtime's wake: delivers what is due, then arms the next wake. `deliver` undefined: the actor can't
   * run right now (no build started); its schedules wait.
   */
  async run(deliver: Deliver | undefined): Promise<void> {
    // Nothing can run them now: they wait for the next request to arm the wake again.
    if (!deliver) return;
    const exec = this.#rt.exec;
    const due = exec(`SELECT id, data, attempts FROM schedules WHERE at <= ? ORDER BY at LIMIT ${SCHEDULE_LIMITS.batch}`, this.#now());
    {
      for (const row of due) {
        const attempt = (row.attempts as number) + 1;
        try {
          await deliver(row.id as string, JSON.parse(row.data as string), { attempt });
          exec(`DELETE FROM schedules WHERE id = ?`, row.id as string);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          if (attempt >= SCHEDULE_LIMITS.attempts) {
            exec(`DELETE FROM schedules WHERE id = ?`, row.id as string);
            this.#rt.log?.("schedule-dropped", { attempts: attempt, message });
          } else {
            const wait = Math.min(SCHEDULE_LIMITS.retryMs * 2 ** (attempt - 1), SCHEDULE_LIMITS.retryMaxMs);
            exec(`UPDATE schedules SET attempts = ?, at = ? WHERE id = ?`, attempt, this.#now() + wait, row.id as string);
            this.#rt.log?.("schedule-error", { attempt, retryInMs: wait, message });
          }
        }
      }
    }
    await this.arm();
  }

  /** Forgets every schedule (the actor was deleted). */
  clear() {
    this.#rt.exec(`DELETE FROM schedules`);
  }
}
