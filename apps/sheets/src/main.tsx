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
// Sheets and Excel put on the clipboard, and a copy is an HTML table too; a copy from this page pastes its formulas, their references moved.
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
import "alto-ui/caret-in-sight";
import { errorText } from "alto-ui/error-text";
import { FileBar } from "alto-ui/file-bar";
import { textOf } from "alto-ui/file-text";
import { useHere } from "alto-ui/here";
import { commitFirst, composing, escapes, shortcutKey } from "alto-ui/keys";
import { cx, Icon, IconButton, Item, Menu, Toasts, useNarrow, Waiting } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { keepScroll } from "alto-ui/places";
import { onPageAway } from "alto-ui/on-page-away";
import { saveName } from "alto-ui/save-name";
import { RefusedWords } from "alto-ui/unsaved";
import { useRefusedWords } from "alto-ui/use-refused-words";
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
  type RefObject,
} from "react";
import { StatewireSendError, useStatewire, type Statewire } from "statewire";
import { formatRows } from "../../shared/format-rows";
import { showApp } from "../../shared/show-app";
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
  copiedAfter,
  DEFAULT_WIDTH,
  display,
  calculator,
  inputAfter,
  inReference,
  MAX_COLS,
  MAX_ROWS,
  MAX_WIDTH,
  merged,
  MONEY_CHARS,
  MIN_WIDTH,
  movesSince,
  movingRows,
  currencies,
  parseAddr,
  picksRows,
  parseRange,
  rangeText,
  Refused,
  inRange,
  pickedAfter,
  rangeAfter,
  rowAfter,
  sameCell,
  SheetError,
  shift,
  sortArea,
  sorting,
  span,
  spelling,
  onFormulaFault,
  typingAfter,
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
  type Signs,
  type Values,
} from "../shared/sheet";
import { asInput, asText, asTyped, fromCommas, inputsOf, pastedRows } from "./csv";
import { createHistory, type Made, type Step } from "./history";
import { useLeft } from "./left";
import { GONE, NOT_ALL, OTHER_CELL, PICK_AGAIN, useRowMoves } from "./rows";
import { TryPanel, useTrying } from "./try";

onFormulaFault((what) => alto.reportError("formula-fault", what));

/** A row's height, the column letters' row, and the row numbers' column, in CSS pixels. */
const ROW_H = 28;
const HEAD_H = 28;
const HEAD_W = 48;
/** Rows drawn past the ones in view, each way, so a quick scroll doesn't show them missing. */
const OVERSCAN = 8;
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
/** A key as the grid's key handling reads it: a real one, or one held while rows were on their way. */
type Key = { key: string; code: string; keyCode: number; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; preventDefault: () => void };
/** What the sort menu said as it was pressed: a sort that waits is still that one. */
type Sorting = { descending: boolean; header: boolean; leave: boolean };

/**
 * What is typed in the grid's field while rows are on their way. The field is the browser's then, as in any text box, until
 * something else is done: `at` is the selection it was left with. `base`: what F2 or Enter opened; without it, the cell is
 * typed over. No text: a composition that was cancelled.
 */
type Draft = { do: "draft"; text?: string; base?: string; at?: [start: number, end: number] };

/**
 * One thing done in the grid while this page's own rows were on their way, to be done once they are here. A cell is
 * named as the page showed it then (`n`: the count of row moves it had), and found again from there.
 */
type Waiting =
  | { do: "key"; key: Key }
  | Draft
  | { do: "save" }
  | { do: "press"; p: Pos; shift: boolean; n: number }
  | { do: "tap"; p: Pos; n: number }
  | { do: "edit" }
  | { do: "header"; at: { r?: number; c?: number }; shift: boolean; n: number }
  | { do: "goto"; g: Range; n: number }
  | { do: "rows"; where: "above" | "below" | "delete" }
  | { do: "sort"; as: Sorting }
  | { do: "format"; change: Change }
  | { do: "replay"; back: boolean };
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
  pointing?: { at: number; length: number; anchor: Pos; g?: Range };
  /** What its cell said as it was opened, or as it was last written from here: another text there is somebody else's. */
  saw: Said;
  /** Written while it is open (keep): what the cell said before that, for Escape, and the step to undo. */
  kept?: { before: Said; step?: Made };
  /** Somebody else's text in the cell that the person was told of: Enter puts theirs over it. */
  met?: string;
};
/** What a cell said at `seen` row moves. */
type Said = { key: string; seen: number; input: string };
/** What this page put on the clipboard last, to paste as cells (formulas, bold, format) rather than as text. `seen`: how many row moves the sheet had then. */
type Copied = { id: string; seen: number; g: Range; cells: (Cell | undefined)[][]; cut: boolean };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** The keys that do something in the grid by themselves. */
const GRID_KEY = /^(.|Arrow.+|Page.+|Home|End|Tab|Enter|F2|Delete|Backspace)$/;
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

/** Cells as the HTML table that an editor of words, as Pages is, pastes as a table. Excel would start a row at a plain <br>. */
const asTable = (rows: string[][]) => {
  const words = (cell: string) => cell.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\r\n?|\n/g, '<br style="mso-data-placement:same-cell">');
  return `<table>${rows.map((row) => `<tr>${row.map((cell) => `<td>${words(cell)}</td>`).join("")}</tr>`).join("")}</table>`;
};

/** The page's copy of a command's change, made the moment it's sent, by the host's own rules (sheet.ts). */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "setWidth") {
    const [column, width, expected] = command.params;
    const name = String(column).toUpperCase();
    if (expected !== undefined && expected !== (draft.widths[name] ?? DEFAULT_WIDTH)) return;
    if (Number.isFinite(width)) draft.widths[name] = Math.round(clamp(width, MIN_WIDTH, MAX_WIDTH));
    return;
  }
  // Only changes of cells are shown before the file answers, by the same plan as the host makes (sheet.ts). Rows move
  // when the file has moved them: the count of row moves on this page is then always one the file had, so a change
  // sent right behind the page's own insert names a count that means the same to the file, whoever's move reached it
  // first. (A count that included the page's own unanswered move meant somebody else's move to the file.)
  let plan: Plan;
  try {
    if (command.method === "write") {
      const [changes, expected, seen] = command.params;
      // Not counted: reading every cell of a draft makes a draft of each. The file counts.
      plan = writing(draft, changes, expected, seen, false);
    } else if (command.method === "clear") plan = clearingRange(draft, ...command.params);
    else return;
  } catch (e) {
    // The file will refuse it with the same sentence.
    if (e instanceof Refused) return;
    throw e;
  }
  applyChanges(draft.cells, plan.changes);
}

// Measured once in the page: a canvas knows no tabular digits, and to measure each cell would slow scrolling.
function numberWidths(weight: number) {
  const sample = document.createElement("span");
  sample.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font-size:13px;font-variant-numeric:tabular-nums;font-weight:${weight}`;
  const chars = [...new Set(`0123456789.,${MONEY_CHARS}%+-eE…`)].map((char) => {
    const span = document.createElement("span");
    span.textContent = char;
    sample.append(span);
    return span;
  });
  document.body.append(sample);
  const widths = Object.fromEntries(chars.map((span) => [span.textContent, span.getBoundingClientRect().width]));
  sample.remove();
  return widths;
}

/** A number as it fits its column, never cut so that it reads as another: ### when it can't. */
function fitNumber(text: string, width: number, widths: Record<string, number>) {
  const room = width - 11; // 4px left, 6px right and the right border.
  const fits = (part: string) => [...part].reduce((sum, char) => sum + (widths[char] ?? 13), 0) <= room;
  if (fits(text)) return text;
  const spelled = spelling(text);
  if (!spelled) return "###";
  const { sign, before, digits: mantissa, power, percent, behind } = spelled;
  if (power) {
    // Read as text: 1e310% is a number, and 1e310 is past the largest there is.
    const [whole, part = ""] = mantissa.split(".");
    const digits = `${whole}${part}`.replace(/^0+/, "");
    const first = BigInt(power.slice(1)) + BigInt(digits.length - 1 - part.length);
    for (let n = Math.min(digits.replace(/0+$/, "").length - 1, 13); n >= 0; n--) {
      // 9.96 becomes 10.0, which is one power more.
      const [short, more] = Number(`${digits[0]}.${digits.slice(1)}`).toExponential(n).split("e");
      const to = first + BigInt(more!);
      const shorter = `${sign}${before}${short}e${to < 0n ? "" : "+"}${to}${percent}${behind}`;
      if (fits(shorter)) return shorter;
    }
    const zero = `${sign}${before}0${percent}${behind}`;
    return !digits && fits(zero) ? zero : "###";
  }
  // The styles cut decimals, with an ellipsis. Whole digits, and a % or a currency at the end, can't go.
  const dot = mantissa.includes(".") ? text.length - mantissa.length + mantissa.indexOf(".") : 0;
  return dot > 0 && !percent && !behind && fits(`${text.slice(0, dot + 1)}…`) ? text : "###";
}

/** What a row draws its cells from: the sheet, each column's left edge, and the widths of a number's characters. */
type Drawn = { cells: Cells; values: Values; signOf: Signs; lefts: number[]; widths?: Record<string, number>[] };

/**
 * A row: each cell's text as it shows, a number to the right, an error in red with why in the footer; its number lit when
 * it is selected (`on`). On its own, so a scroll draws only the rows that come into view, and a move of the selection only
 * the ones it lights or leaves.
 */
const Row = memo(function Row({ r, on, cells, values, signOf, lefts, widths }: Drawn & { r: number; on: boolean }) {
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
    const text = display(cell, v, signOf(key));
    tds.push(
      <td
        key={c}
        className={cx(typeof v === "number" && "num", (typeof v === "boolean" || error) && "mid", cell.bold && "bold", error && "err")}
        aria-description={error ? v.message : undefined}
      >
        {typeof v === "number" && widths ? fitNumber(text, lefts[c + 1]! - lefts[c]!, widths[cell.bold ? 1 : 0]) : text}
      </td>,
    );
  }
  return (
    <tr data-r={r}>
      <th scope="row" className={cx(on && "on")}>
        {r + 1}
      </th>
      {tds}
    </tr>
  );
});

/** The rows in view in `scroller`, which it follows itself: a scroll draws nothing else. `on`: the first and last row selected. */
const Rows = memo(function Rows({ scroller, on, ...drawn }: Drawn & { scroller: RefObject<HTMLDivElement | null>; on: [number, number] }) {
  const [view, setView] = useState({ top: 0, height: 800 });
  const [widths, setWidths] = useState<Record<string, number>[]>();
  useLayoutEffect(() => {
    const measure = () => setWidths([numberWidths(400), numberWidths(500)]);
    measure();
    if (document.fonts.status === "loading") void document.fonts.ready.then(measure);
  }, []);
  // The rows in view follow the scroll and the grid's size.
  useEffect(() => {
    const s = scroller.current!;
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
  }, []);
  const first = clamp(Math.floor(view.top / ROW_H) - OVERSCAN, 0, MAX_ROWS - 1);
  const last = clamp(Math.ceil((view.top + view.height) / ROW_H) + OVERSCAN, 0, MAX_ROWS - 1);
  const rows = [];
  for (let r = first; r <= last; r++) rows.push(<Row key={r} r={r} on={r >= on[0] && r <= on[1]} {...drawn} widths={widths} />);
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
  const signOf = useMemo(() => currencies(cells), [cells]);
  /** Refusals that the panel for trying numbers shows. */
  const saidInPanel = useRef(new WeakSet<object>());
  /** The numbers being tried (try.tsx), and the sheet with them in it: what is drawn. Changes, undo and the file go by `cells`. */
  const trial = useTrying(cells, values, moves);
  const narrow = useNarrow();

  const [active, setActive] = useState<Pos>({ r: 0, c: 0 });
  const [corner, followCorner] = useState<Pos>({ r: 0, c: 0 });
  /** How many times a selection was made or changed here: an Undo or Redo that waited for the file leaves one from since its press alone. */
  const selections = useRef(0);
  /** The row moves since then that deleted, sorted or parted the rows selected, by their numbers, and which row moves are this page's own. */
  const parted = useRef<number[]>([]);
  const own = useRef(new Set<number>());
  const setCorner = (to: Pos) => {
    selections.current++;
    parted.current = [];
    followCorner(to);
  };
  /** Whether somebody else took the rows selected away from under the selection: what is done to it would be done to rows nobody picked. */
  const astray = () => canEdit && parted.current.some((n) => !own.current.has(n));
  /** The same, and says so, for what isn't done then. */
  function pickAgain() {
    if (!astray()) return false;
    setProblem(PICK_AGAIN);
    return true;
  }
  const sel = span(active, corner);
  const activeKey = addr(active.r, active.c);
  const [editing, setEditingState] = useState<Editing>();
  /** The edit as a ref: a commit and the blur that follows it see the same one, so it commits once. */
  const editingRef = useRef<Editing>(undefined);
  /** The edit as the person last left it: its references follow the rows moved since from there, so one to a row deleted and put back meanwhile reads as it did. That is while the sheet knows the moves since, and the edit's own row is there. */
  const typedEdit = useRef<Editing>(undefined);
  const setEditing = (next: Editing | undefined, followed = false) => {
    const was = editingRef.current;
    const e = next && was && !next.text.includes(next.initial) ? { ...next, typed: true } : next;
    editingRef.current = e;
    if (!followed) typedEdit.current = e;
    // The field is emptied, which ends a composition in it, in Chromium without a word.
    if (!e) (composition.current = undefined), (barComposing.current = false);
    setEditingState(e);
  };
  const [name, setName] = useState<string>();
  const [problem, setProblem] = useState<string>();
  /** How the numbers of the CSV just imported were read. */
  const [read, setRead] = useState<string>();
  /** Whether row 1 names the columns, so a sort of the whole table leaves it there. */
  const [header, setHeader] = useState(true);
  /** Whether a sort leaves what it takes for totals: each time the menu opens, yes. */
  const [leave, setLeave] = useState(true);
  const [resizing, setResizing] = useState<{ c: number; w: number }>();
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const copied = useRef<Copied>(undefined);
  /** Where a keyboard move went, for the grid to scroll to. */
  const follow = useRef<Pos>(undefined);
  const dragging = useRef(false);
  /** The column a run of Tabs began in: Enter after it goes to the next row there, as a table is typed row by row. Any other move ends the run. */
  const tabFrom = useRef<number>(undefined);
  /** What the person points with. Under a finger or a pen the grid itself takes the focus, since a text field would bring up the keyboard. */
  const pointer = useRef(matchMedia("(pointer: coarse)").matches ? "touch" : "mouse");
  /** The last press was on a column's edge: the click it ends in, which can land beside the edge, picks nothing. */
  const onEdge = useRef(false);
  /** A composition under way in the grid's field, and whether it opened the edit it is in. */
  const composition = useRef<{ opened: boolean }>(undefined);
  /** Whether one is under way in the bar. */
  const barComposing = useRef(false);
  /** What the selected cell will say once the rows just sent are here, for F2 and Enter to open until then. */
  const expected = useRef<string>(undefined);
  /** The text boxes an edit happens in (the first is the field that holds the grid's focus), the caret (or selection) to put in the one in use after a click adds a reference or its formula follows moved rows, and whether a drag is changing it. */
  const editorInput = useRef<HTMLTextAreaElement>(null);
  const barInput = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<[start: number, end: number, direction?: "forward" | "backward" | "none"]>(undefined);
  const pointingDrag = useRef(false);
  /** The sheet's row moves this page has followed: from those it had as it opened. */
  const followed = useRef(state?.moves.n);

  const words = useRefusedWords();
  const left = useLeft(worker.id, state && { cells, moves }, (key, input) => words.add(new Error(`You were typing this in ${key} as the page closed, and the sheet doesn't say it.`), { [key]: `${key}\t${input}` }));
  /** Whether a restart now would lose something. */
  const unsaved = useRef<() => boolean>(undefined);
  unsaved.current = () => !!words.refused || outbox.entries.length > 0 || trial.changed || !!live() || (!!editingRef.current && writes(editingRef.current));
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

  useLayoutEffect(() => (state ? keepScroll(worker.id, scroller.current!) : undefined), [!state]);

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

  /** Counts the times somebody else deleted, sorted or parted the picked rows under an open menu that acts on them: it closes, rather than act on rows nobody picked. */
  const [lost, setLost] = useState(0);
  const menuOpen = useRef<"format" | "rows" | "sort">(undefined);
  const opens = (menu: "format" | "rows" | "sort") => (open: boolean) => {
    if (open) menuOpen.current = menu;
    else if (menuOpen.current === menu) menuOpen.current = undefined;
  };
  // A menu goes with the toolbar without saying that it closed.
  useEffect(() => {
    if (!canEdit) menuOpen.current = undefined;
  }, [canEdit]);
  // Rows somebody else moved take the selection and an open edit with them.
  useLayoutEffect(() => {
    const from = followed.current;
    const since = movesSince(moves, from);
    followed.current = state?.moves.n;
    if (from !== undefined && !(since && rangeAfter(sel, since))) {
      for (let n = from + 1; n <= moves.n; n++) parted.current.push(n);
      // From one cell, Sort takes the table and not its row.
      if (menuOpen.current && (menuOpen.current !== "sort" || picksRows(sel))) {
        menuOpen.current = undefined;
        setLost((n) => n + 1);
      }
    }
    if (!since?.length) return;
    followRows();
    const [r1, r2] = pickedAfter(sel.r1, sel.r2, since);
    setActive({ ...active, r: active.r === sel.r1 ? r1 : r2 });
    followCorner({ ...corner, r: corner.r === sel.r2 ? r2 : r1 });
  }, [moves.n, !state]);

  const { waits, hold: wait, last, forget, sendRows, sendSort, dropped } = useRowMoves<Waiting>({
    moves,
    commands,
    selectRange,
    setProblem,
    redraw,
    composing: () => !!composition.current && !!editingRef.current,
    handle: doWaiting,
    lost: strand,
    focus: () => {
      if (!editingRef.current) focusGrid();
    },
    own: (n) => own.current.add(n),
  });

  /** What is being typed in the field while rows are on their way. */
  function live(): Draft | undefined {
    const w = last();
    return w?.do === "draft" && !w.at ? w : undefined;
  }

  /** Whether the grid's field, or the bar, is a text box now: an edit is open, or its text waits for rows. The clipboard, and the keys it has, are its own. */
  const typing = () => !!editingRef.current || !!live();

  function hold(action: Waiting, another = false, rows?: Range) {
    const draft = live();
    if (!wait(action, another, rows)) return false;
    if (draft) draft.at = [editorInput.current!.selectionStart, editorInput.current!.selectionEnd];
    redraw();
    return true;
  }

  // An edit that a key or a click opened, or a reference a click put in: the caret goes after the text. While the field
  // has what was typed after that, it is kept for where that goes (openDraft).
  useLayoutEffect(() => {
    if (editing && live()) return;
    const at = caret.current;
    const input = (editing?.from === "bar" ? barInput : editorInput).current;
    caret.current = undefined;
    if (at === undefined || !input) return;
    input.setSelectionRange(...at);
    if (at[1] === input.value.length) input.scrollTop = input.scrollHeight;
  });

  /** How the open edit's formula is read as rows move: one only looked at is still the cell's own. */
  const halfOf = (e: { text: string; initial: string }) => (e.text === e.initial ? "saved" : "typed");

  /** Moves the open edit, and its formula's references, with the rows moved since it was right. */
  function followRows() {
    const e = editingRef.current;
    // A composition would end if its field changed under it: the edit follows once it ends (composedIn).
    if (!e || composition.current || barComposing.current) return;
    // From where the edit was right, not from the last move: an edit whose row was deleted stays without a cell
    // when another row moves after, and finds its cell again if the delete is undone.
    const since = movesSince(moves, e.seen);
    const key = since?.length && addrAfter(e.key, since);
    if (!key) return;
    const input = (e.from === "bar" ? barInput : editorInput).current;
    // The digits still to come belong to the reference as it was: the edit follows once the caret leaves it (onSelect), or as it is saved (settled).
    if (input && !e.pointing && input.selectionStart === input.selectionEnd && inReference(e.text, input.selectionStart)) return;
    const typed = typedEdit.current!;
    const fromTyped = movesSince(moves, typed.seen);
    // Typed longer ago than moves are kept: from what it shows, which is then the edit to follow from.
    const [was, from] = fromTyped ? [typed, fromTyped] : [e, since];
    const p = e.pointing;
    const next = typingAfter(e.text, inputAfter(was.text, from, was.key, undefined, halfOf(was)), [input?.selectionStart ?? 0, input?.selectionEnd ?? 0, p?.at ?? 0, p ? p.at + p.length : 0]);
    const [start, stop, at, end] = next.at as [number, number, number, number];
    if (input && next.text !== e.text) caret.current = [start, stop, input.selectionDirection];
    // Its cells deleted, it reads #REF! and has no range. The next click still replaces it, and an undo gives its cells back.
    const g = p && parseRange(next.text.slice(at, end));
    const first = was.pointing;
    const anchor = g && first?.g ? { r: first.anchor.r === first.g.r1 ? g.r1 : g.r2, c: first.anchor.c } : p?.anchor;
    const pointing = p && anchor && { at, length: end - at, g, anchor };
    setEditing({ ...e, key, seen: moves.n, initial: inputAfter(was.initial, from, was.key), text: next.text, pointing }, !!fromTyped);
  }

  /** A composition in the open edit has ended with `text` in its field: the edit follows the rows moved meanwhile. */
  function composedIn(text: string) {
    const e = editingRef.current;
    if (!e || e.seen === moves.n) return;
    if (e.text !== text) setEditing({ ...e, text, pointing: undefined });
    followRows();
  }

  /** The open edit to save: with every reference where its cell is now, also one that waited for the caret or a composition (followRows), at its own cell's address by now: "" where its row is gone. */
  function settled(): Editing | undefined {
    const e = editingRef.current;
    const since = e && movesSince(moves, typedEdit.current!.seen);
    const typed = typedEdit.current!;
    return since ? { ...e, key: cellOf(e) ?? "", seen: moves.n, text: inputAfter(typed.text, since, typed.key, undefined, halfOf(typed)), initial: inputAfter(typed.initial, since, typed.key) } : e;
  }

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
  function selectRange(g: Range, scroll = true) {
    setActive({ r: g.r1, c: g.c1 });
    setCorner({ r: g.r2, c: g.c2 });
    if (scroll) follow.current = { r: g.r1, c: g.c1 };
    tabFrom.current = undefined;
  }

  const [history] = useState(() =>
    createHistory(redraw, (e) => {
      if (saidInPanel.current.has(e as object)) return;
      setProblem(`${errorText(e)}${dropped.current ? " What you did after it wasn't done." : ""}`);
      dropped.current = false;
    }),
  );
  const { track } = history;

  /**
   * Sends a change of cells, kept to undo, and answers what the file does; nothing when no cell changes. `expected`: only
   * while the cells are as they are here, which somebody may be changing right now. `over`: one step to undo with that one.
   */
  function perform(changes: Changes, expected = false, over?: Made) {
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
    const sent = commands.write(changes, expected ? before : undefined, n).then((): Step => ({ kind: "cells", before, after, n }));
    sent.catch((e: unknown) => {
      const written: Record<string, string> = {};
      for (const [key, { input }] of Object.entries(changes)) if (input?.trim()) written[key] = `${key}\t${input}`;
      words.add(e, written);
    });
    return Object.assign(sent, { step: track(sent, over) });
  }

  function replay(back: boolean) {
    if (!canEdit || hold({ do: "replay", back }) || !commit()) return;
    const made = selections.current;
    const show = (g: Range) => {
      if (selections.current !== made || typing()) return;
      selectRange(g);
      // Its own doesn't count, so the next of several presses shows its cells too.
      selections.current = made;
    };
    history.replay(back, { commands, getState, selectRange: show, setProblem, own: (n) => own.current.add(n) });
  }

  const activeInput = () => cells[activeKey]?.input ?? "";

  function activeEdit(from: Editing["from"], text?: string, arrows = false): Editing {
    // Textareas use LF for both the value and caret offsets. An unchanged edit must leave the stored line endings alone.
    const initial = (trial.cells[activeKey]?.input ?? "").replace(/\r\n?/g, "\n");
    return { key: activeKey, seen: moves.n, initial, text: text ?? initial, arrows, from, typed: text !== undefined, saw: { key: activeKey, seen: moves.n, input: activeInput() } };
  }

  function startEdit(text?: string, arrows = false) {
    if (editingRef.current) return;
    if (!canEdit) return setProblem("You can view this sheet. Its owner and editors change it.");
    if (pickAgain()) return;
    openEdit(text, arrows);
    const end = editingRef.current!.text.length;
    caret.current = [end, end];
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
    const draft = live();
    if (draft) (draft.text = text), redraw();
    else if (waits()) hold({ do: "draft", text });
    else if (!e) {
      // Firefox tells of a composition that was cancelled once more, after it closed the edit.
      if (text && !pickAgain()) openEdit(text, true);
    } else if (e.from === "cell") setEditing({ ...e, text, pointing: undefined });
  }

  /** `text`: what the field has now. In Firefox the input event for the last of it comes only after this. */
  function onCompositionEnd(text: string) {
    const opened = composition.current?.opened;
    composition.current = undefined;
    const draft = live();
    if (draft) (draft.text = opened && !text ? undefined : text), redraw();
    // Cancelled: the edit it opened goes too, or leaving the cell would empty it.
    else if (opened && editingRef.current?.from === "cell" && !text) endEdit();
    else composedIn(text);
  }

  /** Ends a composition before a click moves the selection, as leaving a text box does: its text stays in its cell. One that puts a reference in goes on. */
  function endComposition() {
    const input = editorInput.current;
    const edit = editingRef.current;
    if (!composition.current || !input || (edit && referenceSpot(edit))) return;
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

  /** The cell of an open edit, where the rows moved since have it; undefined when they took it with them. */
  function cellOf({ key, seen }: { key: string; seen: number }): string | undefined {
    const since = movesSince(moves, seen);
    return since && addrAfter(key, since);
  }

  /** What a cell said then, as its formula reads after the rows moved since. */
  const readNow = ({ key, seen, input }: Said) => inputAfter(input, movesSince(moves, seen) ?? [], key);

  /** What somebody else wrote in the cell of an open edit meanwhile, unless it is what the person typed. */
  function theirs(e: Editing, key: string): string | undefined {
    const now = cells[key]?.input ?? "";
    return now === readNow(e.saw) || now === asTyped(e.text) ? undefined : now;
  }

  /**
   * The page is hidden or has lost the keyboard: writes what the open edit says by now, as nothing may run here again. The
   * edit stays open, for the person to type on. What the file doesn't have then is in this browser for the next page (left.ts).
   */
  function keep() {
    const e = settled();
    const draft = e ? undefined : live();
    if (draft?.text) return void left.keep(activeKey, moves.n, asTyped(draft.text));
    if (!e || !writes(e)) return;
    const input = asTyped(e.text);
    const saved = left.keep(e.key || editingRef.current!.key, e.seen, input);
    const key = cellOf(e);
    if (!canEdit || !key || theirs(e, key) !== undefined || checkChanges(cells, { [key]: { input } }).problems.length) return;
    const was = editingRef.current!;
    const sent = perform({ [key]: { input } }, true, was.kept?.step);
    const kept = { before: was.kept?.before ?? was.saw, step: sent?.step ?? was.kept?.step };
    const saw = { key, seen: moves.n, input };
    // What is typed from here on is what there is to write.
    const typed = typedEdit.current!;
    setEditing({ ...was, initial: was.text, saw, kept }, true);
    typedEdit.current = { ...typed, initial: typed.text, saw, kept };
    if (sent) sent.then(saved, () => undefined);
    else saved();
  }

  /**
   * The caret left a field: `save`s what is typed in it. Where the whole page lost the keyboard, as with a look at another tab,
   * the edit stays open: the person types on in the same cell. Only after the event do browsers say which it is, and by then something else may have saved it.
   */
  function leftField(save: () => unknown) {
    const edit = editingRef.current;
    setTimeout(() => editingRef.current === edit && (document.hasFocus() ? save() : keep()));
  }

  /** Ends the edit, saving its text if it has something to write. `over`: also over what somebody else wrote there meanwhile, once the person was told of it. */
  function commit(over = false) {
    const e = settled();
    if (!e) return true;
    const key = cellOf(e);
    if (writes(e)) {
      if (!key) {
        setProblem(OTHER_CELL);
        return false;
      }
      const met = theirs(e, key);
      if (met !== undefined && !(over && e.met === met)) {
        setEditing({ ...editingRef.current!, met }, true);
        setProblem(`${key} ${met ? `says "${met.length > 40 ? `${met.slice(0, 40)}…` : met}"` : "is empty"} now: somebody else changed it while you typed. Press Enter to put yours in its place, or Escape to keep theirs.`);
        return false;
      }
      const changes = { [key]: { input: asTyped(e.text) } };
      const [problem] = checkChanges(cells, changes).problems;
      if (problem || !canEdit) {
        setProblem(`${problem ?? "You can no longer edit this sheet."} Keep a copy or press Escape to discard the edit.`);
        return false;
      }
      perform(changes, true, e.kept?.step);
    }
    endEdit();
    return true;
  }

  function endEdit() {
    left.drop();
    setEditing(undefined);
  }

  function cancel() {
    const e = editingRef.current;
    const key = e?.kept && cellOf(e);
    // What was written while it was open goes too, unless somebody has written there since.
    if (key && canEdit && (cells[key]?.input ?? "") === readNow(e.saw)) perform({ [key]: { input: readNow(e.kept!.before) } }, true, e.kept!.step);
    endEdit();
    focusGrid();
  }

  /** Every cell in the selection gets `change` (cut down to the cells in use: inUse). */
  function format(change: Change) {
    if (!canEdit || hold({ do: "format", change }) || pickAgain()) return;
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

  function sort(as: Sorting) {
    if (hold({ do: "sort", as }, true) || (picksRows(sel) && pickAgain()) || !commit()) return;
    const { descending, header, leave } = as;
    const g = sortArea(cells, sel, active.c, header, leave)?.g;
    const changes = g && sorting(cells, g, active.c, descending);
    if (!changes || !canEdit || !Object.keys(changes).length) return;
    expect(changes, activeKey);
    track(sendSort(g, active.c, descending));
  }

  /** The rows menu: as many rows as are selected, put in above or below them, or those rows deleted. */
  function rowsAt(where: "above" | "below" | "delete") {
    if (hold({ do: "rows", where }, true, sel) || pickAgain()) return;
    const n = sel.r2 - sel.r1 + 1;
    if (where === "above") moveRows(sel.r1, n);
    else if (where === "below") moveRows(sel.r2 + 1, n);
    else moveRows(sel.r1, -n);
  }

  /** Inserts `count` empty rows before row `at` (from 0), or with a negative `count`, deletes the rows from it: one step to undo, made of what the file answers. */
  function moveRows(at: number, count: number) {
    if (!canEdit || !commit()) return;
    const moved = movingRows(cells, at, count, true);
    if ("problem" in moved) return setProblem(moved.problem);
    if (!Object.keys(moved.changes).length) return;
    expect(moved.changes, addr(at, active.c));
    track(sendRows(at, count, active.c));
  }

  /** Once `changes` are here, the cell `key` is the one selected. */
  function expect(changes: Changes, key: string) {
    expected.current = trial.trying ? undefined : (changes[key]?.input ?? cells[key]?.input ?? "").replace(/\r\n?/g, "\n");
  }

  /** What was typed meanwhile goes into the cell it was for. Where F2 opened one that says something else now, nobody can tell which that is. */
  function openDraft(w: Draft) {
    const { text, base, at } = w;
    if (text === undefined) return;
    const input = editorInput.current!;
    const open = editingRef.current;
    if (open) {
      // A held F2 or double-click opened the cell, or a click put a reference in its formula.
      const [start, end] = at ?? [input.selectionStart, input.selectionEnd];
      const [from, to] = caret.current ?? [input.selectionStart, input.selectionEnd];
      caret.current = [from + start, from + end];
      return setEditing({ ...open, text: open.text.slice(0, from) + text + open.text.slice(to), pointing: undefined });
    }
    const now = activeEdit("cell");
    if (astray() || (base !== undefined && base !== text && base !== now.initial)) {
      strand(w);
      return forget(OTHER_CELL);
    }
    setCorner(active);
    follow.current = active;
    caret.current = at;
    setEditing(base === undefined ? activeEdit("cell", text, true) : base === text ? now : { ...now, text });
    if (document.visibilityState === "hidden") keep();
  }

  /** What was being typed stays in the field as an edit of no cell, which can't be saved (commit). */
  function strand(w: Waiting) {
    if (w.do !== "draft" || !w.text || w.text === w.base || editingRef.current) return;
    setEditing({ key: "", seen: moves.n, initial: w.base ?? "", text: w.text, arrows: false, from: "cell", typed: true, saw: { key: "", seen: moves.n, input: w.base ?? "" } });
  }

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
      else if (/^(Enter|Tab|Escape|F2)$/.test(w.key.key) || (e.arrows && w.key.key.startsWith("Arrow"))) editKey(w.key);
      // What a text box does with any other key only the browser knows, and the text wasn't there for it.
      else forget(NOT_ALL);
    } else if (w.do === "draft") openDraft(w);
    else if (w.do === "save") commit();
    else if (w.do === "press") {
      const p = here(w.p, w.n);
      if (!p) return forget(GONE);
      pressCell(p, w.shift);
      // The button is long up again.
      dragging.current = pointingDrag.current = false;
    } else if (w.do === "tap") {
      const p = here(w.p, w.n);
      if (!p) return forget(GONE);
      tapCell(p);
    } else if (w.do === "edit") startEdit();
    else if (w.do === "header") {
      const row = w.at.r === undefined ? undefined : here({ r: w.at.r, c: 0 }, w.n);
      if (w.at.r === undefined) headerCell(w.at, w.shift);
      else if (!row) return forget(GONE);
      else headerCell({ r: row.r }, w.shift);
    } else if (w.do === "goto") {
      // The range as it was named then: its rows where they are now.
      const [r1, r2] = pickedAfter(w.g.r1, w.g.r2, movesSince(moves, w.n) ?? []);
      if (commit()) selectRange({ ...w.g, r1, r2 });
    } else if (w.do === "rows") rowsAt(w.where);
    else if (w.do === "sort") sort(w.as);
    else if (w.do === "format") format(w.change);
    else replay(w.back);
  }

  /** Keep formula-like text literal in other spreadsheets while leaving negative numbers alone. */
  function exportCellText(r: number, c: number) {
    const key = addr(r, c);
    const cell = cells[key];
    if (!cell) return "";
    const v = values(key);
    const text = display(cell, v, signOf(key));
    return typeof v === "string" ? asText(text) : text;
  }

  /** Copy the full formatted values, without numbers being tried. A cut empties the selection. */
  function copyOut(e: ClipboardEvent, cut: boolean) {
    if (waits()) {
      // The selection shown is from before the rows moved: neither the clipboard nor the cells are touched.
      e.preventDefault();
      return setProblem(`Your rows are still on their way to the file, so nothing was ${cut ? "cut" : "copied"}. Do it again in a moment.`);
    }
    if (pickAgain()) return e.preventDefault();
    const g = inUse(sel, cells);
    const block: (Cell | undefined)[][] = [];
    for (let r = g.r1; r <= g.r2; r++) {
      const row: (Cell | undefined)[] = [];
      for (let c = g.c1; c <= g.c2; c++) row.push(cells[addr(r, c)]);
      block.push(row);
    }
    const rows = block.map((row, i) => row.map((_, j) => exportCellText(g.r1 + i, g.c1 + j)));
    if (!e.clipboardData) return;
    // A later plain-text copy can have the same displayed value as a formula.
    const id = crypto.randomUUID();
    e.clipboardData.setData("text/plain", formatRows(rows, "\t"));
    // One cell goes into a line of words as words.
    if (rows.length * rows[0]!.length > 1) e.clipboardData.setData("text/html", asTable(rows));
    e.clipboardData.setData(COPY_ID, id);
    e.preventDefault();
    copied.current = { id, seen: moves.n, g, cells: block, cut: cut && canEdit };
    if (cut && canEdit) perform(clearing(cells, g));
  }

  /**
   * Text from the clipboard into the cells from the selection's top left. One value fills the whole selection, and a
   * block does where it fits a whole number of times (whole rows count as its width), except a cut one or into whole
   * columns. A copy from this page goes in as its cells, each formula's references moved by as far as it moved. A cut's
   * stay. They follow the rows inserted and deleted since: all of a cut's, and a copy's fixed with $.
   */
  function pasteIn(e: ClipboardEvent) {
    if (!canEdit) return;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const id = e.clipboardData?.getData(COPY_ID) ?? "";
    e.preventDefault();
    if (waits()) return setProblem("Your rows are still on their way to the file, so nothing was pasted. Do it again in a moment.");
    if (pickAgain()) return;
    const mine = copied.current && id === copied.current.id ? copied.current : undefined;
    if (!text && !mine) return;
    const rows = mine ? undefined : pastedRows(text);
    const h = mine ? mine.cells.length : rows!.length;
    const w = mine ? (mine.cells[0]?.length ?? 0) : rows!.reduce((max, row) => Math.max(max, row.length), 0);
    if (!h || !w) return;
    const down = sel.r2 - sel.r1 + 1;
    const across = sel.c2 - sel.c1 + 1 === MAX_COLS ? w : sel.c2 - sel.c1 + 1;
    const fits = !mine?.cut && down < MAX_ROWS && down % h === 0 && across % w === 0;
    const g = h === 1 && w === 1 ? inUse(sel, cells) : { r1: sel.r1, c1: sel.c1, r2: sel.r1 + (fits ? down : h) - 1, c2: sel.c1 + (fits ? across : w) - 1 };
    if (g.r2 >= MAX_ROWS || g.c2 >= MAX_COLS) {
      return setProblem(
        `That's ${h} row${h === 1 ? "" : "s"} by ${w} column${w === 1 ? "" : "s"}: from ${addr(sel.r1, sel.c1)} it runs past the sheet, which ends at row ${MAX_ROWS} and column ${colName(MAX_COLS - 1)}.`,
      );
    }
    const since = (mine && movesSince(moves, mine.seen)) ?? [];
    const changes: Changes = {};
    for (const p of each(g)) {
      const i = (p.r - g.r1) % h;
      const j = (p.c - g.c1) % w;
      if (mine) {
        const from = mine.cells[i]![j];
        const by = p.r - (mine.g.r1 + i);
        const over = p.c - (mine.g.c1 + j);
        const moved = from && { ...from, input: mine.cut ? inputAfter(from.input, since, addr(mine.g.r1 + i, mine.g.c1 + j)) : shift(copiedAfter(from.input, since, by, by ? undefined : mine.g, !over), by, over) };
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
    if (pickAgain() || !commit()) return;
    if (file.size > MAX_FILE_BYTES) return setProblem(`That file is ${(file.size / 1e6).toFixed(1)} MB; a sheet takes a CSV of up to ${MAX_FILE_BYTES / 1e6} MB.`);
    const { rows, commas } = inputsOf(await textOf(file));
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
        changes[addr(at.r + i, at.c + j)] = { input: row[j]! };
    });
    const [problem] = checkChanges(cells, changes).problems;
    if (problem) return setProblem(problem);
    perform(changes);
    selectRange({ r1: at.r, c1: at.c, r2: at.r + h - 1, c2: at.c + w - 1 });
    if (commas) setRead(`Numbers were read with a comma as the decimal sign, except in columns with a decimal point: ${commas.trim()} is ${fromCommas(commas)?.trim()}.`);
  }

  /** The used cells as they show, as a CSV file. */
  function exportCsv(name: string) {
    const u = used(cells);
    const rows: string[][] = [];
    if (u)
      for (let r = 0; r <= u.r2; r++) {
        const row: string[] = [];
        for (let c = 0; c <= u.c2; c++) row.push(exportCellText(r, c));
        rows.push(row);
      }
    // Excel reads a CSV as UTF-8 only where it starts with a byte order mark.
    const url = URL.createObjectURL(new Blob(["\uFEFF", formatRows(rows, ",")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = saveName(name.replace(/\.csv$/i, ""), ".csv", "Sheet");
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
    const inGrid = () => !typing() && (document.activeElement === editorInput.current || document.activeElement === scroller.current);
    const onCopy = (e: ClipboardEvent) => inGrid() && copyOut(e, false);
    const onCut = (e: ClipboardEvent) => inGrid() && copyOut(e, true);
    // A copied table never goes into one cell as its text: while rows are on their way it is refused, as in the grid.
    const table = (e: ClipboardEvent) => pastedRows(e.clipboardData?.getData("text/plain") ?? "").flat().length > 1;
    const onPaste = (e: ClipboardEvent) => (inGrid() || (live() && table(e))) && pasteIn(e);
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
  // and copying out of an open edit is what the line of an edit that can't be saved asks for. beforeinput, not input:
  // taking the line away draws the page at once, and after the text is in, that would put the field's old text back.
  useEffect(() => {
    const kinds = ["pointerdown", "keydown", "beforeinput", "copy", "cut", "paste"];
    const next = (e: Event) => {
      if (e instanceof PointerEvent) (pointer.current = e.pointerType), (onEdge.current = false);
      if (e instanceof window.KeyboardEvent && (["Shift", "Alt", "Meta", "Control"].includes(e.key) || (typing() && (e.metaKey || e.ctrlKey)))) return;
      if (e.type === "copy" && typing()) return;
      if (!(e.target instanceof Element && e.target.closest(".sheet-status"))) (setProblem(undefined), setRead(undefined));
    };
    for (const kind of kinds) addEventListener(kind, next, true);
    return () => {
      for (const kind of kinds) removeEventListener(kind, next, true);
    };
  }, []);

  // A drag that selects ends wherever the button comes up; an edit still open as the page is hidden or goes is saved.
  useEffect(() => {
    const up = () => (dragging.current = pointingDrag.current = false);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    // Before what is kept in this browser is written out as the page goes.
    const offAway = onPageAway(keep, undefined, true);
    return () => {
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      offAway();
    };
  });

  /**
   * Whether a key belongs to what is being composed: an input method's keys, a dead key, and what is typed while the
   * system composes (dictation, predictions). A key that leaves the cell then is pressed again once the text is in.
   */
  function composes(e: KeyboardEvent, leaves: boolean): boolean {
    if (composing(e) || e.key === "Dead" || (e.key === "Escape" && !escapes(e))) return true;
    return leaves && commitFirst(e);
  }

  /** Whether a key in the grid's field leaves the cell, and so isn't the text box's own. */
  function leavesField(e: KeyboardEvent): boolean {
    const draft = live();
    return /^(Enter|Tab|Escape)$/.test(e.key) || (e.key.startsWith("Arrow") && (draft ? draft.base === undefined : !!editingRef.current?.arrows));
  }

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    const inField = e.target === editorInput.current;
    if ((!inField && e.target !== e.currentTarget) || composes(e, leavesField(e))) return;
    if (inField && editingRef.current?.from === "cell" && !waits()) return editKey(e);
    // While this page's rows are on their way, the browser types, and edits what is typed.
    if (waits() && (live() ? !leavesField(e) : e.key.length === 1 && (e.altKey || !(e.metaKey || e.ctrlKey)))) return editorInput.current!.focus({ preventScroll: true });
    // What the grid leaves to the browser goes to it at once: ⌘C, ⌘X and ⌘V, which come back as copy, cut and paste
    // (refused with a line while rows are on their way), and its own shortcuts.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !["z", "y", "b", "a"].includes(shortcutKey(e))) return gridKey(e);
    // Bold turns once for a key that is held.
    if (e.repeat && (e.metaKey || e.ctrlKey) && !e.altKey && shortcutKey(e) === "b") return e.preventDefault();
    if (waits()) {
      if (!GRID_KEY.test(e.key) && e.key !== "Escape") return;
      e.preventDefault();
      const text = expected.current;
      const opens = e.key === "F2" || (e.key === "Enter" && !e.shiftKey && tabFrom.current === undefined);
      // Any other key waits for the rows, behind what was done before it.
      if (!opens || last() || text === undefined) return void hold({ do: "key", key: e });
      hold({ do: "draft", text, base: text });
      caret.current = [text.length, text.length];
      return editorInput.current!.focus({ preventScroll: true });
    }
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
    // Also a key that moves: what is typed next is meant for a cell beside the one that is gone.
    if (GRID_KEY.test(e.key) && pickAgain()) return e.preventDefault();
    const page = Math.max(1, Math.floor((scroller.current!.clientHeight - HEAD_H) / ROW_H) - 1);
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
      // A key that is held told of nothing yet.
      if (!commit(!("repeat" in e && e.repeat))) return;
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
    if (pickAgain() || !commit()) return;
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

  /** The column's letter (`c`), the row's number (`r`) or the corner (neither) under `target`. */
  function headerAt(target: EventTarget): { r?: number; c?: number } | undefined {
    const th = (target as Element).closest?.<HTMLTableCellElement>("th");
    if (!th) return undefined;
    const { r } = (th.parentElement as HTMLElement).dataset;
    return r ? { r: Number(r) } : th.cellIndex ? { c: th.cellIndex - 1 } : {};
  }

  /**
   * Where a click puts a reference into the formula being typed: over the one the last click put, while the caret is
   * still after it; else at the caret (over any text selected) when it follows =, an operator, ( or a comma. Undefined
   * anywhere else, also in a text in quotes and right before a reference, and the click ends the edit.
   */
  function referenceSpot(e: Editing): { at: number; length: number } | undefined {
    const input = (e.from === "bar" ? barInput : editorInput).current;
    if (!input || !e.text.startsWith("=")) return undefined;
    const [start, end] = caret.current ?? [input.selectionStart, input.selectionEnd];
    if (e.pointing && start === end && start === e.pointing.at + e.pointing.length) return e.pointing;
    const before = e.text.slice(0, start);
    if (before.split('"').length % 2 === 0 || /^[\w$]/.test(e.text.slice(end))) return undefined;
    return /[=(,+\-*/^&<>:]\s*$/.test(before) ? { at: start, length: end - start } : undefined;
  }

  /** Puts the cells from `anchor` to `to` into the formula being typed, at `spot`, the caret after them. */
  function point(e: Editing, spot: { at: number; length: number }, anchor: Pos, to: Pos) {
    const g = span(anchor, to);
    const ref = rangeText(g);
    const end = spot.at + ref.length;
    caret.current = [end, end];
    setEditing({ ...e, text: e.text.slice(0, spot.at) + ref + e.text.slice(spot.at + spot.length), pointing: { at: spot.at, length: ref.length, anchor, g } });
  }

  /** What a press puts in: `point`, unless the formula's own cell is among them, which it can't read. A drag over that cell takes it in. */
  function pressPoint(e: Editing, spot: { at: number; length: number }, anchor: Pos, to: Pos): boolean {
    if (inRange(span(anchor, to), active.r, active.c)) return false;
    point(e, spot, anchor, to);
    return true;
  }

  function onPointerDown(e: ReactPointerEvent) {
    // A touch or a pen picks a cell or a heading when it lifts without scrolling (onClick); a drag scrolls.
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const at = headerAt(e.target);
    if (at) return selectHeader(e, at);
    const p = cellAt(e.target);
    if (!p) return;
    // Kept from taking the focus, so an edit stays open while a click points at cells for its formula.
    e.preventDefault();
    endComposition();
    if (hold({ do: "press", p, shift: e.shiftKey, n: moves.n })) return focusGrid();
    pressCell(p, e.shiftKey);
  }

  /** The mouse's button down on a cell: a reference for the formula being typed, or the cell selected. */
  function pressCell(p: Pos, shift: boolean) {
    const edit = editingRef.current;
    const spot = edit && referenceSpot(edit);
    if (edit && spot) {
      if (pressPoint(edit, spot, shift && edit.pointing ? edit.pointing.anchor : p, p)) pointingDrag.current = true;
      return;
    }
    if (!commit()) return;
    select(p, shift, false);
    dragging.current = true;
    focusGrid();
  }

  function onClick(e: ReactMouseEvent) {
    if (pointer.current === "mouse" || onEdge.current) return;
    const at = headerAt(e.target);
    if (at) return selectHeader(e, at);
    const p = cellAt(e.target);
    if (!p) return;
    endComposition();
    if (!hold({ do: "tap", p, n: moves.n })) tapCell(p);
  }

  /** A tap on a cell: a reference for the formula being typed, or the cell selected, or edited if it was already. */
  function tapCell(p: Pos) {
    const edit = editingRef.current;
    const spot = edit && referenceSpot(edit);
    if (edit && spot) return void pressPoint(edit, spot, p, p);
    if (p.r === active.r && p.c === active.c && !edit && canEdit && !astray()) return startEdit();
    if (!commit()) return;
    select(p, false, false);
    focusGrid();
  }

  function selectHeader(e: ReactMouseEvent, at: { r?: number; c?: number }) {
    e.preventDefault();
    endComposition();
    if (hold({ do: "header", at, shift: e.shiftKey, n: moves.n })) return focusGrid();
    headerCell(at, e.shiftKey);
  }

  /**
   * A column's letter (`c`), a row's number (`r`) or the corner (neither): all of it is selected; with Shift, from the
   * active cell's. In a formula being typed a column or a row is a reference, unless the formula is in it; the corner never is.
   */
  function headerCell(at: { r?: number; c?: number }, shift: boolean) {
    const edit = editingRef.current;
    const spot = edit && referenceSpot(edit);
    if (edit && spot) {
      const from = shift ? edit.pointing?.anchor : undefined;
      const anchor = at.c !== undefined ? { r: 0, c: from?.c ?? at.c } : at.r !== undefined ? { r: from?.r ?? at.r, c: 0 } : { r: 0, c: 0 };
      pressPoint(edit, spot, anchor, { r: at.r ?? MAX_ROWS - 1, c: at.c ?? MAX_COLS - 1 });
      return;
    }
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
    // ⌘Z is the grid's: without its focus, the press that follows the drag would do nothing.
    if (!typing()) focusGrid();
    onEdge.current = true;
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
      // The step's `before` is the file's to say: somebody else's width may have arrived during the drag.
      if (ev.type === "pointerup" && w !== from) track(commands.setWidth(colName(c), w).then(({ was }): Step => ({ kind: "width", column: colName(c), before: was ?? from, after: w })));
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
  /** The rows selected, which the rows menu inserts as many of. */
  const picked = sel.r2 - sel.r1 + 1;
  /** The cells with something in them, all of which go with every row: also those outside a column that is selected. */
  const filled = picked === MAX_ROWS ? Object.values(cells).filter((cell) => cell.input).length : 0;
  const tryButton = <IconButton icon={SlidersHorizontalIcon} label="Try numbers" on={!!trial.trying} onClick={tryNumbers} />;
  /** What the grid's field holds: nothing, and it is unseen, until text comes. */
  const fieldText = live()?.text ?? (editing?.from === "cell" ? editing.text : "");
  const inCell = live()?.text !== undefined || editing?.from === "cell";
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
          items: (name) => (
            <>
              {canEdit && (
                <Item icon={Upload01Icon} onSelect={() => fileInput.current?.click()}>
                  Import CSV at {addr(sel.r1, sel.c1)}…
                </Item>
              )}
              <Item icon={Download01Icon} onSelect={() => exportCsv(name)}>
                Export CSV
              </Item>
            </>
          ),
        }}
        left={
          canEdit && (
            <div className="pill">
              <IconButton icon={Undo02Icon} label="Undo" shortcut="mod+z" disabled={!history.canUndo} onClick={() => (replay(true), focusGrid())} />
              <IconButton icon={Redo02Icon} label="Redo" shortcut="mod+shift+z" disabled={!history.canRedo} onClick={() => (replay(false), focusGrid())} />
            </div>
          )
        }
        right={
          canEdit ? (
            <div className="pill">
              {tryButton}
              <IconButton icon={TextBoldIcon} label="Bold" shortcut="mod+b" on={!!activeCell?.bold} onClick={() => (format({ bold: !activeCell?.bold }), focusGrid())} />
              <Menu
                key={`format ${lost}`}
                tip="Number format"
                width={220}
                align="end"
                refocus={gridFocus}
                onOpenChange={opens("format")}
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
                key={`rows ${lost}`}
                tip="Rows"
                width={228}
                align="end"
                refocus={gridFocus}
                onOpenChange={opens("rows")}
                trigger={
                  <button type="button" className="ib" aria-label="Rows">
                    <Icon name={RowInsertIcon} />
                  </button>
                }
              >
                <div className="menu-label">{rowsText(sel)}{picked === MAX_ROWS && ", the whole sheet"}</div>
                <Item icon={InsertRowUpIcon} disabled={picked === MAX_ROWS} onSelect={() => rowsAt("above")}>
                  Insert {picked === 1 ? "a row" : `${picked} rows`} above
                </Item>
                <Item icon={InsertRowDownIcon} disabled={sel.r2 + picked >= MAX_ROWS} onSelect={() => rowsAt("below")}>
                  Insert {picked === 1 ? "a row" : `${picked} rows`} below
                </Item>
                {picked === MAX_ROWS ? (
                  <Item icon={DeleteRowIcon} danger disabled={!filled} end={filled === 1 ? "1 cell" : `${filled} cells`} onSelect={() => rowsAt("delete")}>
                    Delete everything
                  </Item>
                ) : (
                  <Item icon={DeleteRowIcon} onSelect={() => rowsAt("delete")}>
                    Delete {picked === 1 ? "this row" : "these rows"}
                  </Item>
                )}
              </Menu>
              <Menu
                key={`sort ${lost}`}
                tip="Sort"
                width={228}
                align="end"
                refocus={gridFocus}
                onOpenChange={(open) => {
                  opens("sort")(open);
                  if (open) setLeave(true);
                }}
                trigger={
                  <button type="button" className="ib" aria-label="Sort">
                    <Icon name={SortByDown02Icon} />
                  </button>
                }
              >
                <SortItems cells={cells} sel={sel} col={active.c} header={header} leave={leave} setLeave={setLeave} onSort={(descending) => sort({ descending, header, leave })} />
                {!picksRows(sel) && (
                  <Item checked={header} keepOpen onSelect={() => setHeader(!header)}>
                    Row 1 is a header
                  </Item>
                )}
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
          // The menu that opened it left the focus on its button. Also where the file is refused, the keys are the grid's again.
          focusGrid();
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
              if (composing(e)) return;
              if (escapes(e)) {
                setName(undefined);
                focusGrid();
              } else if (e.key === "Enter" && !commitFirst(e)) {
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
            value={editing?.text ?? live()?.text ?? activeCell?.input ?? ""}
            placeholder={canEdit ? "A value, or a formula: =SUM(A1:A9)" : ""}
            onFocus={() => {
              const edit = editingRef.current;
              // From the cell, the edit goes on here: its field lost the caret just now, and hasn't saved it yet (leftField).
              if (edit?.from === "cell") setEditing({ ...edit, from: "bar", arrows: false }, true);
              else if (canEdit && !edit) waits() || pickAgain() ? focusGrid() : setEditing(activeEdit("bar"));
            }}
            ref={barInput}
            onSelect={followRows}
            onChange={(e) => setEditing({ ...(editingRef.current ?? activeEdit("bar")), text: e.target.value, pointing: undefined })}
            onKeyDown={(e) => {
              if (composes(e, leavesField(e))) return;
              // Shift+Tab leaves the grid at column A and comes here: it goes on to the address box, unless it saves what was typed.
              if (e.key === "Tab" && e.shiftKey && active.c === 0 && (!editing || (editing.from === "bar" && !writes(editing)))) return;
              editKey(e);
            }}
            onCompositionStart={() => (barComposing.current = true)}
            onCompositionEnd={(e) => ((barComposing.current = false), composedIn(e.currentTarget.value))}
            onBlur={() => leftField(() => editingRef.current?.from === "bar" && commit())}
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
        onMouseDown={(e) => {
          // While a reference fits in the formula, the focus stays there: a tap keeps the keyboard, and a right-click doesn't save it unfinished.
          const edit = editingRef.current;
          if (edit && (cellAt(e.target) || headerAt(e.target)) && referenceSpot(edit)) e.preventDefault();
        }}
        onPointerOver={(e) => {
          const p = dragging.current || pointingDrag.current ? cellAt(e.target) : undefined;
          if (!p) return;
          const pointing = pointingDrag.current ? editingRef.current?.pointing : undefined;
          if (pointing) {
            if (!pointing.g || rangeText(span(pointing.anchor, p)) !== rangeText(pointing.g)) point(editingRef.current!, pointing, pointing.anchor, p);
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
                <th aria-label="Select all" />
                {Array.from({ length: MAX_COLS }, (_, c) => (
                  <th key={c} scope="col" className={cx(c >= sel.c1 && c <= sel.c2 && "on")}>
                    {colName(c)}
                    {canEdit && <span className="sheet-resize" aria-hidden data-on={resizing?.c === c || undefined} onPointerDown={(e) => startResize(e, c)} />}
                  </th>
                ))}
              </tr>
            </thead>
            <Rows scroller={scroller} cells={trial.cells} values={trial.values} signOf={trial.signOf} lefts={lefts} on={rowsOn} />
          </table>
          {(sel.r1 !== sel.r2 || sel.c1 !== sel.c2) && <div className="sheet-sel" style={rectOf(sel)} />}
          <div className="sheet-active" style={rectOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c })} />
          {trial.trying?.nums.map((num) => {
            const p = parseAddr(trial.here(num) ?? "");
            return p && <div key={num.id} className="sheet-try" style={rectOf(span(p, p))} />;
          })}
          {editing?.pointing?.g && <div className="sheet-point" style={rectOf(editing.pointing.g)} />}
          <textarea
            rows={1}
            wrap="off"
            aria-label={inCell ? `Edit ${editing?.key || activeKey}` : "Sheet"}
            aria-describedby={inCell ? undefined : "sheet-at"}
            spellCheck={false}
            readOnly={!canEdit && !editing}
            className={cx("sheet-field", inCell && "sheet-editor", activeCell?.bold && "bold")}
            style={{ ...rectOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c }), ...(inCell && { width: editorWidth }) }}
            value={fieldText}
            ref={editorInput}
            onSelect={followRows}
            onChange={(e) => onFieldText(e.target.value)}
            onCompositionStart={() => (composition.current = { opened: !editingRef.current && live()?.text === undefined })}
            onCompositionEnd={(e) => onCompositionEnd(e.currentTarget.value)}
            onBlur={() => leftField(() => (live() ? hold({ do: "save" }) : editingRef.current?.from === "cell" && commit()))}
          />
        </div>
      </div>

      <p id="sheet-at" className="sr-only" aria-live="polite">
        {activeKey} {activeCell ? display(activeCell, activeValue, trial.signOf(activeKey)) : "empty"}
      </p>
      {problem ? (
        <footer className="sheet-status">
          <p role="alert" className="sheet-error">
            {problem}
          </p>
        </footer>
      ) : read && !activeError ? (
        <footer className="sheet-status">
          <p role="status">{read}</p>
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
      {trial.trying && <TryPanel key={trial.trying.id} trial={trial} cells={cells} values={values} active={activeKey} pickAgain={pickAgain} canEdit={canEdit} onKeep={keepTried} onBack={stopTrying} />}
      <Toasts connection={connection} canEdit={canEdit} />
      <RefusedWords words={{ ...words, dismiss: () => (left.forget(), words.dismiss()) }} name="Sheets text.txt" />
    </main>
  );
}

/** The rows the rows menu acts on: "Row 3", "Rows 3–5". */
const rowsText = (g: Range) => (g.r1 === g.r2 ? `Row ${g.r1 + 1}` : `Rows ${g.r1 + 1}–${g.r2 + 1}`);

/** What the sort menu would move, and the two ways: worked out from every cell, so only here, which is drawn while the menu is open. */
function SortItems({ cells, sel, col, header, leave, setLeave, onSort }: { cells: Cells; sel: Range; col: number; header: boolean; leave: boolean; setLeave: (leave: boolean) => void; onSort: (descending: boolean) => void }) {
  const all = sortArea(cells, sel, col, header, false);
  const less = sortArea(cells, sel, col, header);
  const area = leave ? less : all;
  return (
    <>
      <div className="menu-label">{area ? sortLabel(area.g, area.totals, col) : header ? "Nothing to sort under row 1 yet" : "Nothing to sort yet"}</div>
      <Item disabled={!area} onSelect={() => onSort(false)}>
        A to Z, smallest first
      </Item>
      <Item disabled={!area} onSelect={() => onSort(true)}>
        Z to A, largest first
      </Item>
      {all && all.g.r2 !== less?.g.r2 && (
        <Item checked={!leave} keepOpen onSelect={() => setLeave(!leave)}>
          Sort the totals too
        </Item>
      )}
    </>
  );
}

/** What the sort menu says it moves: "A2:C5, by column B", and the totals it leaves ("; the total in row 6 stays"). */
function sortLabel(g: Range, totals: number, col: number): string {
  const rows = `${rangeText(g)}, by column ${colName(col)}`;
  if (!totals) return rows;
  return totals === 1 ? `${rows}; the total in row ${g.r2 + 2} stays` : `${rows}; the totals in rows ${g.r2 + 2}–${g.r2 + 1 + totals} stay`;
}

showApp(
  "Sheets",
  "Open a sheet from Alto's Home, or make one with New file.",
  (worker) => <Sheet worker={worker} />,
  (why) => (
    <>
      <FileBar />
      <div className="alone" role="alert">{why}</div>
    </>
  ),
);
