// Sheets' page: the file's sheet, live for everyone on the file. The cells and the commands are the file's Statewire
// host's (backend/src/host.ts), over cloudTransport; what the formulas compute is shared/sheet.ts's, the same
// module the LiveWorker answers agents with. A change shows at once (the optimistic fold below runs the host's own
// rule on the page's copy) and goes to the file a cell at a time, so people editing other cells keep theirs.
//
// The grid draws only the rows in view. Mouse and keys as in any spreadsheet: click, drag or Shift for a range;
// arrows, Tab and Enter to move; type or Enter to edit; Delete empties; ⌘Z and ⌘⇧Z undo and redo this person's own
// changes (history.ts: a cell someone changed since is left as they left it). One text field holds the grid's focus: it
// sits unseen on the active cell and becomes its editor as soon as text comes, so text that no key press brings
// (dictation, the emoji picker, an input method, a dead key's accent) goes into the cell too. Copy and paste are tab-separated text, what Google
// Sheets and Excel put on the clipboard; a copy from this page pastes its formulas, their references moved.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import {
  DeleteRowIcon,
  Download01Icon,
  InsertRowDownIcon,
  InsertRowUpIcon,
  Redo02Icon,
  RowInsertIcon,
  SlidersHorizontalIcon,
  SortByDown02Icon,
  TextBoldIcon,
  Undo02Icon,
  Upload01Icon,
} from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { FileBar } from "alto-ui/file-bar";
import { useHere } from "alto-ui/here";
import { commitFirst, composing, escapes, shortcutKey } from "alto-ui/keys";
import { cx, Icon, IconButton, Item, Menu, Toasts, useNarrow, Waiting } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createRoot } from "react-dom/client";
import { StatewireSendError, useStatewire, type Statewire } from "statewire";
import { openAppFile } from "../../shared/open-file";
import type { Commands, State } from "../backend/src/host";
import {
  addr,
  addrAfter,
  applyChanges,
  asChange,
  checkChanges,
  clearing,
  clearingRange,
  colName,
  DEFAULT_WIDTH,
  display,
  calculator,
  MAX_COLS,
  MAX_ROWS,
  MAX_WIDTH,
  merged,
  MIN_WIDTH,
  movesSince,
  movingRows,
  parseAddr,
  parseRange,
  pointAfter,
  rangeAfter,
  rangeText,
  Refused,
  rowAfter,
  sameCell,
  SheetError,
  shift,
  sortArea,
  sorting,
  span,
  used,
  writing,
  type Cell,
  type Cells,
  type Change,
  type Changes,
  type Format,
  type Moves,
  type Plan,
  type Range,
  type Snapshot,
  type Values,
} from "../shared/sheet";
import { asInput, asText, formatRows, parseRows } from "./csv";
import { replaying, type Step } from "./history";
import { TryPanel, useTrying } from "./try";

/** A row's height, the column letters' row, and the row numbers' column, in CSS pixels. */
const ROW_H = 28;
const HEAD_H = 28;
const HEAD_W = 48;
/** Rows drawn past the ones in view, each way, so a quick scroll doesn't show them missing. */
const OVERSCAN = 8;
/** This person's changes kept to undo. */
const UNDO_STEPS = 100;
/** The biggest CSV file an import reads. */
const MAX_FILE_BYTES = 5_000_000;
const NONE: Cells = {};
const NO_MOVES: Moves = { n: 0, last: [] };

const FORMAT_SHORT: Record<Format | "auto", string> = { auto: "123", number: "0.00", percent: "%", currency: "$" };
const FORMAT_NAMES: [Format | "auto", string, string][] = [
  ["auto", "Automatic", "as typed"],
  ["number", "Number", "1,234.56"],
  ["percent", "Percent", "12.34%"],
  ["currency", "Currency", "$1,234.56"],
];

type Pos = { r: number; c: number };
type Outcome = { accepted: boolean };
type UndoPress = Outcome & { cancel: boolean; cancelled?: boolean };
/** A key as the grid's key handling reads it: a real one, or one held while rows were on their way. */
type Key = { key: string; code: string; keyCode: number; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; preventDefault: () => void };
/**
 * One thing done in the grid while this page's own rows were on their way, to be done once they are here. A cell is
 * named as the page showed it then (`n`: the count of row moves it had), and found again from there.
 */
type Waiting =
  | { do: "key"; key: Key }
  | { do: "text"; text: string }
  | { do: "press"; p: Pos; shift: boolean; n: number }
  | { do: "tap"; p: Pos; n: number }
  | { do: "edit" }
  | { do: "header"; at: { r?: number; c?: number }; shift: boolean; n: number }
  | { do: "goto"; g: Range; n: number }
  | { do: "rows"; where: "above" | "below" | "delete" }
  | { do: "sort"; descending: boolean }
  | { do: "format"; change: Change }
  | { do: "replay"; back: boolean };
/** How long the grid waits for the file to answer a row move before it gives up on what was done meanwhile, in milliseconds. */
const ROWS_WAIT = 5000;
/**
 * Compare against the input at focus time, since another editor can change the cell while it's open. `pointing` is the
 * reference a click put into a formula being typed (at `at`, `length` long, from `anchor` to the cells `g`): a drag
 * or another click changes it; once something is typed, the next click adds another.
 */
type Editing = {
  key: string;
  /** The sheet's row moves when `key` was right: rows moved since move the edit with them. */
  seen: number;
  initial: string;
  text: string;
  arrows: boolean;
  from: "cell" | "bar";
  /** What the cell showed was typed over, if only with the same: that counts in a cell whose number is being tried (writes). */
  typed?: boolean;
  pointing?: { at: number; length: number; anchor: Pos; g: Range };
};
/** What this page put on the clipboard last, to paste as cells (formulas, bold, format) rather than as text. */
type Copied = { id: string; g: Range; cells: (Cell | undefined)[][]; cut: boolean };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const COPY_ID = "application/x-alto-sheets-copy";

function* each(g: Range): Generator<Pos> {
  for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) yield { r, c };
}

/**
 * Whole rows or columns cut down to the cells in use: bold on all of column B is bold on its used rows, not a
 * thousand empty cells.
 */
function inUse(g: Range, cells: Cells): Range {
  const u = used(cells) ?? { r1: 0, c1: 0, r2: 0, c2: 0 };
  const allRows = g.r1 === 0 && g.r2 === MAX_ROWS - 1;
  const allCols = g.c1 === 0 && g.c2 === MAX_COLS - 1;
  return { r1: g.r1, c1: g.c1, r2: allRows ? Math.max(g.r1, Math.min(g.r2, u.r2)) : g.r2, c2: allCols ? Math.max(g.c1, Math.min(g.c2, u.c2)) : g.c2 };
}

/** The page's copy of a command's change, made the moment it's sent, by the host's own rules (sheet.ts). */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "setWidth") {
    const [column, width] = command.params;
    if (Number.isFinite(width)) draft.widths[String(column).toUpperCase()] = Math.round(clamp(width, MIN_WIDTH, MAX_WIDTH));
    return;
  }
  // Only changes of cells are shown before the file answers, by the same plan as the host makes (sheet.ts). Rows move
  // when the file has moved them: the count of row moves on this page is then always one the file had, so a change
  // sent right behind the page's own insert names a count that means the same to the file, whoever's move reached it
  // first. (A count that included the page's own unanswered move meant somebody else's move to the file.)
  let plan: Plan;
  try {
    if (command.method === "write") plan = writing(draft, ...command.params);
    else if (command.method === "clear") plan = clearingRange(draft, ...command.params);
    else return;
  } catch (e) {
    // The file will refuse it with the same sentence.
    if (e instanceof Refused) return;
    throw e;
  }
  applyChanges(draft.cells, plan.changes);
}

/**
 * The rows in view: each cell's text as it shows, a number to the right, an error in red with why in the footer; the row
 * numbers of the selected rows (`on`, first and last) lit.
 */
const Rows = memo(function Rows({ first, last, cells, values, on }: { first: number; last: number; cells: Cells; values: Values; on: [number, number] }) {
  const rows = [];
  for (let r = first; r <= last; r++) {
    const tds = [];
    for (let c = 0; c < MAX_COLS; c++) {
      const key = addr(r, c);
      const cell = cells[key];
      if (!cell) {
        tds.push(<td key={c} />);
        continue;
      }
      const v = values(key);
      const error = v instanceof SheetError;
      tds.push(
        <td
          key={c}
          className={cx(typeof v === "number" && "num", (typeof v === "boolean" || error) && "mid", cell.bold && "bold", error && "err")}
          aria-description={error ? v.message : undefined}
        >
          {display(cell, v)}
        </td>,
      );
    }
    rows.push(
      <tr key={r} data-r={r}>
        <th scope="row" className={cx(r >= on[0] && r <= on[1] && "on")}>
          {r + 1}
        </th>
        {tds}
      </tr>,
    );
  }
  return (
    <tbody>
      {first > 0 && <tr aria-hidden style={{ height: first * ROW_H }} />}
      {rows}
      {last < MAX_ROWS - 1 && <tr aria-hidden style={{ height: (MAX_ROWS - 1 - last) * ROW_H }} />}
    </tbody>
  );
});

function Sheet({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, getState, commands, connection, outbox, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const cells = state?.cells ?? NONE;
  const widths = state?.widths;
  const moves = state?.moves ?? NO_MOVES;
  const [calculate] = useState(calculator);
  const values = useMemo(() => calculate(cells), [calculate, cells]);
  /** Refusals that the panel for trying numbers shows. */
  const saidInPanel = useRef(new WeakSet<object>());
  /** The numbers being tried (try.tsx), and the sheet with them in it: what is drawn. Changes, undo and the file go by `cells`. */
  const trial = useTrying(cells, values, moves);
  const narrow = useNarrow();

  const [active, setActive] = useState<Pos>({ r: 0, c: 0 });
  const [corner, setCorner] = useState<Pos>({ r: 0, c: 0 });
  const sel = span(active, corner);
  const activeKey = addr(active.r, active.c);
  const [editing, setEditingState] = useState<Editing>();
  /** The edit as a ref: a commit and the blur that follows it see the same one, so it commits once. */
  const editingRef = useRef<Editing>(undefined);
  const setEditing = (next: Editing | undefined) => {
    const was = editingRef.current;
    const e = next && was && !next.text.includes(next.initial) ? { ...next, typed: true } : next;
    editingRef.current = e;
    // The field is emptied, which ends a composition in it, in Chromium without a word.
    if (!e) composition.current = undefined;
    setEditingState(e);
  };
  const [name, setName] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [resizing, setResizing] = useState<{ c: number; w: number }>();
  const [view, setView] = useState({ top: 0, height: 800 });
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const undos = useRef<Step[]>([]);
  const redos = useRef<Step[]>([]);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const copied = useRef<Copied>(undefined);
  /** Where a keyboard move went, for the grid to scroll to. */
  const follow = useRef<Pos>(undefined);
  const dragging = useRef(false);
  /** The column a run of Tabs began in: Enter after it goes to the next row there, as a table is typed row by row. Any other move ends the run. */
  const tabFrom = useRef<number>(undefined);
  /** What the person points with. Under a finger or a pen the grid itself takes the focus, since a text field would bring up the keyboard. */
  const pointer = useRef(matchMedia("(pointer: coarse)").matches ? "touch" : "mouse");
  /** A composition under way in the grid's field, and whether it opened the edit it is in. */
  const composition = useRef<{ opened: boolean }>(undefined);
  /** What is being composed in the grid's field while rows are on their way: it is kept apart until it ends, then waits as one text. */
  const [composed, setComposedState] = useState<string>();
  const composedRef = useRef<string>(undefined);
  const setComposed = (text: string | undefined) => {
    composedRef.current = text;
    setComposedState(text);
  };
  /** The text boxes an edit happens in (the first is the field that holds the grid's focus), the caret to put in the one in use after a click adds a reference, and whether a drag is changing it. */
  const editorInput = useRef<HTMLTextAreaElement>(null);
  const barInput = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number>(undefined);
  const pointingDrag = useRef(false);
  /** The sheet's row moves this page has followed. */
  const followed = useRef(moves.n);
  /**
   * This page's own insert or delete of rows on its way to the file. Rows move here when the file has moved them, so
   * until the file has answered where they are (`done`), this page has drawn them and the selection is on them
   * (column `col`), everything done in the grid waits, keys, clicks and menus alike, in one list in the order it was
   * done (`waitlist`), and nothing is opened, moved or saved. Only the clipboard and a CSV import don't wait: they are
   * refused with a line. Then each goes through the ordinary handling, one after
   * each draw, so it meets the selection and the edit the one before it left. A second row move in the list starts
   * in its turn, and the rest waits for that one. If the file refuses the move, or doesn't answer within ROWS_WAIT,
   * the list is dropped and a line says so.
   */
  const moving = useRef<{ col: number; done?: { row: number; count: number; moves: number; insert: boolean } }>(undefined);
  const waitlist = useRef<Waiting[]>([]);
  /** True while one of the list is done: it goes through, where anything else would join the list. */
  const handling = useRef(false);
  /** The selection was put on the rows in this draw: the list starts with the next draw, which has it. */
  const placed = useRef(false);
  /** The list was dropped with a refused row move: the line that says why says so too. */
  const dropped = useRef(false);
  /** The sheet as this page last drew it. */
  const drawn = useRef(state);
  drawn.current = state;
  /** The changes, undos and redos whose answers are still to come, one behind the other. */
  const turns = useRef<Promise<unknown>>(Promise.resolve());
  /** An Undo that finds no step follows the latest unanswered change or Undo. */
  const pendingOutcome = useRef<Outcome>(undefined);
  /** Each quick Undo takes one unanswered edit or Redo, even if that change is later refused. */
  const pendingChanges = useRef<Outcome[]>([]);
  /** Redo takes the latest unanswered Undo that another Redo hasn't taken. */
  const pendingUndos = useRef<UndoPress[]>([]);
  /** Only an immediately following Redo can cancel a cell Undo before it starts. */
  const queuedUndo = useRef<UndoPress>(undefined);
  const [refusedSteps] = useState(() => new Set<Step>());
  const waiting = useRef(0);

  /** Whether a restart now would lose something. */
  const unsaved = useRef<() => boolean>(undefined);
  unsaved.current = () => outbox.entries.length > 0 || trial.changed || (!!editingRef.current && writes(editingRef.current));
  useEffect(() => alto.onRestart(() => (unsaved.current!() ? false : undefined)), []);

  async function run(work: () => Promise<unknown>) {
    try {
      await work();
      return true;
    } catch (e) {
      if (!(e instanceof CloudError && e.code === "cancelled")) setProblem(errorText(e));
      return false;
    }
  }

  const widthOf = (c: number) => (resizing?.c === c ? resizing.w : (widths?.[colName(c)] ?? DEFAULT_WIDTH));
  /** Each column's left edge in the grid, and (last) the grid's width. */
  const lefts = useMemo(() => {
    const out = [HEAD_W];
    for (let c = 0; c < MAX_COLS; c++) out.push(out[c]! + (resizing?.c === c ? resizing.w : (widths?.[colName(c)] ?? DEFAULT_WIDTH)));
    return out;
  }, [widths, resizing]);
  const rowsOn = useMemo((): [number, number] => [sel.r1, sel.r2], [sel.r1, sel.r2]);
  const rectOf = (g: Range) => ({ left: lefts[g.c1]!, top: HEAD_H + g.r1 * ROW_H, width: lefts[g.c2 + 1]! - lefts[g.c1]!, height: (g.r2 - g.r1 + 1) * ROW_H });
  const first = clamp(Math.floor(view.top / ROW_H) - OVERSCAN, 0, MAX_ROWS - 1);
  const last = clamp(Math.ceil((view.top + view.height) / ROW_H) + OVERSCAN, 0, MAX_ROWS - 1);

  // The rows in view follow the scroll and the grid's size.
  useEffect(() => {
    const s = scroller.current;
    if (!s) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setView({ top: s.scrollTop, height: s.clientHeight }));
    };
    measure();
    s.addEventListener("scroll", measure, { passive: true });
    const sized = new ResizeObserver(measure);
    sized.observe(s);
    return () => {
      cancelAnimationFrame(frame);
      s.removeEventListener("scroll", measure);
      sized.disconnect();
    };
  }, [state === undefined]);

  // A keyboard move, or an edit that opens, scrolls its cell into view, clear of the sticky letters and numbers.
  useLayoutEffect(() => {
    const p = follow.current;
    const s = scroller.current;
    follow.current = undefined;
    if (!p || !s) return;
    const top = p.r * ROW_H;
    if (top < s.scrollTop) s.scrollTop = top;
    else if (top + ROW_H + HEAD_H > s.scrollTop + s.clientHeight) s.scrollTop = top + ROW_H + HEAD_H - s.clientHeight;
    const left = lefts[p.c]! - HEAD_W;
    const right = lefts[p.c + 1]!;
    if (left < s.scrollLeft) s.scrollLeft = left;
    else if (right > s.scrollLeft + s.clientWidth) s.scrollLeft = right - s.clientWidth;
  }, [active, corner, lefts, editing, !trial.trying]);

  // Rows somebody else moved take the selection and an open edit with them.
  useLayoutEffect(() => {
    const from = followed.current;
    const since = movesSince(moves, from);
    followed.current = moves.n;
    if (!since?.length) return;
    const e = editingRef.current;
    if (e) {
      // From where the edit was right, not from the last move: an edit whose row was deleted stays without a cell
      // when another row moves after, and finds its cell again if the delete is undone.
      const fromEdit = movesSince(moves, e.seen);
      const key = fromEdit && addrAfter(e.key, fromEdit);
      if (key) setEditing({ ...e, key, seen: moves.n });
    }
    setActive((a) => ({ ...a, r: rowAfter(a.r, since) ?? a.r }));
    setCorner((a) => ({ ...a, r: rowAfter(a.r, since) ?? a.r }));
  }, [moves.n]);

  // This page's own row move has arrived: the selection goes to its rows.
  useLayoutEffect(() => placeMove(), [moves.n]);

  // An edit that a key or a click opened, or a reference a click put in: the caret goes after the text.
  useLayoutEffect(() => {
    const at = caret.current;
    const input = (editing?.from === "bar" ? barInput : editorInput).current;
    caret.current = undefined;
    if (at === undefined || !input) return;
    input.setSelectionRange(at, at);
    if (at === input.value.length) input.scrollTop = input.scrollHeight;
  }, [editing]);

  /** What holds the grid's focus: its field, or under a finger the grid itself. */
  const gridFocus = () => (pointer.current === "mouse" ? editorInput : scroller).current;
  const focusGrid = () => gridFocus()?.focus({ preventScroll: true });

  function select(p: Pos, extend = false, scroll = true) {
    const at = { r: clamp(p.r, 0, MAX_ROWS - 1), c: clamp(p.c, 0, MAX_COLS - 1) };
    if (!extend) setActive(at);
    setCorner(at);
    if (scroll) follow.current = at;
    tabFrom.current = undefined;
  }
  /** Tab: a cell to the right (or `back`, to the left), remembering where the run began. */
  const tab = (back: boolean) => {
    const from = tabFrom.current ?? active.c;
    move(0, back ? -1 : 1);
    tabFrom.current = from;
  };
  /** Enter: a row down, in the column a run of Tabs began in if there was one. */
  const enter = () => select({ r: active.r + 1, c: tabFrom.current ?? active.c });
  const move = (dr: number, dc: number, extend = false) => {
    const from = extend ? corner : active;
    select({ r: from.r + dr, c: from.c + dc }, extend);
  };
  const selectRange = (g: Range, scroll = true) => {
    setActive({ r: g.r1, c: g.c1 });
    setCorner({ r: g.r2, c: g.c2 });
    if (scroll) follow.current = { r: g.r1, c: g.c1 };
    tabFrom.current = undefined;
  };

  /**
   * Runs `work` once the file has answered everything sent before it, so the undo and redo lists change only by what
   * the file accepted, in the order it did: a change it refuses leaves both as they were.
   */
  function inTurn(outcome: Outcome, work: () => Promise<unknown> | undefined) {
    pendingOutcome.current = outcome;
    if (!("cancel" in outcome)) pendingChanges.current.push(outcome);
    waiting.current++;
    turns.current = turns.current
      .then(work)
      .catch((e: unknown) => {
        if (saidInPanel.current.has(e as object)) return;
        setProblem(`${errorText(e)}${dropped.current ? " What you did after it wasn't done." : ""}`);
        dropped.current = false;
      })
      .finally(() => {
        if (pendingOutcome.current === outcome) pendingOutcome.current = undefined;
        if (pendingChanges.current[0] === outcome) pendingChanges.current.shift();
        waiting.current--;
        redraw();
      });
    redraw();
  }

  /** Keeps the step a change sent just now answers, to undo, once the file has accepted it (`sent` is already on its way). */
  function track(sent: Promise<Step>) {
    queuedUndo.current = undefined;
    const change = { accepted: false };
    sent.catch(() => undefined);
    inTurn(change, () =>
      sent.then((step) => {
        change.accepted = true;
        undos.current.push(step);
        if (undos.current.length > UNDO_STEPS) undos.current.shift();
        redos.current = [];
      }),
    );
  }

  /** Sends a change of cells, kept to undo, and answers what the file does; nothing when no cell changes. */
  function perform(changes: Changes) {
    const before: Snapshot = {};
    const after: Snapshot = {};
    for (const [key, change] of Object.entries(changes)) {
      const was = cells[key];
      const next = merged(was, change);
      if (sameCell(was, next)) continue;
      before[key] = was ?? null;
      after[key] = next ?? null;
    }
    // Also when the sheet has it already: the sheet's own number typed over a tried one.
    trial.wrote(changes);
    if (!Object.keys(after).length) return;
    // The step's addresses are right for the count it was sent at, wherever the file then made it.
    const n = moves.n;
    const sent = commands.write(changes, undefined, n).then((): Step => ({ kind: "cells", before, after, n }));
    track(sent);
    return sent;
  }

  /**
   * Undo (back) or redo the latest step, in its turn: one command (history.ts), and the step changes lists when the
   * file has accepted it. Refused, it stays where it is, and the file's sentence says why.
   */
  function replay(back: boolean) {
    if (!canEdit || hold({ do: "replay", back }) || !commit()) return;
    const undo: UndoPress | undefined = back ? { cancel: false, accepted: false } : undefined;
    const outcome = undo ?? { accepted: false };
    const target = back ? pendingChanges.current.pop() : undefined;
    const previous = pendingOutcome.current;
    const pair = back ? undefined : pendingUndos.current.pop();
    if (pair && pair === queuedUndo.current) pair.cancel = true;
    queuedUndo.current = undo;
    inTurn(outcome, () => {
      if (queuedUndo.current === undo) queuedUndo.current = undefined;
      if (target && !target.accepted) return undefined;
      if (pair && !pair.accepted) {
        outcome.accepted = !!pair.cancelled;
        return undefined;
      }
      const [from, to] = back ? [undos, redos] : [redos, undos];
      const step = from.current.at(-1);
      if (undo?.cancel && step?.kind === "cells") {
        undo.cancelled = true;
        return undefined;
      }
      const sheet = getState();
      if (!sheet) return undefined;
      if (!step) {
        // Let Redo through after an extra Undo, unless the file refused what it followed.
        outcome.accepted = previous?.accepted ?? true;
        return undefined;
      }
      if (refusedSteps.has(step)) return undefined;
      const plan = replaying(step, back, sheet);
      if ("problem" in plan) {
        // Nothing of the step is left to replay, now or later.
        from.current.pop();
        setProblem(plan.problem);
        return undefined;
      }
      if (plan.select) selectRange(plan.select);
      return plan.run(commands).then(
        (next) => {
          from.current = from.current.filter((s) => s !== step);
          if (next) to.current.push(next);
          outcome.accepted = true;
        },
        (e: unknown) => {
          // A sort or a row move that the file refuses because of what happened since will be refused every time:
          // the step goes, so the ones under it can still be reached. Any other refusal may pass, and the step stays.
          const code = e instanceof StatewireSendError && e.failure.fate === "rejected" ? e.failure.code : undefined;
          if (step.kind === "cells" || (code !== "changed" && code !== "moved")) {
            // A press already waiting could drop this step as stale on the updated sheet. Leave it for a fresh press.
            refusedSteps.add(step);
            void turns.current.then(() => refusedSteps.delete(step));
            throw e;
          }
          from.current = from.current.filter((s) => s !== step);
          setProblem(`${errorText(e)} That step is off your ${back ? "undo" : "redo"} list; the ones before it are still there.`);
        },
      );
    });
    if (undo) {
      pendingUndos.current.push(undo);
      // Answers arrive in order. An Undo that Redo hasn't already taken is first in line.
      void turns.current.then(() => {
        if (pendingUndos.current[0] === undo) pendingUndos.current.shift();
      });
    }
  }

  function activeEdit(from: Editing["from"], text?: string, arrows = false): Editing {
    // Textareas use LF for both the value and caret offsets. An unchanged edit must leave the stored line endings alone.
    const initial = (trial.cells[activeKey]?.input ?? "").replace(/\r\n?/g, "\n");
    return { key: activeKey, seen: moves.n, initial, text: text ?? initial, arrows, from, typed: text !== undefined };
  }

  function startEdit(text?: string, arrows = false) {
    if (editingRef.current) return;
    if (!canEdit) return setProblem("You can view this sheet. Its owner and editors change it.");
    openEdit(text, arrows);
    caret.current = editingRef.current!.text.length;
    editorInput.current?.focus();
  }

  function openEdit(text?: string, arrows = false) {
    setCorner(active);
    follow.current = active;
    setEditing(activeEdit("cell", text, arrows));
  }

  /** The grid's field has `text` now. The first of it opens the edit, and the field's caret and composition are left alone. */
  function onFieldText(text: string) {
    const e = editingRef.current;
    if (composedRef.current !== undefined || (!e && waits())) {
      if (composition.current) return setComposed(text);
      setComposed(undefined);
      addText(text);
    } else if (!e) openEdit(text, true);
    else if (e.from === "cell") setEditing({ ...e, text, pointing: undefined });
  }

  /** Text that came whole: into the open edit, or into a new one in the active cell. */
  function addText(text: string) {
    if (!text || hold({ do: "text", text })) return;
    const e = editingRef.current;
    if (e) setEditing({ ...e, text: e.text + text, pointing: undefined });
    else startEdit(text, true);
  }

  function onCompositionEnd() {
    const opened = composition.current?.opened;
    composition.current = undefined;
    const text = composedRef.current;
    if (text !== undefined) {
      setComposed(undefined);
      addText(text);
    } // Cancelled: the edit it opened goes too, or leaving the cell would empty it.
    else if (opened && editingRef.current?.from === "cell" && !editingRef.current.text) setEditing(undefined);
  }

  /** Ends a composition before a click moves the selection, as leaving a text box does: its text stays in its cell. */
  function endComposition() {
    const input = editorInput.current;
    if (!composition.current || !input) return;
    input.blur();
    input.focus({ preventScroll: true });
  }

  /**
   * Whether an edit has something to write: its text isn't what the cell showed. A cell whose number is being tried
   * showed that number, which the sheet doesn't have: there what was typed over it counts also when it is the same.
   */
  function writes(e: Editing): boolean {
    if (e.text !== e.initial) return true;
    const since = e.typed && movesSince(moves, e.seen);
    const key = since && addrAfter(e.key, since);
    return !!key && key in trial.changes;
  }

  /** Ends the edit, saving its text if it has something to write. */
  function commit() {
    const e = editingRef.current;
    if (!e) return true;
    // Rows that moved while the edit was open took its cell with them.
    const since = movesSince(moves, e.seen);
    const key = since && addrAfter(e.key, since);
    if (writes(e)) {
      if (!key) {
        setProblem("The row you were typing in was deleted or sorted meanwhile, so this wasn't saved. Copy your text, then press Escape.");
        return false;
      }
      const changes = { [key]: { input: e.text } };
      const [problem] = checkChanges(cells, changes).problems;
      if (problem || !canEdit) {
        setProblem(`${problem ?? "You can no longer edit this sheet."} Keep a copy or press Escape to discard the edit.`);
        return false;
      }
      perform(changes);
    }
    setEditing(undefined);
    return true;
  }

  function cancel() {
    setEditing(undefined);
    focusGrid();
  }

  /** Every cell in the selection gets `change` (cut down to the cells in use: inUse). */
  function format(change: Change) {
    if (!canEdit || hold({ do: "format", change })) return;
    const changes: Changes = {};
    for (const p of each(inUse(sel, cells))) changes[addr(p.r, p.c)] = change;
    perform(changes);
  }

  /** Delete: empties the selection's inputs; bold and formats stay, as in other spreadsheets. */
  function emptySelection() {
    if (!canEdit) return;
    const changes: Changes = {};
    for (const [key, cell] of Object.entries(cells)) {
      const p = parseAddr(key);
      if (p && cell.input && p.r >= sel.r1 && p.r <= sel.r2 && p.c >= sel.c1 && p.c <= sel.c2) changes[key] = { input: "" };
    }
    perform(changes);
  }

  function sort(descending: boolean) {
    if (hold({ do: "sort", descending }) || !commit()) return;
    const g = sortArea(cells, sel, active.c)?.g;
    if (!g || !canEdit || !Object.keys(sorting(cells, g, active.c, descending)).length) return;
    track(commands.sort(rangeText(g), colName(active.c), descending, moves.n).then((done): Step => ({ kind: "sort", range: done.range, before: done.before, rows: done.rows, n: done.moves })));
  }

  /** The rows menu: as many rows as are selected, put in above or below them, or those rows deleted. */
  function rowsAt(where: "above" | "below" | "delete") {
    if (hold({ do: "rows", where })) return;
    const n = sel.r2 - sel.r1 + 1;
    if (where === "above") moveRows(sel.r1, n);
    else if (where === "below") moveRows(sel.r2 + 1, n);
    else moveRows(sel.r1, -n);
  }

  /** Inserts `count` empty rows before row `at` (from 0), or with a negative `count`, deletes the rows from it: one step to undo, made of what the file answers. */
  function moveRows(at: number, count: number) {
    if (!canEdit || !commit()) return;
    const moved = movingRows(cells, at, count);
    if ("problem" in moved) return setProblem(moved.problem);
    if (!Object.keys(moved.changes).length) return;
    const held: NonNullable<typeof moving.current> = (moving.current = { col: active.c });
    const late = setTimeout(() => {
      if (moving.current !== held) return;
      // The rows may still come: they then move like anybody else's, and the selection with them.
      moving.current = undefined;
      if (waitlist.current.splice(0).length) setProblem(`The file hasn't answered for ${ROWS_WAIT / 1000} seconds, so what you did after moving the rows wasn't done. Do it again once the rows have moved.`);
      redraw();
    }, ROWS_WAIT);
    const landed = (insert: boolean) => (done: { row: number; moves: number }) => {
      clearTimeout(late);
      held.done = { row: done.row, count: Math.abs(count), moves: done.moves, insert };
      placeMove();
    };
    const refused = (e: unknown) => {
      clearTimeout(late);
      // Nothing moved, so what was done meanwhile was meant for rows that aren't there.
      if (moving.current === held) {
        moving.current = undefined;
        dropped.current = waitlist.current.splice(0).length > 0;
      }
      redraw();
      throw e;
    };
    track(
      count > 0
        ? commands.insertRows(at + 1, count, moves.n).then((done): Step => (landed(true)(done), { kind: "insert", row: done.row, count, n: done.moves }), refused)
        : commands
            .deleteRows(at + 1, -count, moves.n)
            .then((done): Step => (landed(false)(done), { kind: "delete", row: done.row, count: -count, gone: done.gone, mend: done.mend, n: done.moves }), refused),
    );
  }

  /** Whether what is done in the grid waits for this page's own rows (see `moving`). */
  const waits = () => !handling.current && (!!moving.current || waitlist.current.length > 0);
  /** Keeps `w` for when the rows are here, if the grid waits for them: true then, and the caller does nothing now. */
  function hold(w: Waiting): boolean {
    if (!waits()) return false;
    waitlist.current.push(w);
    return true;
  }

  /** Puts the selection on this page's own rows once it has drawn them: the rows put in, or the row that came up where rows were deleted. */
  function placeMove() {
    const held = moving.current;
    const sheet = drawn.current;
    // Only once the page has drawn the rows and followed them with its selection.
    if (!held?.done || !sheet || sheet.moves.n < held.done.moves || followed.current < held.done.moves) return;
    moving.current = undefined;
    const since = movesSince(sheet.moves, held.done.moves) ?? [];
    const top = held.done.insert ? rowAfter(held.done.row - 1, since) : pointAfter(held.done.row - 1, since);
    if (top !== undefined) {
      const r = Math.min(top, MAX_ROWS - 1);
      selectRange({ r1: r, c1: held.col, r2: held.done.insert ? Math.min(r + held.done.count - 1, MAX_ROWS - 1) : r, c2: held.col });
    }
    placed.current = true;
    redraw();
  }

  // What waited for the rows: one after each draw.
  useEffect(() => {
    if (placed.current) {
      placed.current = false;
      return waitlist.current.length ? redraw() : undefined;
    }
    if (!waitlist.current.length || moving.current) return;
    const w = waitlist.current.shift()!;
    handling.current = true;
    try {
      doWaiting(w);
    } finally {
      handling.current = false;
    }
    if (!waitlist.current.length && !moving.current && !editingRef.current) focusGrid();
    redraw();
  });

  function doWaiting(w: Waiting) {
    /** The cell that was at `p` when the page had `n` row moves; undefined when its row is gone. */
    const here = (p: Pos, n: number): Pos | undefined => {
      const since = movesSince(moves, n);
      const r = since && rowAfter(p.r, since);
      return r === undefined ? undefined : { r, c: p.c };
    };
    if (w.do === "key") {
      const e = editingRef.current;
      if (!e) gridKey(w.key);
      // In an open edit, a key is what the text box would have made of it.
      else if (w.key.key.length === 1 && !w.key.metaKey && !w.key.ctrlKey) setEditing({ ...e, text: e.text + w.key.key, pointing: undefined });
      else if (w.key.key === "Backspace") setEditing({ ...e, text: e.text.slice(0, -1), pointing: undefined });
      else editKey(w.key);
    } else if (w.do === "text") addText(w.text);
    else if (w.do === "press") {
      const p = here(w.p, w.n);
      if (p) pressCell(p, w.shift);
      // The button is long up again.
      dragging.current = pointingDrag.current = false;
    } else if (w.do === "tap") {
      const p = here(w.p, w.n);
      if (p) tapCell(p);
    } else if (w.do === "edit") startEdit();
    else if (w.do === "header") {
      const row = w.at.r === undefined ? undefined : here({ r: w.at.r, c: 0 }, w.n);
      if (w.at.r === undefined) headerCell(w.at, w.shift);
      else if (row) headerCell({ r: row.r }, w.shift);
    } else if (w.do === "goto") {
      // The range as it was named then: its rows where they are now, if they are still together.
      const since = movesSince(moves, w.n);
      if (commit()) selectRange((since && rangeAfter(w.g, since)) ?? w.g);
    } else if (w.do === "rows") rowsAt(w.where);
    else if (w.do === "sort") sort(w.descending);
    else if (w.do === "format") format(w.change);
    else replay(w.back);
  }

  /** Keep formula-like text literal in other spreadsheets while leaving negative numbers alone. */
  function exportCellText(r: number, c: number) {
    const key = addr(r, c);
    const cell = cells[key];
    if (!cell) return "";
    const v = values(key);
    const text = display(cell, v);
    return typeof v === "string" ? asText(text) : text;
  }

  /** The selection, as it shows without numbers being tried, onto the clipboard; a cut empties it. */
  function copyOut(e: ClipboardEvent, cut: boolean) {
    if (waits()) {
      // The selection shown is from before the rows moved: neither the clipboard nor the cells are touched.
      e.preventDefault();
      return setProblem(`Your rows are still on their way to the file, so nothing was ${cut ? "cut" : "copied"}. Do it again in a moment.`);
    }
    const g = inUse(sel, cells);
    const block: (Cell | undefined)[][] = [];
    for (let r = g.r1; r <= g.r2; r++) {
      const row: (Cell | undefined)[] = [];
      for (let c = g.c1; c <= g.c2; c++) row.push(cells[addr(r, c)]);
      block.push(row);
    }
    const text = formatRows(block.map((row, i) => row.map((_, j) => exportCellText(g.r1 + i, g.c1 + j))), "\t");
    if (!e.clipboardData) return;
    // A later plain-text copy can have the same displayed value as a formula.
    const id = crypto.randomUUID();
    e.clipboardData.setData("text/plain", text);
    e.clipboardData.setData(COPY_ID, id);
    e.preventDefault();
    copied.current = { id, g, cells: block, cut: cut && canEdit };
    if (cut && canEdit) perform(clearing(cells, g));
  }

  /**
   * Text from the clipboard into the cells from the selection's top left (one value fills the whole selection). A
   * copy from this page goes in as its cells, each formula's references moved by as far as it moved (a cut's stay).
   */
  function pasteIn(e: ClipboardEvent) {
    if (!canEdit) return;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const id = e.clipboardData?.getData(COPY_ID) ?? "";
    e.preventDefault();
    if (waits()) return setProblem("Your rows are still on their way to the file, so nothing was pasted. Do it again in a moment.");
    const mine = copied.current && id === copied.current.id ? copied.current : undefined;
    if (!text && !mine) return;
    const rows = mine ? undefined : parseRows(text, "\t");
    const h = mine ? mine.cells.length : rows!.length;
    const w = mine ? (mine.cells[0]?.length ?? 0) : rows!.reduce((max, row) => Math.max(max, row.length), 0);
    if (!h || !w) return;
    const fill = h === 1 && w === 1 && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2);
    const g = fill ? inUse(sel, cells) : { r1: sel.r1, c1: sel.c1, r2: sel.r1 + h - 1, c2: sel.c1 + w - 1 };
    if (g.r2 >= MAX_ROWS || g.c2 >= MAX_COLS) {
      return setProblem(
        `That's ${h} row${h === 1 ? "" : "s"} by ${w} column${w === 1 ? "" : "s"}: from ${addr(sel.r1, sel.c1)} it runs past the sheet, which ends at row ${MAX_ROWS} and column ${colName(MAX_COLS - 1)}.`,
      );
    }
    const changes: Changes = {};
    for (const p of each(g)) {
      const i = (p.r - g.r1) % h;
      const j = (p.c - g.c1) % w;
      if (mine) {
        const from = mine.cells[i]![j];
        const moved = from && { ...from, input: mine.cut ? from.input : shift(from.input, p.r - (mine.g.r1 + i), p.c - (mine.g.c1 + j)) };
        changes[addr(p.r, p.c)] = asChange(moved);
      } else {
        const field = rows![i]![j];
        if (field !== undefined) changes[addr(p.r, p.c)] = { input: asInput(field) };
      }
    }
    const [problem] = checkChanges(cells, changes).problems;
    if (problem) return setProblem(problem);
    if (mine?.cut) copied.current = undefined;
    perform(changes);
    selectRange(g);
  }

  async function importCsv(file: File) {
    if (!canEdit) return;
    if (waits()) return setProblem("Your rows are still on their way to the file, so the CSV wasn't imported. Import it again in a moment.");
    if (!commit()) return;
    if (file.size > MAX_FILE_BYTES) return setProblem(`That file is ${(file.size / 1e6).toFixed(1)} MB; a sheet takes a CSV of up to ${MAX_FILE_BYTES / 1e6} MB.`);
    const rows = parseRows(await file.text(), ",");
    const h = rows.length;
    const w = rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (!h || !w) return setProblem("That file has no rows.");
    const at = { r: sel.r1, c: sel.c1 };
    if (at.r + h > MAX_ROWS || at.c + w > MAX_COLS) {
      return setProblem(
        `That file has ${h} rows and ${w} columns: from ${addr(at.r, at.c)} it runs past the sheet, which ends at row ${MAX_ROWS} and column ${colName(MAX_COLS - 1)}.`,
      );
    }
    const changes: Changes = {};
    rows.forEach((row, i) => {
      for (let j = 0; j < row.length; j++)
        changes[addr(at.r + i, at.c + j)] = { input: asInput(row[j]!) };
    });
    const [problem] = checkChanges(cells, changes).problems;
    if (problem) return setProblem(problem);
    perform(changes);
    selectRange({ r1: at.r, c1: at.c, r2: at.r + h - 1, c2: at.c + w - 1 });
  }

  /** The used cells as they show, as a CSV file. */
  function exportCsv() {
    const u = used(cells);
    const rows: string[][] = [];
    if (u)
      for (let r = 0; r <= u.r2; r++) {
        const row: string[] = [];
        for (let c = 0; c <= u.c2; c++) row.push(exportCellText(r, c));
        rows.push(row);
      }
    const url = URL.createObjectURL(new Blob([formatRows(rows, ",")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "sheet.csv";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  // Offline, Keep waits with the page's other changes, and the line about those says so.
  const waitsOffline = trial.trying?.state === "keeping" && connection.degraded;
  useEffect(() => {
    if (waitsOffline) trial.stop();
  }, [waitsOffline]);
  // Kept, the panel is gone, and the grid has the focus again.
  useEffect(() => {
    if (!trial.trying && document.activeElement === document.body) focusGrid();
  }, [!trial.trying]);

  // Copy, cut and paste while the grid has the focus (an edit's text box does its own).
  useEffect(() => {
    const inGrid = () => !editingRef.current && (document.activeElement === editorInput.current || document.activeElement === scroller.current);
    const onCopy = (e: ClipboardEvent) => inGrid() && copyOut(e, false);
    const onCut = (e: ClipboardEvent) => inGrid() && copyOut(e, true);
    const onPaste = (e: ClipboardEvent) => inGrid() && pasteIn(e);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  });

  // Before anything handles it: what the person points with, and the footer's line goes with the next thing they do
  // (which says its own when it is refused). A modifier key alone does nothing yet, a press on the line may select it,
  // and copying out of an open edit is what the line of an edit that can't be saved asks for.
  useEffect(() => {
    const kinds = ["pointerdown", "keydown", "input", "copy", "cut", "paste"];
    const next = (e: Event) => {
      if (e instanceof PointerEvent) pointer.current = e.pointerType;
      if (e instanceof window.KeyboardEvent && (["Shift", "Alt", "Meta", "Control"].includes(e.key) || (editingRef.current && (e.metaKey || e.ctrlKey)))) return;
      if (e.type === "copy" && editingRef.current) return;
      if (!(e.target instanceof Element && e.target.closest(".sheet-status"))) setProblem(undefined);
    };
    for (const kind of kinds) addEventListener(kind, next, true);
    return () => {
      for (const kind of kinds) removeEventListener(kind, next, true);
    };
  }, []);

  // A drag that selects ends wherever the button comes up; an edit still open as the page goes is saved.
  useEffect(() => {
    const up = () => (dragging.current = pointingDrag.current = false);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    addEventListener("pagehide", commit);
    return () => {
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      removeEventListener("pagehide", commit);
    };
  });

  /**
   * Whether a key belongs to what is being composed: an input method's keys, a dead key, and what is typed while the
   * system composes (dictation, predictions). A key that leaves the cell then is pressed again once the text is in.
   */
  function composes(e: KeyboardEvent): boolean {
    if (composing(e) || e.key === "Dead" || (e.key === "Escape" && !escapes(e))) return true;
    if (e.key === "Enter" || e.key === "Tab" || (editingRef.current?.arrows && e.key.startsWith("Arrow"))) return commitFirst(e);
    return composedRef.current !== undefined;
  }

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    const inField = e.target === editorInput.current;
    if ((!inField && e.target !== e.currentTarget) || composes(e)) return;
    if (inField && editingRef.current?.from === "cell") return editKey(e);
    // What the grid leaves to the browser goes to it at once: ⌘C, ⌘X and ⌘V, which come back as copy, cut and paste
    // (refused with a line while rows are on their way), and its own shortcuts.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !["z", "y", "b", "a"].includes(shortcutKey(e))) return gridKey(e);
    // This page's rows are on their way: the key waits for them, behind what was done before it.
    if (hold({ do: "key", key: { key: e.key, code: e.code, keyCode: e.keyCode, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, preventDefault: () => undefined } })) return e.preventDefault();
    gridKey(e);
  }

  /** A key on the grid. */
  function gridKey(e: Key) {
    if (editingRef.current) {
      if (e.key === "Escape") cancel();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey) {
      const k = shortcutKey(e);
      if (k === "z") replay(!e.shiftKey);
      else if (k === "y") replay(false);
      else if (k === "b") format({ bold: !cells[activeKey]?.bold });
      else if (k === "a") selectRange({ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }, false);
      // ⌘C, ⌘X and ⌘V come back as copy, cut and paste.
      else return;
      e.preventDefault();
      return;
    }
    const page = Math.max(1, Math.floor((view.height - HEAD_H) / ROW_H) - 1);
    switch (e.key) {
      case "ArrowUp":
        move(-1, 0, e.shiftKey);
        break;
      case "ArrowDown":
        move(1, 0, e.shiftKey);
        break;
      case "ArrowLeft":
        move(0, -1, e.shiftKey);
        break;
      case "ArrowRight":
        move(0, 1, e.shiftKey);
        break;
      case "PageUp":
        move(-page, 0, e.shiftKey);
        break;
      case "PageDown":
        move(page, 0, e.shiftKey);
        break;
      case "Home":
        select({ r: (e.shiftKey ? corner : active).r, c: 0 }, e.shiftKey);
        break;
      case "End":
        select({ r: (e.shiftKey ? corner : active).r, c: used(cells)?.c2 ?? 0 }, e.shiftKey);
        break;
      case "Tab":
        // At the sheet's edge, Tab leaves the grid.
        if (e.shiftKey ? active.c === 0 : active.c === MAX_COLS - 1) return;
        tab(e.shiftKey);
        break;
      case "Enter":
        if (e.shiftKey) move(-1, 0);
        // After a row filled with Tab, Enter goes on to the next row; anywhere else it edits the cell.
        else if (tabFrom.current !== undefined && tabFrom.current !== active.c) enter();
        else startEdit();
        break;
      case "F2":
        startEdit();
        break;
      case "Delete":
      case "Backspace":
        emptySelection();
        break;
      case "Escape":
        setCorner(active);
        break;
      default:
        if (e.key.length !== 1 || mod) return;
        startEdit(e.key, true);
    }
    e.preventDefault();
  }

  /** Keys in the cell's text box and the formula bar: Enter and Tab save and move on, Escape puts it back. */
  function editKey(e: Key) {
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    let to: [number, number] | undefined;
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      if (!commit()) return;
      if (e.key === "Tab") tab(e.shiftKey);
      else if (e.shiftKey) move(-1, 0);
      else enter();
      return focusGrid();
    } else if (editingRef.current?.arrows && e.key in arrows) to = arrows[e.key];
    else if (e.key === "Escape") {
      e.preventDefault();
      return cancel();
    }
    if (!to) return;
    e.preventDefault();
    if (!commit()) return;
    move(...to);
    focusGrid();
  }

  /** Opens Try numbers on the numbers selected, or closes it and forgets what was tried. */
  function tryNumbers() {
    if (trial.trying) return stopTrying();
    if (!commit()) return;
    follow.current = active;
    trial.start([...each(inUse(sel, cells))].map((p) => addr(p.r, p.c)));
  }
  function stopTrying() {
    trial.stop();
    focusGrid();
  }
  function keepTried(before: Parameters<typeof trial.keep>[1]) {
    if (trial.trying?.state === "keeping") return;
    const [problem] = checkChanges(cells, trial.changes).problems;
    if (problem) return setProblem(problem);
    const why = (e: unknown) => (e instanceof StatewireSendError && e.failure.fate === "rejected" && e.failure.code === "moved" ? "Rows moved meanwhile, so nothing was written." : errorText(e));
    if (connection.degraded && connection.status === "stopped") return trial.keep(Promise.reject(new Error("Disconnected, so nothing was written.")), before, errorText);
    const sent = perform(trial.changes);
    if (!sent) return stopTrying();
    // The panel says why it was refused: the footer needn't.
    sent.catch((e: object) => saidInPanel.current.add(e));
    trial.keep(sent, before, why);
  }

  function cellAt(target: EventTarget): Pos | undefined {
    const td = (target as Element).closest?.("td");
    const tr = td?.parentElement;
    if (!td || !tr?.dataset.r) return undefined;
    return { r: Number(tr.dataset.r), c: (td as HTMLTableCellElement).cellIndex - 1 };
  }

  /**
   * Where a click puts a reference into the formula being typed: over the one the last click put, while the caret is
   * still after it; else at the caret (over any text selected) when it follows =, an operator, ( or a comma. Undefined
   * anywhere else, and the click ends the edit.
   */
  function referenceSpot(e: Editing): { at: number; length: number } | undefined {
    const input = (e.from === "bar" ? barInput : editorInput).current;
    if (!input || !e.text.startsWith("=")) return undefined;
    const start = input.selectionStart ?? e.text.length;
    const end = input.selectionEnd ?? start;
    if (e.pointing && start === end && start === e.pointing.at + e.pointing.length) return e.pointing;
    return /[=(,+\-*/^&<>:]\s*$/.test(e.text.slice(0, start)) ? { at: start, length: end - start } : undefined;
  }

  /** Puts the cells from `anchor` to `to` into the formula being typed, at `spot`, the caret after them. */
  function point(e: Editing, spot: { at: number; length: number }, anchor: Pos, to: Pos) {
    const g = span(anchor, to);
    const ref = rangeText(g);
    caret.current = spot.at + ref.length;
    setEditing({ ...e, text: e.text.slice(0, spot.at) + ref + e.text.slice(spot.at + spot.length), pointing: { at: spot.at, length: ref.length, anchor, g } });
  }

  function onPointerDown(e: ReactPointerEvent) {
    const tr = (e.target as Element).closest?.("tbody th")?.parentElement;
    if (tr?.dataset.r) return selectHeader(e, { r: Number(tr.dataset.r) });
    // A touch or a pen picks a cell when it lifts without scrolling (onClick); a drag scrolls.
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const p = cellAt(e.target);
    if (!p) return;
    // Kept from taking the focus, so an edit stays open while a click points at cells for its formula.
    e.preventDefault();
    if (!editingRef.current || !referenceSpot(editingRef.current)) endComposition();
    if (hold({ do: "press", p, shift: e.shiftKey, n: moves.n })) return focusGrid();
    pressCell(p, e.shiftKey);
  }

  /** The mouse's button down on a cell: a reference for the formula being typed, or the cell selected. */
  function pressCell(p: Pos, shift: boolean) {
    const edit = editingRef.current;
    const spot = edit && referenceSpot(edit);
    if (edit && spot) {
      point(edit, spot, shift && edit.pointing ? edit.pointing.anchor : p, p);
      pointingDrag.current = true;
      return;
    }
    if (!commit()) return;
    select(p, shift, false);
    dragging.current = true;
    focusGrid();
  }

  function onClick(e: ReactMouseEvent) {
    if (pointer.current === "mouse") return;
    const p = cellAt(e.target);
    if (p) endComposition();
    if (p && !hold({ do: "tap", p, n: moves.n })) tapCell(p);
  }

  /** A tap on a cell: selects it, or edits the one already selected. */
  function tapCell(p: Pos) {
    if (p.r === active.r && p.c === active.c && !editingRef.current && canEdit) return startEdit();
    if (!commit()) return;
    select(p, false, false);
    focusGrid();
  }

  function selectHeader(e: ReactPointerEvent, at: { r?: number; c?: number }) {
    if (e.button !== 0) return;
    e.preventDefault();
    endComposition();
    if (hold({ do: "header", at, shift: e.shiftKey, n: moves.n })) return focusGrid();
    headerCell(at, e.shiftKey);
  }

  /** A column's letter (`c`), a row's number (`r`) or the corner (neither): all of it; with Shift, from the active cell's. */
  function headerCell(at: { r?: number; c?: number }, shift: boolean) {
    if (!commit()) return;
    if (at.c !== undefined) {
      setActive({ r: 0, c: shift ? active.c : at.c });
      setCorner({ r: MAX_ROWS - 1, c: at.c });
    } else if (at.r !== undefined) {
      setActive({ r: shift ? active.r : at.r, c: 0 });
      setCorner({ r: at.r, c: MAX_COLS - 1 });
    } else selectRange({ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }, false);
    focusGrid();
  }

  function startResize(e: ReactPointerEvent<HTMLSpanElement>, c: number) {
    e.stopPropagation();
    e.preventDefault();
    const handle = e.currentTarget;
    const x = e.clientX;
    const from = widthOf(c);
    const widthAt = (ev: PointerEvent) => Math.round(clamp(from + ev.clientX - x, MIN_WIDTH, MAX_WIDTH));
    handle.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => setResizing({ c, w: widthAt(ev) });
    const onUp = (ev: PointerEvent) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      const w = widthAt(ev);
      if (ev.type === "pointerup" && w !== from) commands.setWidth(colName(c), w).catch((err: unknown) => setProblem(errorText(err)));
      setResizing(undefined);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  }

  if (!state) return <Waiting connection={connection} worker={worker} what="sheet" />;

  const activeCell = trial.cells[activeKey];
  const activeValue = trial.values(activeKey);
  const activeError = activeValue instanceof SheetError ? activeValue : undefined;
  const activeFormat: Format | "auto" = activeCell?.format ?? "auto";
  const toSort = sortArea(cells, sel, active.c);
  /** The rows selected, which the rows menu inserts as many of. */
  const picked = sel.r2 - sel.r1 + 1;
  const tryButton = <IconButton icon={SlidersHorizontalIcon} label="Try numbers" on={!!trial.trying} onClick={tryNumbers} />;
  /** What the grid's field holds: nothing, and it is unseen, until text comes. */
  const fieldText = composed ?? (editing?.from === "cell" ? editing.text : "");
  const inCell = !!composed || editing?.from === "cell";
  const longestLine = fieldText.split("\n").reduce((n, line) => Math.max(n, line.length), 0);
  const editorWidth = Math.min(480, Math.max(widthOf(active.c), longestLine * 7.5 + 16));

  return (
    <main className={cx("sheet-page", trial.trying && (narrow ? "is-over-sheet" : "is-beside-panel"))}>
      <FileBar
        open={{
          file: worker.id,
          canEdit,
          people,
          run,
          items: () => (
            <>
              {canEdit && (
                <Item icon={Upload01Icon} onSelect={() => fileInput.current?.click()}>
                  Import CSV at {addr(sel.r1, sel.c1)}…
                </Item>
              )}
              <Item icon={Download01Icon} onSelect={exportCsv}>
                Export CSV
              </Item>
            </>
          ),
        }}
        left={
          canEdit && (
            <div className="pill">
              <IconButton icon={Undo02Icon} label="Undo" shortcut="mod+z" disabled={!undos.current.length && !waiting.current} onClick={() => (replay(true), focusGrid())} />
              <IconButton icon={Redo02Icon} label="Redo" shortcut="mod+shift+z" disabled={!redos.current.length && !waiting.current} onClick={() => (replay(false), focusGrid())} />
            </div>
          )
        }
        right={
          canEdit ? (
            <div className="pill">
              {tryButton}
              <IconButton icon={TextBoldIcon} label="Bold" shortcut="mod+b" on={!!activeCell?.bold} onClick={() => (format({ bold: !activeCell?.bold }), focusGrid())} />
              <Menu
                tip="Number format"
                width={220}
                align="end"
                refocus={gridFocus}
                trigger={
                  <button type="button" className="tb sheet-format" aria-label="Number format">
                    {FORMAT_SHORT[activeFormat]}
                  </button>
                }
              >
                {FORMAT_NAMES.map(([value, label, example]) => (
                  <Item key={value} checked={activeFormat === value} end={example} onSelect={() => format({ format: value === "auto" ? null : value })}>
                    {label}
                  </Item>
                ))}
              </Menu>
              <Menu
                tip="Rows"
                width={228}
                align="end"
                refocus={gridFocus}
                trigger={
                  <button type="button" className="ib" aria-label="Rows">
                    <Icon name={RowInsertIcon} />
                  </button>
                }
              >
                <div className="menu-label">{rowsText(sel)}</div>
                <Item icon={InsertRowUpIcon} disabled={picked === MAX_ROWS} onSelect={() => rowsAt("above")}>
                  Insert {picked === 1 ? "a row" : `${picked} rows`} above
                </Item>
                <Item icon={InsertRowDownIcon} disabled={sel.r2 + picked >= MAX_ROWS} onSelect={() => rowsAt("below")}>
                  Insert {picked === 1 ? "a row" : `${picked} rows`} below
                </Item>
                <Item icon={DeleteRowIcon} onSelect={() => rowsAt("delete")}>
                  Delete {picked === 1 ? "this row" : "these rows"}
                </Item>
              </Menu>
              <Menu
                tip="Sort"
                width={228}
                align="end"
                refocus={gridFocus}
                trigger={
                  <button type="button" className="ib" aria-label="Sort">
                    <Icon name={SortByDown02Icon} />
                  </button>
                }
              >
                <div className="menu-label">{toSort ? sortLabel(toSort.g, toSort.totals, active.c) : "Nothing to sort under row 1 yet"}</div>
                <Item disabled={!toSort} onSelect={() => sort(false)}>
                  A to Z, smallest first
                </Item>
                <Item disabled={!toSort} onSelect={() => sort(true)}>
                  Z to A, largest first
                </Item>
              </Menu>
            </div>
          ) : (
            <div className="pill">{tryButton}</div>
          )
        }
      />
      <input
        ref={fileInput}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importCsv(file).catch((err: unknown) => setProblem(errorText(err)));
        }}
      />
      <div className="sheet-formula">
        <div className="field">
          <input
            aria-label="Go to a cell or range"
            spellCheck={false}
            value={name ?? rangeText(sel)}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => setName(undefined)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setName(undefined);
                focusGrid();
              } else if (e.key === "Enter") {
                // The focus moves into the grid's field, where this Enter would still put a line.
                e.preventDefault();
                const g = parseRange(e.currentTarget.value);
                if (!g) return setProblem(`Go to a cell (B3), a range (A1:C9), columns (A:C) or rows (2:5), up to ${addr(MAX_ROWS - 1, MAX_COLS - 1)}.`);
                if (!hold({ do: "goto", g, n: moves.n })) {
                  if (!commit()) return;
                  selectRange(g);
                }
                setName(undefined);
                focusGrid();
              }
            }}
          />
        </div>
        <div className="field">
          <textarea
            rows={1}
            wrap="off"
            aria-label={`Contents of ${activeKey}`}
            spellCheck={false}
            readOnly={!canEdit}
            value={editing ? editing.text : (activeCell?.input ?? "")}
            placeholder={canEdit ? "A value, or a formula: =SUM(A1:A9)" : ""}
            onFocus={() => canEdit && !editingRef.current && (waits() ? focusGrid() : setEditing(activeEdit("bar")))}
            ref={barInput}
            onChange={(e) => setEditing({ ...(editingRef.current ?? activeEdit("bar")), text: e.target.value, pointing: undefined })}
            onKeyDown={(e) => composes(e) || editKey(e)}
            onBlur={() => editingRef.current?.from === "bar" && commit()}
          />
        </div>
      </div>

      <div
        ref={scroller}
        tabIndex={-1}
        role="region"
        aria-label="Sheet"
        aria-describedby="sheet-at"
        className="sheet-scroll"
        onFocus={(e) => e.target === e.currentTarget && pointer.current === "mouse" && focusGrid()}
        onKeyDown={onGridKey}
        onPointerDown={onPointerDown}
        onPointerOver={(e) => {
          const p = dragging.current || pointingDrag.current ? cellAt(e.target) : undefined;
          if (!p) return;
          const pointing = pointingDrag.current ? editingRef.current?.pointing : undefined;
          if (pointing) {
            if (rangeText(span(pointing.anchor, p)) !== rangeText(pointing.g)) point(editingRef.current!, pointing, pointing.anchor, p);
          } else if (dragging.current && (p.r !== corner.r || p.c !== corner.c)) setCorner(p);
        }}
        onClick={onClick}
        onDoubleClick={(e) => {
          const p = cellAt(e.target);
          if (p && pointer.current === "mouse" && !hold({ do: "edit" })) startEdit();
        }}
      >
        <div style={{ position: "relative", width: lefts[MAX_COLS], height: HEAD_H + MAX_ROWS * ROW_H }}>
          <table className="sheet" style={{ width: lefts[MAX_COLS] }}>
            <colgroup>
              <col style={{ width: HEAD_W }} />
              {Array.from({ length: MAX_COLS }, (_, c) => (
                <col key={c} style={{ width: widthOf(c) }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th aria-label="Select all" onPointerDown={(e) => selectHeader(e, {})} />
                {Array.from({ length: MAX_COLS }, (_, c) => (
                  <th key={c} scope="col" className={cx(c >= sel.c1 && c <= sel.c2 && "on")} onPointerDown={(e) => selectHeader(e, { c })}>
                    {colName(c)}
                    {canEdit && <span className="sheet-resize" aria-hidden data-on={resizing?.c === c || undefined} onPointerDown={(e) => startResize(e, c)} />}
                  </th>
                ))}
              </tr>
            </thead>
            <Rows first={first} last={last} cells={trial.cells} values={trial.values} on={rowsOn} />
          </table>
          {(sel.r1 !== sel.r2 || sel.c1 !== sel.c2) && <div className="sheet-sel" style={rectOf(sel)} />}
          <div className="sheet-active" style={rectOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c })} />
          {trial.trying?.nums.map((num) => {
            const p = parseAddr(trial.here(num) ?? "");
            return p && <div key={num.id} className="sheet-try" style={rectOf(span(p, p))} />;
          })}
          {editing?.pointing && <div className="sheet-point" style={rectOf(editing.pointing.g)} />}
          <textarea
            rows={1}
            wrap="off"
            aria-label={inCell ? `Edit ${editing?.key ?? activeKey}` : "Sheet"}
            aria-describedby={inCell ? undefined : "sheet-at"}
            spellCheck={false}
            readOnly={!canEdit && !editing}
            className={cx("sheet-field", inCell && "sheet-editor", activeCell?.bold && "bold")}
            style={{ ...rectOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c }), ...(inCell && { width: editorWidth }) }}
            value={fieldText}
            ref={editorInput}
            onChange={(e) => onFieldText(e.target.value)}
            onCompositionStart={() => (composition.current = { opened: !editingRef.current })}
            onCompositionEnd={onCompositionEnd}
            onBlur={() => editingRef.current?.from === "cell" && commit()}
          />
        </div>
      </div>

      <p id="sheet-at" className="sr-only" aria-live="polite">
        {activeKey} {activeCell ? display(activeCell, activeValue) : "empty"}
      </p>
      {problem ? (
        <footer className="sheet-status">
          <p role="alert" className="sheet-error">
            {problem}
          </p>
        </footer>
      ) : (
        activeError && (
          <footer className="sheet-status">
            <p className="sheet-error">
              {activeKey}: {activeError.message}
            </p>
          </footer>
        )
      )}
      {trial.trying && <TryPanel key={trial.trying.id} trial={trial} cells={cells} values={values} active={activeKey} canEdit={canEdit} onKeep={keepTried} onBack={stopTrying} />}
      <Toasts connection={connection} canEdit={canEdit} />
    </main>
  );
}

/** The rows the rows menu acts on: "Row 3", "Rows 3–5". */
const rowsText = (g: Range) => (g.r1 === g.r2 ? `Row ${g.r1 + 1}` : `Rows ${g.r1 + 1}–${g.r2 + 1}`);

/** What the sort menu says it moves: "A2:C5, by column B", and the totals it leaves ("; the total in row 6 stays"). */
function sortLabel(g: Range, totals: number, col: number): string {
  const rows = `${rangeText(g)}, by column ${colName(col)}`;
  if (!totals) return rows;
  return totals === 1 ? `${rows}; the total in row ${g.r2 + 2} stays` : `${rows}; the totals in rows ${g.r2 + 2}–${g.r2 + 1 + totals} stay`;
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Sheet worker={worker} />;
  return (
    <>
      <FileBar />
      <div className="alone" role="alert">
        <p>{problem}</p>
      </div>
    </>
  );
}

void openAppFile("Sheets", "Open a sheet from Alto's Home, or make one with New file.").then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
