import { setTimeout as sleep } from "node:timers/promises";

/** Work on a file that no call may run beside: its folders are copied, put back or given up. */
export type Alone = ReturnType<typeof createAlone>;

/** `callMs`: how long calls that already run get to answer before such work begins, as at any switch of builds. */
export function createAlone(callMs: number) {
  const held = new Map<string, Promise<unknown>>();
  const calls = new Map<string, number>();
  /** Until nothing works on `id` alone just now. By the time its caller goes on, something may again. */
  async function free(id: string) {
    while (held.has(id)) await held.get(id);
  }
  return {
    free,
    held: (id: string) => held.has(id),
    /** Runs `work` once the calls to `id` have answered (an answer that streams counts as answered at its headers), and holds new ones until it ends. `cut`: without waiting for them. */
    async run<T>(id: string, work: () => Promise<T>, cut = false): Promise<T> {
      // Looked at here, not by free: with a call between the last look and held.set, everyone who waits would go on at once.
      while (held.has(id)) await held.get(id);
      const ended = (async () => {
        for (const until = performance.now() + callMs; !cut && calls.has(id) && performance.now() < until; ) await sleep(50);
        return work();
      })().finally(() => held.delete(id));
      held.set(id, ended.catch(() => {}));
      return ended;
    },
    /** A call to `id`, counted until it answers. */
    async call<T>(id: string, work: () => Promise<T>): Promise<T> {
      // As in run: no await between the last look and the count.
      while (held.has(id)) await held.get(id);
      calls.set(id, (calls.get(id) ?? 0) + 1);
      try {
        return await work();
      } finally {
        const left = calls.get(id)! - 1;
        if (left) calls.set(id, left);
        else calls.delete(id);
      }
    },
  };
}
