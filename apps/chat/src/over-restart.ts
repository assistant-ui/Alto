// Where the person is, over the one restart that their first yes to the microphone takes (alto-ui/dictate): Alto keeps
// nothing of the page for it. Only what Chat has nowhere else, in this tab alone, and taken back once.
import type { Picked } from "./pick";

export interface Place {
  /** The computer a new conversation is to run on, and what was picked there. */
  host?: string;
  pick?: Picked;
  /** The conversation of an agent that is open. What stands in its box is kept apart (mine.ts). */
  watched?: { host: string; thread: string };
}
const KEY = "over-restart";

function taken(): Place {
  try {
    const was = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return was ? (JSON.parse(was) as Place) : {};
  } catch {
    return {};
  }
}
const was = taken();

/** The page starts again at once: `at` is there then. */
export function restartsAt(at: Place): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(at));
  } catch {
    // Full, or not allowed: it starts as new.
  }
}

/** One of these as it was before the restart, for the first who asks. */
export function keptOver<K extends keyof Place>(what: K): Place[K] {
  const had = was[what];
  delete was[what];
  return had;
}
