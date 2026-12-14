// A board from before appOS moved its file to a host. Draw used to make a board for a file on this device itself and
// keep its id in localStorage; now the file is a board of its own (its LiveWorker), empty at first. The strokes of the
// board kept here go into the file's, then the id leaves here. localStorage is only a cache (Safari wipes it at every
// quit): once it is gone, the old board is still among the person's files.
import type { Stroke } from "./board";

/** About the most bytes one request carries: a file takes at most 1 MB in one. */
const BATCH_BYTES = 256 * 1024;

/** `strokes` in batches, each within what one request carries. */
export function batches(strokes: readonly Stroke[]): Stroke[][] {
  const all: Stroke[][] = [];
  let batch: Stroke[] = [];
  let bytes = 0;
  for (const s of strokes) {
    const size = JSON.stringify(s).length + 1;
    if (batch.length && bytes + size > BATCH_BYTES) {
      all.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(s);
    bytes += size;
  }
  if (batch.length) all.push(batch);
  return all;
}

/**
 * Moves the kept board's strokes into the file's board: those it doesn't have yet, a batch at a time. A move cut short
 * finishes on the next open: the file then holds only strokes of the kept board, and the rest go in. A file with any
 * other stroke (drawn on since) is left as it is. True once the file holds every kept stroke, so the id here can go.
 */
export async function moveBoard(
  page: (from: number) => Promise<{ strokes: Stroke[]; next?: number }>,
  has: readonly Stroke[],
  takeIn: (strokes: Stroke[]) => Promise<unknown>,
): Promise<boolean> {
  const kept: Stroke[] = [];
  for (let from: number | undefined = 0; from !== undefined; ) {
    const got = await page(from);
    kept.push(...got.strokes);
    from = got.next;
  }
  const ids = new Set(kept.map((s) => s.id));
  if (has.some((s) => !ids.has(s.id))) return false;
  const there = new Set(has.map((s) => s.id));
  for (const batch of batches(kept.filter((s) => !there.has(s.id)))) await takeIn(batch);
  return true;
}
