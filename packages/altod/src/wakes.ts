// When files next have a schedule due, and the one timer that wakes them for it. The schedules are each file's own, in
// its host.sqlite (the kit's Schedules, files.ts), and altod reads the next one's time from there at start. So nothing
// here is on disk, and no second record can disagree with the file's.
import { SCHEDULE_LIMITS } from "./kit.ts";

/** The longest wait before the clock is read again: a timer stands still while the computer sleeps, and one set for more than 24 days fires at once. */
const CHECK_MS = 10_000;
/** How soon a file that found every box slot in use is tried again. */
const BUSY_MS = 5_000;

/** Why a file's due schedules couldn't run. They stay due, and none counts it as a try. */
export interface NotWoken {
  why: string;
  /** Every box slot is in use. */
  busy: boolean;
}

export function createWakes(o: {
  now: () => number;
  /** The most files woken at once: many due together mustn't start every box together. */
  atOnce: number;
  /** Runs a file's due schedules. */
  wake: (id: string) => Promise<NotWoken | undefined>;
  log: (line: string) => void;
  /** Logs a reason an app may have written: its onUpgrade's error, or why its module doesn't load. */
  scheduleError: (id: string, line: string) => void;
}) {
  // A file is due (in `next`), being woken (in `waking`, never in `next`) or neither, when nothing of it is due. Beside
  // that its last wake failed or it didn't (`failing`), and what is due says nothing of that: a failure ends only when a
  // wake succeeds, the box starts (started) or the file is deleted (gone). What is asked for during a wake waits in
  // `asked` for its end (after), so a file is never woken twice at once.
  const next = new Map<string, number>();
  /** `asked`: what was asked for since that wake began: a new time, "none" when nothing is due any more, or "gone". */
  const waking = new Map<string, { asked?: number | "none" | "gone"; ended: Promise<void> }>();
  /** Why, how many tries in a row failed, and when the next may come. */
  const failing = new Map<string, { why: string; tries: number; until: number }>();
  let timer: NodeJS.Timeout | undefined;
  let on = false;

  /** Wakes the files that are due, the longest due first, and sets the timer for the one after them. */
  function tick() {
    clearTimeout(timer);
    if (!on) return;
    // Keep the requested time in `next` so starting the box can lift just the retry delay.
    const queue = Array.from(next, ([id, at]) => ({
      id,
      at,
      due: Math.max(at, failing.get(id)?.until ?? 0),
    }));
    for (const { id, at, due } of queue.sort((a, b) => a.due - b.due)) {
      // The wake that ends next looks again.
      if (waking.size >= o.atOnce) return;
      if (waking.has(id)) continue;
      const wait = due - o.now();
      if (wait > 0) return void (timer = setTimeout(tick, Math.min(wait, CHECK_MS)).unref());
      next.delete(id);
      const ended = Promise.resolve(id)
        .then(o.wake)
        .catch((e: unknown): NotWoken => ({ why: String(e), busy: false }))
        .then((failed) => {
          const { asked } = waking.get(id)!;
          waking.delete(id);
          if (on) after(id, at, failed, asked);
          tick();
        });
      waking.set(id, { ended });
    }
  }

  /** When a file wakes next, now that its wake ended: a failed one is tried again later each time, never before the time asked for since. */
  function after(
    id: string,
    at: number,
    failed: NotWoken | undefined,
    asked: number | "none" | "gone" | undefined,
  ) {
    if (!failed || asked === "gone") {
      failing.delete(id);
      if (typeof asked === "number") next.set(id, asked);
      return;
    }
    const before = failing.get(id);
    const tries = before?.tries ?? 0;
    // Once for each reason, however often it is tried again.
    if (failed.why !== before?.why) {
      const line = `its due schedules wait: ${failed.why}`;
      if (failed.busy) o.log(`${id}: ${line}`);
      else o.scheduleError(id, line);
    }
    const until =
      o.now() +
      (failed.busy
        ? BUSY_MS
        : Math.min(SCHEDULE_LIMITS.retryMs * 2 ** tries, SCHEDULE_LIMITS.retryMaxMs));
    failing.set(id, { why: failed.why, tries: failed.busy ? tries : tries + 1, until });
    if (asked !== "none") next.set(id, asked ?? at);
  }

  return {
    /**
     * Wakes `id` at `at`, in place of any earlier time, but one whose wakes fail no sooner than its next try; null:
     * nothing of it is due.
     */
    set(id: string, at: number | null) {
      const running = waking.get(id);
      if (running) {
        if (running.asked !== "gone") running.asked = at ?? "none";
        return;
      }
      if (at === null) next.delete(id);
      else next.set(id, at);
      tick();
    },
    /** `id`'s box started, for a call say: if its wakes failed, what kept it from starting is over, and what is due wakes it now. */
    started(id: string) {
      if (waking.has(id) || !failing.delete(id) || !next.has(id)) return;
      tick();
    },
    /** `id` was deleted: nothing of it is kept, and it isn't woken again. */
    gone(id: string) {
      const running = waking.get(id);
      if (running) running.asked = "gone";
      failing.delete(id);
      next.delete(id);
      tick();
    },
    start() {
      on = true;
      tick();
    },
    /** Wakes no more files. Resolves once the ones being woken have ended. */
    async stop() {
      on = false;
      clearTimeout(timer);
      await Promise.all([...waking.values()].map((w) => w.ended));
    },
  };
}
