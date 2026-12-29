// A person's own changes, to undo and redo: what a step keeps, and the one command that takes it back or makes it
// again. No page state in here (main.tsx keeps the two lists); the file decides whether a step can be replayed, in
// the same step as it replays it, so nothing is checked here that could be stale by the time the command arrives.
import type { Statewire } from "statewire";
import type { Commands } from "../backend/src/host";
import { addrAfter, asChange, bounds, inputAfter, movesSince, parseRange, sameCell, type Cell, type Cells, type Changes, type Mend, type Moves, type Range, type Snapshot } from "../shared/sheet";

/**
 * One change, as its command's answer describes it. `n` is the sheet's count of row moves the step's addresses are
 * right for: rows that moved since are followed from there (by the page for cells, by the file for the rest).
 *   cells    each cell changed, as it was and as the change left it (null: empty); replayed cell by cell, and a cell
 *            someone changed since, or whose row is gone or was sorted, is left as it is
 *   sort     where the rows are, the cells the sort changed as they were, and every cell in its rows as it left them;
 *            taken back whole or not at all (a sort undone isn't redone: sort again from the menu)
 *   insert   rows put in before `row` (from 1); taken back only while they are empty
 *   delete   rows deleted from `row`, with their cells (`gone`) and the formulas that read them (`mend`), which go
 *            back together
 */
export type Step =
  | { kind: "cells"; before: Snapshot; after: Snapshot; n: number }
  | { kind: "sort"; range: string; before: Snapshot; rows: Cells; n: number }
  | { kind: "insert"; row: number; count: number; n: number }
  | { kind: "delete"; row: number; count: number; gone: Cells; mend: Mend; n: number };

type Send = Statewire.CommandsProxy<Commands>;

/** A replay to send: `run` sends its one command and answers the step for the other list (none: a sort undone), and `select` is what it changes, to show. */
export type Replay = { run: (commands: Send) => Promise<Step | undefined>; select?: Range };

/**
 * How to take `step` back (`back`) or make it again, on the sheet as the page has it; or the sentence why there is
 * nothing to do. The file can still refuse the command: the step then stays where it is.
 */
export function replaying(step: Step, back: boolean, sheet: { cells: Cells; moves: Moves }): Replay | { problem: string } {
  const seen = sheet.moves.n;
  if (step.kind === "cells") {
    const since = movesSince(sheet.moves, step.n);
    if (!since) return { problem: "Rows have moved too many times since that change for its cells to be found again." };
    // Each cell where it is now, its formula reading the cells it read; only the ones still as the step left them.
    const follow = (cell: Cell | null | undefined) => (cell ? { ...cell, input: inputAfter(cell.input, since) } : null);
    const changes: Changes = {};
    const applied = { kind: "cells" as const, before: {} as Snapshot, after: {} as Snapshot, n: seen };
    for (const key of Object.keys(step.before)) {
      const at = addrAfter(key, since);
      if (!at) continue;
      const [before, after] = [follow(step.before[key]), follow(step.after[key])];
      if (!sameCell(sheet.cells[at], back ? after : before)) continue;
      changes[at] = asChange(back ? before : after);
      applied.before[at] = before;
      applied.after[at] = after;
    }
    if (!Object.keys(changes).length) return { problem: `Those cells were changed since, or their rows deleted or sorted, so there's nothing of yours to ${back ? "undo" : "redo"} there.` };
    return { run: (commands) => commands.write(changes, back ? applied.after : applied.before, seen).then(() => applied), select: bounds(Object.keys(changes)) };
  }
  if (step.kind === "sort") {
    return { run: (commands) => commands.unsort(step.range, step.before, step.rows, step.n).then(() => undefined), select: parseRange(step.range) };
  }
  // Undoing an insert, or redoing a delete, deletes; the other two put rows in.
  if (step.kind === "insert") {
    if (back) return { run: (commands) => commands.deleteRows(step.row, step.count, step.n, true).then((done) => ({ kind: "insert", row: done.row, count: step.count, n: done.moves })) };
    return { run: (commands) => commands.insertRows(step.row, step.count, step.n).then((done) => ({ kind: "insert", row: done.row, count: step.count, n: done.moves })) };
  }
  if (back) {
    return {
      run: async (commands) => {
        const done = await commands.restoreRows(step.row, step.count, step.gone, step.mend, step.n);
        // Rows and formula references may have moved between the delete and its undo.
        return { ...step, row: done.row, gone: done.rows, n: done.moves };
      },
    };
  }
  return {
    run: async (commands) => {
      const done = await commands.deleteRows(step.row, step.count, step.n, false, step.gone);
      return { ...step, row: done.row, gone: done.gone, mend: done.mend, n: done.moves };
    },
  };
}
