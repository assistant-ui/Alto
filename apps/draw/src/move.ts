// A board from before Alto moved its file to a host. Draw used to make a board for a file on this device itself and
// keep its id in localStorage; now the file is a board of its own (its LiveWorker), empty at first. The strokes of the
// board kept here go into the file's, then the id leaves here. localStorage is only a cache (Safari wipes it at every
// quit): once it is gone, the old board is still among the person's files.
import { alto, CloudError } from "@alto-os/sdk";
import type { MoveIn, MoveWords } from "alto-ui/move-in";
import type { Stroke } from "../shared/board";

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

/** The board kept for this file, by its id and the localStorage key that has it. */
export type OldBoard = { key: string; id: string };

/**
 * How it moves into the file `to` (alto-ui/move-in): the strokes the file doesn't have yet, a batch at a time. Once the
 * file holds every one, or the kept board is gone, its id here can go.
 */
export function moveOf({ key, id }: OldBoard, to: string, board: () => readonly Stroke[], takeIn: (strokes: Stroke[]) => Promise<unknown>): MoveIn {
  let strokes: Promise<Stroke[] | undefined> | undefined;
  const all = async () => {
    try {
      const old = await alto.liveWorkers.open(id);
      const found: Stroke[] = [];
      for (let from: number | undefined = 0; from !== undefined; ) {
        const got: { strokes: Stroke[]; next?: number } = await old.call("strokes", from);
        found.push(...got.strokes);
        from = got.next;
      }
      return found;
    } catch (e) {
      if (!(e instanceof CloudError) || !["no-actor", "not-member"].includes(e.code)) throw e;
      localStorage.removeItem(key);
    }
  };
  return {
    key,
    to,
    async read() {
      const found = await (strokes ??= all());
      return found && { parts: found.map((s) => ({ id: s.id, what: s })) };
    },
    empty: () => !board().length,
    there: (stroke) => board().find((s) => s.id === stroke),
    whole: true,
    next: (left) => left.slice(0, batches(left.map((p) => p.what as Stroke))[0]!.length),
    add: (parts) => takeIn(parts.map((p) => p.what as Stroke)),
    drop: () => localStorage.removeItem(key),
  };
}

const strokesIn = (n: number) => `${n} ${n === 1 ? "stroke" : "strokes"}`;
export const MOVE_WORDS: MoveWords = {
  moving: "Moving this file's older board in…",
  parts: strokesIn,
  older: {
    stay: (n) => `${strokesIn(n)} of this file's older board ${n === 1 ? "isn't" : "aren't"} in it yet`,
    may: (n) => (n ? `${strokesIn(n)} may still be only in this file's older board` : "This file's older board may not all be in it yet"),
    safe: "The older board keeps them.",
  },
  file: "this board",
  elsewhere: { text: "Part of this file's older board went into another board", detail: "To finish, open that one in this browser." },
};
