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
  /** Logs a reason an app may have written: its onUpgrade's error, or its box's last lines. */
  scheduleError: (id: string, line: string) => void;
}) {
  const next = new Map<string, number>();
  const waking = new Map<string, Promise<void>>();
  const waiting = new Map<string, { why: string; tries: number }>();
  let timer: NodeJS.Timeout | undefined;
  let on = false;

  /** Wakes the files that are due, the longest due first, and sets the timer for the one after them. */
  function tick() {
    clearTimeout(timer);
    if (!on) return;
    for (const [id, at] of [...next].sort((a, b) => a[1] - b[1])) {
      // The wake that ends next looks again.
      if (waking.size >= o.atOnce) return;
      if (waking.has(id)) continue;
      const wait = at - o.now();
      if (wait > 0) return void (timer = setTimeout(tick, Math.min(wait, CHECK_MS)).unref());
      next.delete(id);
      waking.set(
        id,
        Promise.resolve(id).then(wake).finally(() => {
          waking.delete(id);
          tick();
        }),
      );
    }
  }

  async function wake(id: string) {
    const failed = await o.wake(id).catch((e: unknown): NotWoken => ({ why: String(e), busy: false }));
    if (!failed || !on) return void waiting.delete(id);
    const before = waiting.get(id);
    const tries = (before?.tries ?? 0) + (failed.busy ? 0 : 1);
    waiting.set(id, { why: failed.why, tries });
    next.set(id, o.now() + (failed.busy ? BUSY_MS : Math.min(SCHEDULE_LIMITS.retryMs * 2 ** (tries - 1), SCHEDULE_LIMITS.retryMaxMs)));
    // Once for each reason, however often it is tried again.
    if (failed.why === before?.why) return;
    const line = `its due schedules wait: ${failed.why}`;
    if (failed.busy) o.log(`${id}: ${line}`);
    else o.scheduleError(id, line);
  }

  return {
    /** Wakes `id` at `at`, in place of any earlier time; null: not at all. */
    set(id: string, at: number | null) {
      if (at === null) next.delete(id);
      else next.set(id, at);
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
      await Promise.all(waking.values());
    },
  };
}
