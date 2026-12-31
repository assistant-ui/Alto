import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import type { FileTree } from "./tree";

/** How long an answer that is still missing parts waits for them before it is shown without. */
export const SO_FAR_MS = 700;

/**
 * Waits for every part. `got` hears that there is something to show: once SO_FAR_MS is over, and again with each part
 * that comes after, but the last (the caller has them all then).
 */
export async function asTheyCome(parts: readonly Promise<unknown>[], got?: () => void): Promise<void> {
  let left = parts.length;
  let late = false;
  const timer = got && setTimeout(() => ((late = true), got()), SO_FAR_MS);
  try {
    await Promise.all(parts.map((p) => p.then(() => --left > 0 && late && got?.())));
  } finally {
    clearTimeout(timer);
  }
}

/** The cloud, or one of its stores, that didn't answer is asked again after this long, then after twice that, and so on, this often. */
const AGAIN_MS = 5_000;
const AGAIN_TIMES = 5;

/** Only the subscriber's retries are cancelled. Other pages may still need the same host request. */
export function watchListing<T extends Pick<FileTree, "states" | "namesUnread">>(read: () => Promise<T>, got: (now: T) => void, failed?: (error: unknown) => void) {
  let run = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    run++;
    clearTimeout(timer);
  };
  const refresh = () => {
    stop();
    const mine = run;
    let tries = 0;
    const poll = async () => {
      try {
        while (mine === run) {
          const now = await read();
          if (mine !== run) return;
          const loading = [...now.states.values()].includes("loading");
          // During a retry the previous listing stays until the replacement is complete.
          if (!loading || !tries) got(now);
          if (loading) continue;
          if (mine === run && (now.states.get(CLOUD) === "unreachable" || now.namesUnread) && tries < AGAIN_TIMES) timer = setTimeout(poll, AGAIN_MS * 2 ** tries++);
          return;
        }
      } catch (e) {
        if (mine === run) failed?.(e);
      }
    };
    void poll();
  };
  refresh();
  return { refresh, stop };
}
