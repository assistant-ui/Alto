// Sheets' page: the file's sheet, live for everyone on the file. The cells and the commands are the file's Statewire
// host's (backend/src/host.ts), over cloudTransport; what the formulas compute is shared/sheet.ts's, the same
// module the LiveWorker answers agents with. A change shows at once (the optimistic fold below runs the host's own
// rule on the page's copy) and goes to the file a cell at a time, so people editing other cells keep theirs.
//
// The grid draws only the rows in view. Mouse and keys as in any spreadsheet: click, drag or Shift for a range;
// arrows, Tab and Enter to move; type or Enter to edit; Delete empties; ⌘Z and ⌘⇧Z undo and redo this person's own
// changes (a cell someone changed since is left as they left it). Copy and paste are tab-separated text, what Google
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
  SortByDown02Icon,
  TextBoldIcon,
  Undo02Icon,
  Upload01Icon,
} from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { FileBar } from "alto-ui/file-bar";
import { useHere } from "alto-ui/here";
import { composing } from "alto-ui/keys";
import { cx, Icon, IconButton, Item, Menu, Toasts, Waiting } from "alto-ui/kit";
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
import { useStatewire, type Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import {
  addr,
  applyChanges,
  asChange,
  bounds,
  checkChanges,
  clearing,
  colIndex,
  colName,
  DEFAULT_WIDTH,
  display,
  evaluate,
  MAX_COLS,
  MAX_ROWS,
  MAX_WIDTH,
  merged,
  MIN_WIDTH,
  movingRows,
  parseAddr,
  parseRange,
  rangeText,
  sameCell,
  SheetError,
  shift,
  sortArea,
  sorting,
  span,
  used,
  type Cell,
  type Cells,
  type Change,
  type Changes,
  type Format,
  type Range,
  type Snapshot,
  type Values,
} from "../shared/sheet";
import { asText, formatRows, parseRows } from "./csv";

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

const FORMAT_SHORT: Record<Format | "auto", string> = { auto: "123", number: "0.00", percent: "%", currency: "$" };
const FORMAT_NAMES: [Format | "auto", string, string][] = [
  ["auto", "Automatic", "as typed"],
  ["number", "Number", "1,234.56"],
  ["percent", "Percent", "12.34%"],
  ["currency", "Currency", "$1,234.56"],
];

type Pos = { r: number; c: number };
/** One change of this person's, to undo: each cell it changed, as it was and as it left it (null: empty). */
type Step = { before: Snapshot; after: Snapshot };
/**
 * Compare against the input at focus time, since another editor can change the cell while it's open. `pointing` is the
 * reference a click put into a formula being typed (at `at`, `length` long, from `anchor` to the cells `g`): a drag
 * or another click changes it; once something is typed, the next click adds another.
 */
type Editing = {
  key: string;
  initial: string;
  text: string;
  arrows: boolean;
  from: "cell" | "bar";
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
  if (command.method === "write") {
    const { changes, problems } = checkChanges(draft.cells, ...command.params);
    if (!problems.length) applyChanges(draft.cells, changes);
  } else if (command.method === "clear") {
    const g = parseRange(String(command.params[0]));
    if (g) applyChanges(draft.cells, clearing(draft.cells, g));
  } else if (command.method === "sort") {
    const [range, column, descending] = command.params;
    const g = parseRange(String(range));
    if (g) applyChanges(draft.cells, sorting(draft.cells, g, colIndex(String(column)), descending === true));
  } else if (command.method === "insertRows" || command.method === "deleteRows") {
    const [row, count = 1] = command.params;
    const moved = movingRows(draft.cells, row - 1, command.method === "insertRows" ? count : -count);
    if ("changes" in moved) applyChanges(draft.cells, moved.changes);
  } else if (command.method === "setWidth") {
    const [column, width] = command.params;
    if (Number.isFinite(width)) draft.widths[String(column).toUpperCase()] = Math.round(clamp(width, MIN_WIDTH, MAX_WIDTH));
  }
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
  const { state, commands, connection, outbox, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const cells = state?.cells ?? NONE;
  const widths = state?.widths;
  const values = useMemo(() => evaluate(cells), [cells]);

  const [active, setActive] = useState<Pos>({ r: 0, c: 0 });
  const [corner, setCorner] = useState<Pos>({ r: 0, c: 0 });
  const sel = span(active, corner);
  const activeKey = addr(active.r, active.c);
  const [editing, setEditingState] = useState<Editing>();
  /** The edit as a ref: a commit and the blur that follows it see the same one, so it commits once. */
  const editingRef = useRef<Editing>(undefined);
  const setEditing = (e: Editing | undefined) => {
    editingRef.current = e;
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
  const pointer = useRef("mouse");
  /** The text boxes an edit happens in, the caret to put in the one in use after a click adds a reference, and whether a drag is changing it. */
  const editorInput = useRef<HTMLInputElement>(null);
  const barInput = useRef<HTMLInputElement>(null);
  const caret = useRef<number>(undefined);
  const pointingDrag = useRef(false);

  useEffect(
    () =>
      alto.onRestart(() => {
        const edit = editingRef.current;
        if (outbox.entries.length || (edit && edit.text !== edit.initial)) return false;
      }),
    [outbox],
  );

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

  // A keyboard move scrolls its cell into view, clear of the sticky letters and numbers.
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
  }, [active, corner, lefts]);

  // A reference a click put in: the caret goes after it.
  useLayoutEffect(() => {
    const at = caret.current;
    caret.current = undefined;
    if (at !== undefined) (editing?.from === "bar" ? barInput : editorInput).current?.setSelectionRange(at, at);
  }, [editing]);

  const focusGrid = () => scroller.current?.focus({ preventScroll: true });

  function select(p: Pos, extend = false, scroll = true) {
    const at = { r: clamp(p.r, 0, MAX_ROWS - 1), c: clamp(p.c, 0, MAX_COLS - 1) };
    if (!extend) setActive(at);
    setCorner(at);
    if (scroll) follow.current = at;
    setProblem(undefined);
  }
  const move = (dr: number, dc: number, extend = false) => {
    const from = extend ? corner : active;
    select({ r: from.r + dr, c: from.c + dc }, extend);
  };
  const selectRange = (g: Range, scroll = true) => {
    setActive({ r: g.r1, c: g.c1 });
    setCorner({ r: g.r2, c: g.c2 });
    if (scroll) follow.current = { r: g.r1, c: g.c1 };
  };

  /** Sends a change: kept to undo, and taken back off the undo list if the file refuses it. */
  function perform(changes: Changes, send: () => Promise<unknown> = () => commands.write(changes)) {
    const step: Step = { before: {}, after: {} };
    for (const [key, change] of Object.entries(changes)) {
      const was = cells[key];
      const next = merged(was, change);
      if (sameCell(was, next)) continue;
      step.before[key] = was ?? null;
      step.after[key] = next ?? null;
    }
    if (!Object.keys(step.after).length) return;
    undos.current.push(step);
    if (undos.current.length > UNDO_STEPS) undos.current.shift();
    redos.current = [];
    redraw();
    send().then(
      () => setProblem(undefined),
      (e: unknown) => {
        setProblem(errorText(e));
        undos.current = undos.current.filter((s) => s !== step);
        redraw();
      },
    );
  }

  /** Undo (back) or redo a step: only the cells still as the step left them; someone else's change since stays. */
  function replay(back: boolean) {
    if (!canEdit || !commit()) return;
    const [from, to] = back ? [undos, redos] : [redos, undos];
    const step = from.current.pop();
    redraw();
    if (!step) return;
    const [want, put] = back ? [step.after, step.before] : [step.before, step.after];
    const changes: Changes = {};
    const applied: Step = { before: {}, after: {} };
    for (const key of Object.keys(want)) {
      if (!sameCell(cells[key], want[key])) continue;
      changes[key] = asChange(put[key]);
      applied.before[key] = step.before[key];
      applied.after[key] = step.after[key];
    }
    if (!Object.keys(changes).length) {
      setProblem(`Someone changed those cells since, so there's nothing of yours to ${back ? "undo" : "redo"} there.`);
      return;
    }
    to.current.push(applied);
    selectRange(bounds(Object.keys(changes))!);
    commands.write(changes, back ? applied.after : applied.before).then(
      () => setProblem(undefined),
      (e: unknown) => {
        setProblem(errorText(e));
        const i = to.current.indexOf(applied);
        if (i === -1) return;
        to.current.splice(i, 1);
        from.current.push(applied);
        redraw();
      },
    );
  }

  function activeEdit(from: Editing["from"], text?: string, arrows = false): Editing {
    const initial = cells[activeKey]?.input ?? "";
    return { key: activeKey, initial, text: text ?? initial, arrows, from };
  }

  function startEdit(text?: string, arrows = false) {
    if (editingRef.current) return;
    if (!canEdit) return setProblem("You can view this sheet. Its owner and editors change it.");
    setCorner(active);
    setEditing(activeEdit("cell", text, arrows));
  }

  /** Ends the edit, saving its text if it changed the cell. */
  function commit() {
    const e = editingRef.current;
    if (!e) return true;
    if (e.text !== e.initial) {
      const changes = { [e.key]: { input: e.text } };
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
    setProblem(undefined);
    focusGrid();
  }

  /** Every cell in the selection gets `change` (cut down to the cells in use: inUse). */
  function format(change: Change) {
    if (!canEdit) return;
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
    if (!commit()) return;
    const g = sortArea(cells, sel, active.c)?.g;
    if (!g || !canEdit) return;
    perform(sorting(cells, g, active.c, descending), () => commands.sort(rangeText(g), colName(active.c), descending));
  }

  /** Inserts `count` empty rows before row `at` (from 0), or with a negative `count`, deletes the rows from it: one step to undo. */
  function moveRows(at: number, count: number) {
    if (!canEdit || !commit()) return;
    const moved = movingRows(cells, at, count);
    if ("problem" in moved) return setProblem(moved.problem);
    perform(moved.changes, () => (count > 0 ? commands.insertRows(at + 1, count) : commands.deleteRows(at + 1, -count)));
    const r = Math.min(at, MAX_ROWS - 1);
    selectRange({ r1: r, c1: active.c, r2: count > 0 ? at + count - 1 : r, c2: active.c });
  }

  /** The selection, as it shows, onto the clipboard; a cut empties it. */
  function copyOut(e: ClipboardEvent, cut: boolean) {
    const g = inUse(sel, cells);
    const block: (Cell | undefined)[][] = [];
    for (let r = g.r1; r <= g.r2; r++) {
      const row: (Cell | undefined)[] = [];
      for (let c = g.c1; c <= g.c2; c++) row.push(cells[addr(r, c)]);
      block.push(row);
    }
    const text = formatRows(
      block.map((row, i) => row.map((cell, j) => (cell ? display(cell, values(addr(g.r1 + i, g.c1 + j))) : ""))),
      "\t",
    );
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
    e.preventDefault();
    const mine = copied.current && e.clipboardData?.getData(COPY_ID) === copied.current.id ? copied.current : undefined;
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
      } else changes[addr(p.r, p.c)] = { input: rows![i]![j] ?? "" };
    }
    if (mine?.cut) copied.current = undefined;
    perform(changes);
    selectRange(g);
  }

  async function importCsv(file: File) {
    if (!canEdit || !commit()) return;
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
      for (let j = 0; j < w; j++) changes[addr(at.r + i, at.c + j)] = { input: row[j] ?? "" };
    });
    setProblem(undefined);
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
        for (let c = 0; c <= u.c2; c++) {
          const key = addr(r, c);
          const v = values(key);
          // Text that starts like a formula (=, +, -, @) stays text where the file is opened.
          row.push(cells[key] ? (typeof v === "string" ? asText(display(cells[key], v)) : display(cells[key], v)) : "");
        }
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

  // Copy, cut and paste while the grid has the focus (an edit's text box does its own).
  useEffect(() => {
    const inGrid = () => !editingRef.current && document.activeElement === scroller.current;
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

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || composing(e)) return;
    if (editingRef.current) {
      if (e.key === "Escape") cancel();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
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
        move(0, e.shiftKey ? -1 : 1);
        break;
      case "Enter":
        if (e.shiftKey) move(-1, 0);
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
  function onEditKey(e: KeyboardEvent<HTMLInputElement>) {
    if (composing(e)) return;
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    let to: [number, number] | undefined;
    if (e.key === "Enter") to = [e.shiftKey ? -1 : 1, 0];
    else if (e.key === "Tab") to = [0, e.shiftKey ? -1 : 1];
    else if (editingRef.current?.arrows && e.key in arrows) to = arrows[e.key];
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
    pointer.current = e.pointerType;
    const tr = (e.target as Element).closest?.("tbody th")?.parentElement;
    if (tr?.dataset.r) return selectHeader(e, { r: Number(tr.dataset.r) });
    // A touch or a pen picks a cell when it lifts without scrolling (onClick); a drag scrolls.
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const p = cellAt(e.target);
    if (!p) return;
    // Kept from taking the focus, so an edit stays open while a click points at cells for its formula.
    e.preventDefault();
    const edit = editingRef.current;
    const spot = edit && referenceSpot(edit);
    if (edit && spot) {
      point(edit, spot, e.shiftKey && edit.pointing ? edit.pointing.anchor : p, p);
      pointingDrag.current = true;
      return;
    }
    if (!commit()) return;
    select(p, e.shiftKey, false);
    dragging.current = true;
    focusGrid();
  }

  function onClick(e: ReactMouseEvent) {
    if (pointer.current === "mouse") return;
    const p = cellAt(e.target);
    if (!p) return;
    if (p.r === active.r && p.c === active.c && !editingRef.current && canEdit) return startEdit();
    if (!commit()) return;
    select(p, false, false);
    focusGrid();
  }

  /** A column's letter (`c`), a row's number (`r`) or the corner (neither): all of it; with Shift, from the active cell's. */
  function selectHeader(e: ReactPointerEvent, at: { r?: number; c?: number }) {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!commit()) return;
    const from = e.shiftKey ? active : at;
    if (at.c !== undefined) selectRange(span({ r: 0, c: from.c ?? at.c }, { r: MAX_ROWS - 1, c: at.c }), false);
    else if (at.r !== undefined) selectRange(span({ r: from.r ?? at.r, c: 0 }, { r: at.r, c: MAX_COLS - 1 }), false);
    else selectRange({ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }, false);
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

  const activeCell = cells[activeKey];
  const activeValue = values(activeKey);
  const activeError = activeValue instanceof SheetError ? activeValue : undefined;
  const activeFormat: Format | "auto" = activeCell?.format ?? "auto";
  const toSort = sortArea(cells, sel, active.c);
  /** The rows selected, which the rows menu inserts as many of. */
  const picked = sel.r2 - sel.r1 + 1;
  const editorWidth = Math.min(480, Math.max(widthOf(active.c), (editing?.text.length ?? 0) * 7.5 + 16));

  return (
    <main className="sheet-page">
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
              <IconButton icon={Undo02Icon} label="Undo" shortcut="mod+z" disabled={!undos.current.length} onClick={() => (replay(true), focusGrid())} />
              <IconButton icon={Redo02Icon} label="Redo" shortcut="mod+shift+z" disabled={!redos.current.length} onClick={() => (replay(false), focusGrid())} />
            </div>
          )
        }
        right={
          canEdit && (
            <div className="pill">
              <IconButton icon={TextBoldIcon} label="Bold" shortcut="mod+b" on={!!activeCell?.bold} onClick={() => (format({ bold: !activeCell?.bold }), focusGrid())} />
              <Menu
                tip="Number format"
                width={220}
                align="end"
                refocus={() => scroller.current}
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
                refocus={() => scroller.current}
                trigger={
                  <button type="button" className="ib" aria-label="Rows">
                    <Icon name={RowInsertIcon} />
                  </button>
                }
              >
                <div className="menu-label">{rowsText(sel)}</div>
                <Item icon={InsertRowUpIcon} disabled={picked === MAX_ROWS} onSelect={() => moveRows(sel.r1, picked)}>
                  Insert {picked === 1 ? "a row" : `${picked} rows`} above
                </Item>
                <Item icon={InsertRowDownIcon} disabled={sel.r2 === MAX_ROWS - 1} onSelect={() => moveRows(sel.r2 + 1, picked)}>
                  Insert {picked === 1 ? "a row" : `${picked} rows`} below
                </Item>
                <Item icon={DeleteRowIcon} onSelect={() => moveRows(sel.r1, -picked)}>
                  Delete {picked === 1 ? "this row" : "these rows"}
                </Item>
              </Menu>
              <Menu
                tip="Sort"
                width={228}
                align="end"
                refocus={() => scroller.current}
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
                if (!commit()) return;
                const g = parseRange(e.currentTarget.value);
                if (!g) return setProblem(`Go to a cell (B3), a range (A1:C9), columns (A:C) or rows (2:5), up to ${addr(MAX_ROWS - 1, MAX_COLS - 1)}.`);
                setName(undefined);
                setProblem(undefined);
                selectRange(g);
                focusGrid();
              }
            }}
          />
        </div>
        <div className="field">
          <input
            aria-label={`Contents of ${activeKey}`}
            spellCheck={false}
            readOnly={!canEdit}
            value={editing ? editing.text : (activeCell?.input ?? "")}
            placeholder={canEdit ? "A value, or a formula: =SUM(A1:A9)" : ""}
            onFocus={() => canEdit && !editingRef.current && setEditing(activeEdit("bar"))}
            ref={barInput}
            onChange={(e) => setEditing({ ...(editingRef.current ?? activeEdit("bar")), text: e.target.value, pointing: undefined })}
            onKeyDown={onEditKey}
            onBlur={() => editingRef.current?.from === "bar" && commit()}
          />
        </div>
      </div>

      <div
        ref={scroller}
        tabIndex={0}
        role="region"
        aria-label="Sheet"
        aria-describedby="sheet-at"
        className="sheet-scroll"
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
          if (p && pointer.current === "mouse") startEdit();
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
            <Rows first={first} last={last} cells={cells} values={values} on={rowsOn} />
          </table>
          {(sel.r1 !== sel.r2 || sel.c1 !== sel.c2) && <div className="sheet-sel" style={rectOf(sel)} />}
          <div className="sheet-active" style={rectOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c })} />
          {editing?.pointing && <div className="sheet-point" style={rectOf(editing.pointing.g)} />}
          {editing?.from === "cell" && (
            <input
              key={editing.key}
              autoFocus
              aria-label={`Edit ${editing.key}`}
              spellCheck={false}
              className={cx("sheet-editor", activeCell?.bold && "bold")}
              style={{ ...rectOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c }), width: editorWidth }}
              value={editing.text}
              onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
              ref={editorInput}
              onChange={(e) => setEditing({ ...editingRef.current!, text: e.target.value, pointing: undefined })}
              onKeyDown={onEditKey}
              onBlur={commit}
            />
          )}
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

/** The file Alto opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Sheets" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Sheets from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a sheet from Alto's Home, or make one with New file." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
