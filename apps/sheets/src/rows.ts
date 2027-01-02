import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import type { Statewire } from "statewire";
import type { Commands } from "../backend/src/host";
import { colName, MAX_ROWS, movesSince, pointAfter, rangeAfter, rangeText, rowAfter, type Moves, type Range } from "../shared/sheet";
import type { Step } from "./history";

const ROWS_WAIT = 5000;
export const GONE = "The rows you picked were deleted or moved apart meanwhile, so what you did last wasn't done.";
export const PICK_AGAIN = `${GONE} Click a cell, or press Escape to go on here.`;
export const OTHER_CELL = "This isn't the cell you typed that for, so it wasn't saved. Copy your text, then press Escape.";
export const NOT_ALL = "Not everything you did while your rows were on their way could be done. Look at the cell before you go on.";
type RowStep = Exclude<Step, { kind: "cells" | "width" }>;
/**
 * Rows on their way. `col`: where the selection goes on the rows put in or deleted; without it, it stays where it is.
 * `next`: the rows another change waits to be made on, as they were at `n` row moves.
 */
type Move = { col?: number; done?: RowStep; timer?: ReturnType<typeof setTimeout>; next?: { rows: Range; n: number } };
type Grid<Action> = {
  moves: Moves;
  commands: Statewire.CommandsProxy<Commands>;
  selectRange: (g: Range) => void;
  setProblem: (problem: string) => void;
  redraw: () => void;
  composing: () => boolean;
  handle: (action: Action) => void;
  /** What waited isn't done; this was the last of it. */
  lost: (action: Action) => void;
  focus: () => void;
  /** A row move was this page's, by its number. */
  own: (n: number) => void;
};

export function useRowMoves<Action>({ moves, commands, selectRange, setProblem, redraw, composing, handle, lost, focus, own }: Grid<Action>) {
  const moving = useRef<Move>(undefined);
  /** One the file hasn't answered in time, and still may: another waits for it, or both would be made. */
  const late = useRef<Move>(undefined);
  const drawn = useRef(moves);
  const waitlist = useRef<Action[]>([]);
  const handling = useRef(false);
  const placed = useRef(false);
  const dropped = useRef(false);

  const waits = () => !handling.current && (!!moving.current || waitlist.current.length > 0);
  /** `another`: it moves rows itself. `rows`: it is for just these, wherever they are by then. */
  function hold(action: Action, another = false, rows?: Range) {
    if (another && late.current && !waits()) wait(Object.assign(late.current, { col: undefined }));
    if (!waits()) return false;
    if (rows && moving.current && !waitlist.current.length) moving.current.next = { rows, n: drawn.current.n };
    waitlist.current.push(action);
    return true;
  }

  function wait(held: Move) {
    moving.current = held;
    late.current = undefined;
    held.timer = setTimeout(() => {
      moving.current = undefined;
      late.current = held;
      held.next = undefined;
      if (drop()) setProblem(`The file hasn't answered for ${ROWS_WAIT / 1000} seconds, so what you did after moving the rows wasn't done. Do it again once the rows have moved.`);
      redraw();
    }, ROWS_WAIT);
  }

  /** What was waiting isn't done. Whether there was any. */
  function drop(): boolean {
    const [action] = waitlist.current.splice(0).slice(-1);
    if (action) lost(action);
    return !!action;
  }

  /** The same, for this reason. */
  function forget(problem: string) {
    drop();
    setProblem(problem);
  }

  /** A command that moves rows, already on its way: what is done in the grid waits until they are here. */
  function sent(command: Promise<RowStep>, col?: number): Promise<RowStep> {
    const held: Move = { col };
    wait(held);

    function answered() {
      clearTimeout(held.timer);
      if (late.current === held) late.current = undefined;
    }

    function landed(step: RowStep) {
      own(step.n);
      answered();
      if (moving.current === held) {
        held.done = step;
        placeMove();
      }
      return step;
    }

    function refused(e: unknown): never {
      answered();
      if (moving.current === held) {
        moving.current = undefined;
        dropped.current = drop();
      }
      redraw();
      throw e;
    }

    return command.then(landed, refused);
  }

  const sendRows = (at: number, count: number, col: number) =>
    sent(
      count > 0
        ? commands.insertRows(at + 1, count, moves.n).then((done) => ({ kind: "insert", row: done.row, count, n: done.moves }))
        : commands.deleteRows(at + 1, -count, moves.n).then((done) => ({ kind: "delete", row: done.row, count: -count, gone: done.gone, mend: done.mend, n: done.moves })),
      col,
    );

  const sendSort = (g: Range, col: number, descending: boolean) =>
    sent(commands.sort(rangeText(g), colName(col), descending, moves.n).then((done) => ({ kind: "sort", range: done.range, before: done.before, rows: done.rows, n: done.moves })));

  // The command answer and the draw that follows the new rows can arrive in either order.
  useLayoutEffect(() => {
    drawn.current = moves;
    placeMove();
  }, [moves.n]);

  function placeMove() {
    const held = moving.current;
    if (!held?.done || drawn.current.n < held.done.n) return;
    moving.current = undefined;
    const { col, done, next } = held;
    if (col === undefined || done.kind === "sort") {
      // The selection has moved along with its rows, as somebody else's moves take it: what is next is done to them.
      const since = next && movesSince(drawn.current, next.n);
      if (next && !(since && rangeAfter(next.rows, since))) forget(GONE);
    } else {
      const since = movesSince(drawn.current, done.n) ?? [];
      const top = done.kind === "insert" ? rowAfter(done.row - 1, since) : pointAfter(done.row - 1, since);
      if (top !== undefined) {
        const r = Math.min(top, MAX_ROWS - 1);
        selectRange({ r1: r, c1: col, r2: done.kind === "insert" ? Math.min(r + done.count - 1, MAX_ROWS - 1) : r, c2: col });
      }
    }
    placed.current = true;
    redraw();
  }

  // Draw each action before taking the next, all before the browser can deliver fresh input to a half-replayed edit. A
  // composition under way waits until it ends where an edit is open: its field would change under it.
  useLayoutEffect(() => {
    if (placed.current) {
      placed.current = false;
      return waitlist.current.length ? redraw() : undefined;
    }
    if (!waitlist.current.length || moving.current) return;
    let current = true;
    queueMicrotask(() => {
      if (!current || composing() || moving.current || !waitlist.current.length) return;
      flushSync(() => {
        handling.current = true;
        try {
          handle(waitlist.current.shift()!);
        } finally {
          handling.current = false;
        }
        if (!waitlist.current.length && !moving.current) focus();
        redraw();
      });
    });
    return () => {
      current = false;
    };
  });

  return { waits, hold, last: () => waitlist.current.at(-1), forget, sendRows, sendSort, dropped };
}
