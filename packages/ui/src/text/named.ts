// One way to list names in a message, and to say which of several something failed for.
import { errorText } from "./error-text";
import { showMarks } from "./hidden-marks";

/** Names in a message: three at most, then how many more. */
export const named = (names: string[]) => showMarks(names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** The person said no to Alto's question (the CloudError of the SDK, or of the shell). */
export const cancelled = (e: unknown) => e instanceof Error && (e as Error & { code?: unknown }).code === "cancelled";

/**
 * Does it to each in turn, and once all have been tried throws the first failure, with the names of what failed, also of one alone: a no to Alto's question only where nothing failed.
 * `left` is told what wasn't done, where the others were.
 */
export async function each<T>(all: T[], nameOf: (one: T) => string, work: (one: T) => Promise<unknown> | undefined, left?: (undone: T[]) => void) {
  const undone: T[] = [];
  const names: string[] = [];
  const failed: unknown[] = [];
  for (const one of all) await work(one)?.catch((e: unknown) => (undone.push(one), failed.push(e), cancelled(e) || names.push(nameOf(one) || "an item")));
  if (undone.length && undone.length < all.length) left?.(undone);
  const first = failed.find((e) => !cancelled(e)) ?? failed[0];
  if (names.length) throw new Error(`Failed for: ${named(names)}. ${errorText(first)}`);
  if (failed.length) throw first;
}
