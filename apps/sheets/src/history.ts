// The page keeps each person's changes in command order. The file decides whether a replay still applies.
import { errorText } from "alto-ui/error-text";
import { StatewireSendError, type Statewire } from "statewire";
import type { Commands } from "../backend/src/host";
import { addrAfter, asChange, bounds, DEFAULT_WIDTH, inputAfter, movesSince, parseRange, sameCell, type Cell, type Cells, type Changes, type Mend, type Moves, type Range, type Snapshot } from "../shared/sheet";

/**
 * One change, as its command's answer describes it. `n` is the sheet's count of row moves the step's addresses are
 * right for: rows that moved since are followed from there (by the page for cells, by the file for the rest).
 *   cells    each cell changed, as it was and as the change left it (null: empty); replayed cell by cell, and a cell
 *            someone changed since, or whose row is gone or was sorted, is left as it is
 *   sort     where the rows are, the cells the sort changed as they were, and every cell in its rows as it left them;
 *            taken back whole or not at all (a sort undone isn't redone: sort again from the menu)
 *   insert   rows put in before `row` (from 1); taken back only while empty and no formula breaks without
 *            them, and made again by putting those rows back
 *   delete   rows deleted from `row`, with their cells (`gone`) and the formulas that read them (`mend`), which go
 *            back together
 *   width    a column's width before and after; left as it is if someone resized the column since
 */
export type Step =
  | { kind: "cells"; before: Snapshot; after: Snapshot; n: number }
  | { kind: "sort"; range: string; before: Snapshot; rows: Cells; n: number }
  | { kind: "insert"; row: number; count: number; n: number; mend?: Mend }
  | { kind: "delete"; row: number; count: number; gone: Cells; mend: Mend; n: number }
  | { kind: "width"; column: string; before: number; after: number };

type Send = Statewire.CommandsProxy<Commands>;
type Sheet = { cells: Cells; moves: Moves; widths: Record<string, number> };

/** A replay to send: `run` sends its one command and answers the change's step as it is then, and `select` is what it changes, to show. */
type Replay = { run: (commands: Send) => Promise<Step>; select?: Range };

/**
 * How to take `step` back (`back`) or make it again, on the sheet as the page has it; or the sentence why there is
 * nothing to do. The file can still refuse the command: the step then stays where it is.
 */
function replaying(step: Step, back: boolean, sheet: Sheet): Replay | { problem: string } {
  if (step.kind === "width") {
    if ((sheet.widths[step.column] ?? DEFAULT_WIDTH) !== (back ? step.after : step.before)) return { problem: `That column was resized since, so there's nothing of yours to ${back ? "undo" : "redo"} there.` };
    const [from, to] = back ? [step.after, step.before] : [step.before, step.after];
    return { run: (commands) => commands.setWidth(step.column, to, from).then(() => step) };
  }
  const seen = sheet.moves.n;
  if (step.kind === "cells") {
    const since = movesSince(sheet.moves, step.n);
    if (!since) return { problem: "Rows have moved too many times since that change for its cells to be found again." };
    // Each cell where it is now, its formula reading the cells it read; only the ones still as the step left them.
    const follow = (cell: Cell | null | undefined, key: string) => (cell ? { ...cell, input: inputAfter(cell.input, since, key) } : null);
    const changes: Changes = {};
    const applied = { kind: "cells" as const, before: {} as Snapshot, after: {} as Snapshot, n: seen };
    for (const key of Object.keys(step.before)) {
      const at = addrAfter(key, since);
      if (!at) continue;
      const [before, after] = [follow(step.before[key], key), follow(step.after[key], key)];
      if (!sameCell(sheet.cells[at], back ? after : before)) continue;
      changes[at] = asChange(back ? before : after);
      applied.before[at] = before;
      applied.after[at] = after;
    }
    if (!Object.keys(changes).length) return { problem: `Those cells were changed since, or their rows deleted or sorted, so there's nothing of yours to ${back ? "undo" : "redo"} there.` };
    return { run: (commands) => commands.write(changes, back ? applied.after : applied.before, seen).then(() => applied), select: bounds(Object.keys(changes)) };
  }
  if (step.kind === "sort") {
    return { run: (commands) => commands.unsort(step.range, step.before, step.rows, step.n).then((done) => ({ ...step, n: done.moves })), select: parseRange(step.range) };
  }
  // Undoing an insert, or redoing a delete, deletes; the other two put rows in.
  if (step.kind === "insert") {
    if (back) return { run: (commands) => commands.deleteRows(step.row, step.count, step.n, true).then((done) => ({ kind: "insert", row: done.row, count: step.count, mend: done.mend, n: done.moves })) };
    // The rows the undo deleted go back, as deleted rows do (they were empty), and the formulas that read them read
    // them again (`mend`): the delete and this leave no trace, so what was typed in them before the undo is found
    // there again by the steps that follow. Fresh rows put in by a plain insert would be other rows to the file.
    return { run: (commands) => commands.restoreRows(step.row, step.count, {}, step.mend ?? {}, step.n).then((done) => ({ kind: "insert", row: done.row, count: step.count, n: done.moves })) };
  }
  if (back) {
    return {
      run: async (commands) => {
        const done = await commands.restoreRows(step.row, step.count, step.gone, step.mend, step.n);
        // Rows and formula references may have moved between the delete and its undo.
        return { ...step, row: done.row, gone: done.rows, mend: done.mend, n: done.moves };
      },
    };
  }
  return {
    run: async (commands) => {
      const done = await commands.deleteRows(step.row, step.count, step.n, false, step.gone, step.mend);
      return { ...step, row: done.row, gone: done.gone, mend: done.mend, n: done.moves };
    },
  };
}

const UNDO_STEPS = 100;
/** The page as a press needs it, once its turn comes. */
type Page = {
  commands: Send;
  getState: () => Sheet | undefined;
  selectRange: (g: Range) => void;
  setProblem: (problem: string) => void;
  /** A row move was this page's, by its number. */
  own: (n: number) => void;
};
/**
 * One change made here. A press of Undo or Redo is for the change it finds as it is pressed, whatever the file answers
 * to the ones before it: a change that was refused is out of the list, and the presses made for it do nothing.
 *   n        its place: changes made later have a higher one
 *   step     what the file made of it, once it has answered
 *   back     set while the file has it taken back: the latest change there was at that Undo, as one made after it ends its Redo
 *   undone   the same, as it is once every press so far is answered
 *   presses  presses for it that wait for their turn
 */
export type Made = { n: number; step?: Step; back?: number; undone?: number; presses: number };

export function createHistory(redraw: () => void, failed: (e: unknown) => void) {
  /** In the order they were made. */
  let list: Made[] = [];
  let count = 0;
  let turns: Promise<unknown> = Promise.resolve();
  let busy = 0;

  const drop = (made: Made) => void (list = list.filter((other) => other !== made));
  const latest = () => list.at(-1)?.n ?? 0;
  /** What a press now is for. */
  const target = (back: boolean) => (back ? list.findLast((made) => made.undone === undefined) : list.find((made) => made.undone !== undefined && made.undone >= latest()));

  function inTurn(work: () => Promise<unknown> | undefined) {
    busy++;
    turns = turns
      .then(work)
      .catch(failed)
      .finally(() => {
        busy--;
        redraw();
      });
    redraw();
  }

  /**
   * The command is already on its way. Only recording its answer waits for earlier commands. `over`: the change that wrote
   * the same cells just before, from an edit that is still open: the two are one step, or none where the cells are as they were.
   */
  function track(sent: Promise<Step>, over?: Made): Made {
    const made: Made = { n: ++count, presses: 0 };
    list.push(made);
    sent.catch(() => undefined);
    inTurn(() =>
      sent.then(
        (step) => {
          made.step = step;
          const was = over?.step;
          if (over && list.includes(over) && list.indexOf(over) === list.indexOf(made) - 1 && over.undone === undefined && !over.presses && was?.kind === "cells" && step.kind === "cells" && was.n === step.n) {
            drop(over);
            made.step = { ...step, before: was.before };
            if (Object.keys(step.after).every((key) => sameCell(was.before[key], step.after[key]))) drop(made);
          }
          list = list.filter((other) => other.back === undefined || other.back > made.n);
          if (list.length > UNDO_STEPS && list[0]!.step) list.shift();
        },
        (e: unknown) => {
          drop(made);
          throw e;
        },
      ),
    );
    return made;
  }

  function replay(back: boolean, page: Page) {
    const made = target(back);
    if (!made) return;
    const last = count;
    made.undone = back ? last : undefined;
    made.presses++;
    inTurn(async () => {
      try {
        await run(made, back, last, page);
      } finally {
        if (!--made.presses) made.undone = made.back;
      }
    });
  }

  async function run(made: Made, back: boolean, last: number, { commands, getState, selectRange, setProblem, own }: Page) {
    const sheet = getState();
    // The file may have refused it, or a press before this one: then a later change still stands, or an earlier one is still undone.
    const first = list.every((other) => (back ? other.n <= made.n || other.n > last || other.back !== undefined : other.n >= made.n || other.back === undefined));
    if (!made.step || !list.includes(made) || (made.back !== undefined) === back || !first || !sheet) return;
    const plan = replaying(made.step, back, sheet);
    if ("problem" in plan) {
      drop(made);
      setProblem(plan.problem);
      return;
    }
    if (plan.select) selectRange(plan.select);
    try {
      const next = await plan.run(commands);
      if (next.kind !== "cells" && next.kind !== "width") own(next.n);
      // A sort undone isn't redone.
      if (next.kind === "sort") drop(made);
      else [made.step, made.back] = [next, back ? last : undefined];
    } catch (e) {
      const code = e instanceof StatewireSendError && e.failure.fate === "rejected" ? e.failure.code : undefined;
      // It stays for a fresh press.
      if (made.step.kind === "cells" || (code !== "changed" && code !== "moved")) throw e;
      drop(made);
      setProblem(`${errorText(e)} That step is off your ${back ? "undo" : "redo"} list; the ones before it are still there.`);
    }
  }

  return {
    track,
    replay,
    get canUndo() {
      return busy > 0 || !!target(true);
    },
    get canRedo() {
      return busy > 0 || !!target(false);
    },
  };
}
