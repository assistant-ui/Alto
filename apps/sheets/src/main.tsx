// Sheets' page: the file's sheet, live for everyone on the file. The cells and the commands are the file's Statewire
// host's (backend/src/host.ts), over cloudTransport; what the formulas compute is backend/src/sheet.ts's, the same
// module the LiveWorker answers agents with. A change shows at once (the optimistic fold below runs the host's own
// rule on the page's copy) and goes to the file a cell at a time, so people editing other cells keep theirs.
//
// The grid draws only the rows in view. Mouse and keys as in any spreadsheet: click, drag or Shift for a range;
// arrows, Tab and Enter to move; type or Enter to edit; Delete empties; ⌘Z and ⌘⇧Z undo and redo this person's own
// changes (a cell someone changed since is left as they left it). Copy and paste are tab-separated text, what Google
// Sheets and Excel put on the clipboard; a copy from this page pastes its formulas, their references moved. Drawn with
// appos-ui, as the Baseline is: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { cloudTransport } from "appos-statewire/client";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "appos-ui";
import { composing } from "appos-ui/keys";
import { ArrowDownAZ, Bold, Ellipsis, Redo2, Undo2 } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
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
  parseAddr,
  parseRange,
  rangeText,
  sameCell,
  SheetError,
  shift,
  sorting,
  span,
  used,
  type Cell,
  type Cells,
  type Change,
  type Changes,
  type Format,
  type Range,
  type Values,
} from "../backend/src/sheet";
import { formatRows, parseRows } from "./csv";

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
type Step = { before: Record<string, Cell | null>; after: Record<string, Cell | null> };
/** The cell being edited: its address, the text so far, and whether arrows leave it (typed into) or move the caret. */
type Editing = { key: string; text: string; arrows: boolean; from: "cell" | "bar" };
/** What this page put on the clipboard last, to paste as cells (formulas, bold, format) rather than as text. */
type Copied = { text: string; g: Range; cells: (Cell | undefined)[][]; cut: boolean };

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const sameText = (a: string, b: string) => a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");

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
    const { changes, problems } = checkChanges(draft.cells, command.params[0]);
    if (!problems.length) applyChanges(draft.cells, changes);
  } else if (command.method === "clear") {
    const g = parseRange(String(command.params[0]));
    if (g) applyChanges(draft.cells, clearing(draft.cells, g));
  } else if (command.method === "sort") {
    const [range, column, descending] = command.params;
    const g = parseRange(String(range));
    if (g) applyChanges(draft.cells, sorting(draft.cells, g, colIndex(String(column)), descending === true));
  } else if (command.method === "setWidth") {
    const [column, width] = command.params;
    if (Number.isFinite(width)) draft.widths[String(column).toUpperCase()] = Math.round(clamp(width, MIN_WIDTH, MAX_WIDTH));
  }
}

/**
 * The rows in view: each cell's text as it shows, a number to the right, an error in red with why on hover; the row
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
        <td key={c} className={cn(typeof v === "number" && "num", (typeof v === "boolean" || error) && "mid", cell.bold && "bold", error && "err")} title={error ? v.message : undefined}>
          {display(cell, v)}
        </td>,
      );
    }
    rows.push(
      <tr key={r} data-r={r}>
        <th scope="row" className={cn(r >= on[0] && r <= on[1] && "on")}>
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
  const { state, commands } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = worker.roles.includes("owner") || worker.roles.includes("editor");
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
    const [from, to] = back ? [undos, redos] : [redos, undos];
    const step = from.current.pop();
    redraw();
    if (!step) return;
    const [want, put] = back ? [step.after, step.before] : [step.before, step.after];
    const changes: Changes = {};
    for (const key of Object.keys(want)) if (sameCell(cells[key], want[key])) changes[key] = asChange(put[key]);
    if (!Object.keys(changes).length) {
      setProblem(`Someone changed those cells since, so there's nothing of yours to ${back ? "undo" : "redo"} there.`);
      return;
    }
    to.current.push(step);
    selectRange(bounds(Object.keys(changes))!);
    commands.write(changes).then(
      () => setProblem(undefined),
      (e: unknown) => setProblem(errorText(e)),
    );
  }

  function startEdit(text?: string, arrows = false) {
    if (!canEdit) return setProblem("You can view this sheet. Its owner and editors change it.");
    setCorner(active);
    setEditing({ key: activeKey, text: text ?? cells[activeKey]?.input ?? "", arrows, from: "cell" });
  }

  /** Ends the edit, saving its text if it changed the cell. */
  function commit() {
    const e = editingRef.current;
    if (!e) return;
    setEditing(undefined);
    if (e.text !== (cells[e.key]?.input ?? "")) perform({ [e.key]: { input: e.text } });
  }

  function cancel() {
    setEditing(undefined);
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

  /** The rows a sort sorts: the selected ones, if more than one; else every used row under row 1, its header. */
  function sortRange(): Range | undefined {
    const allRows = sel.r1 === 0 && sel.r2 === MAX_ROWS - 1;
    if (sel.r2 > sel.r1 && !allRows) return inUse(sel, cells);
    const u = used(cells);
    return u && u.r2 >= 2 ? { r1: 1, c1: 0, r2: u.r2, c2: Math.max(u.c2, active.c) } : undefined;
  }

  function sort(descending: boolean) {
    const g = sortRange();
    if (!g || !canEdit) return;
    perform(sorting(cells, g, active.c, descending), () => commands.sort(rangeText(g), colName(active.c), descending));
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
    e.clipboardData?.setData("text/plain", text);
    e.preventDefault();
    copied.current = { text, g, cells: block, cut: cut && canEdit };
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
    if (!text) return;
    const mine = copied.current && sameText(copied.current.text, text) ? copied.current : undefined;
    const rows = mine ? undefined : parseRows(text, "\t");
    const h = mine ? mine.cells.length : rows!.length;
    const w = mine ? (mine.cells[0]?.length ?? 0) : Math.max(...rows!.map((r) => r.length));
    if (!h || !w) return;
    const fill = h === 1 && w === 1 && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2);
    const g = fill ? inUse(sel, cells) : { r1: sel.r1, c1: sel.c1, r2: sel.r1 + h - 1, c2: sel.c1 + w - 1 };
    if (g.r2 >= MAX_ROWS || g.c2 >= MAX_COLS) {
      return setProblem(`That's ${h} row${h === 1 ? "" : "s"} by ${w} column${w === 1 ? "" : "s"}: from ${addr(sel.r1, sel.c1)} it runs past the sheet, which ends at row ${MAX_ROWS} and column ${colName(MAX_COLS - 1)}.`);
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
    if (file.size > MAX_FILE_BYTES) return setProblem(`That file is ${(file.size / 1e6).toFixed(1)} MB; a sheet takes a CSV of up to ${MAX_FILE_BYTES / 1e6} MB.`);
    const rows = parseRows(await file.text(), ",");
    const h = rows.length;
    const w = Math.max(0, ...rows.map((r) => r.length));
    if (!h || !w) return setProblem("That file has no rows.");
    const at = { r: sel.r1, c: sel.c1 };
    if (at.r + h > MAX_ROWS || at.c + w > MAX_COLS) {
      return setProblem(`That file has ${h} rows and ${w} columns: from ${addr(at.r, at.c)} it runs past the sheet, which ends at row ${MAX_ROWS} and column ${colName(MAX_COLS - 1)}.`);
    }
    const changes: Changes = {};
    rows.forEach((row, i) => {
      for (let j = 0; j < w; j++) changes[addr(at.r + i, at.c + j)] = { input: row[j] ?? "" };
    });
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
          row.push(cells[key] ? display(cells[key], values(key)) : "");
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
    const inGrid = () => document.activeElement === scroller.current;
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
    const up = () => (dragging.current = false);
    addEventListener("pointerup", up);
    addEventListener("pagehide", commit);
    return () => {
      removeEventListener("pointerup", up);
      removeEventListener("pagehide", commit);
    };
  });

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || composing(e)) return;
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
    commit();
    move(...to);
    focusGrid();
  }

  function cellAt(target: EventTarget): Pos | undefined {
    const td = (target as Element).closest?.("td");
    const tr = td?.parentElement;
    if (!td || !tr?.dataset.r) return undefined;
    return { r: Number(tr.dataset.r), c: (td as HTMLTableCellElement).cellIndex - 1 };
  }

  function onPointerDown(e: ReactPointerEvent) {
    pointer.current = e.pointerType;
    const tr = (e.target as Element).closest?.("tbody th")?.parentElement;
    if (tr?.dataset.r) return selectHeader(e, { r: Number(tr.dataset.r) });
    // A touch or a pen picks a cell when it lifts without scrolling (onClick); a drag scrolls.
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const p = cellAt(e.target);
    if (!p) return;
    e.preventDefault();
    commit();
    select(p, e.shiftKey, false);
    dragging.current = true;
    focusGrid();
  }

  function onClick(e: ReactMouseEvent) {
    if (pointer.current === "mouse") return;
    const p = cellAt(e.target);
    if (!p) return;
    if (p.r === active.r && p.c === active.c && !editingRef.current && canEdit) return startEdit();
    commit();
    select(p, false, false);
    focusGrid();
  }

  /** A column's letter (`c`), a row's number (`r`) or the corner (neither): all of it; with Shift, from the active cell's. */
  function selectHeader(e: ReactPointerEvent, at: { r?: number; c?: number }) {
    if (e.button !== 0) return;
    e.preventDefault();
    commit();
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
      if (w !== from) commands.setWidth(colName(c), w).catch((err: unknown) => setProblem(errorText(err)));
      setResizing(undefined);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  }

  if (!state) {
    return (
      <div className="flex h-dvh flex-col text-body">
        <header className="flex h-bar items-center border-b px-gutter">
          <h1 className="text-title">Sheets</h1>
        </header>
        <p className="py-6 text-center text-muted-foreground">Opening the sheet…</p>
      </div>
    );
  }

  const activeCell = cells[activeKey];
  const activeValue = values(activeKey);
  const activeError = activeValue instanceof SheetError ? activeValue : undefined;
  const activeFormat: Format | "auto" = activeCell?.format ?? "auto";
  const toSort = sortRange();
  const menuDone = (e: Event) => {
    e.preventDefault();
    focusGrid();
  };
  const editorWidth = Math.min(480, Math.max(widthOf(active.c), (editing?.text.length ?? 0) * 7.5 + 16));

  return (
    <div className="flex h-dvh flex-col text-body">
      <header className="flex h-bar shrink-0 items-center gap-0.5 border-b bg-background px-gutter">
        <h1 className="mr-2 text-title">Sheets</h1>
        {!canEdit && <span className="text-meta text-muted-foreground">View only</span>}
        <div className="flex-1" />
        {canEdit && (
          <>
            <Button variant="ghost" size="icon" aria-label="Undo" title="Undo (⌘Z)" disabled={!undos.current.length} onClick={() => (replay(true), focusGrid())}>
              <Undo2 strokeWidth={1.5} />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Redo" title="Redo (⌘⇧Z)" disabled={!redos.current.length} onClick={() => (replay(false), focusGrid())}>
              <Redo2 strokeWidth={1.5} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Bold"
              title="Bold (⌘B)"
              aria-pressed={!!activeCell?.bold}
              className={cn(activeCell?.bold && "bg-muted text-foreground")}
              onClick={() => (format({ bold: !activeCell?.bold }), focusGrid())}
            >
              <Bold strokeWidth={1.5} />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Number format" title="Number format" className="w-auto min-w-8 px-1.5 font-mono text-meta">
                  {FORMAT_SHORT[activeFormat]}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-52" onCloseAutoFocus={menuDone}>
                <DropdownMenuRadioGroup value={activeFormat} onValueChange={(v) => format({ format: v === "auto" ? null : (v as Format) })}>
                  {FORMAT_NAMES.map(([value, label, example]) => (
                    <DropdownMenuRadioItem key={value} value={value}>
                      {label}
                      <span className="ml-auto pl-4 font-mono text-meta text-muted-foreground">{example}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Sort" title="Sort">
                  <ArrowDownAZ strokeWidth={1.5} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-52" onCloseAutoFocus={menuDone}>
                <DropdownMenuLabel className="text-meta text-muted-foreground">
                  {toSort ? `Rows ${toSort.r1 + 1}–${toSort.r2 + 1}, by column ${colName(active.c)}` : "Nothing to sort under row 1 yet"}
                </DropdownMenuLabel>
                <DropdownMenuItem disabled={!toSort} onSelect={() => sort(false)}>
                  A to Z, smallest first
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!toSort} onSelect={() => sort(true)}>
                  Z to A, largest first
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="More" title="More">
              <Ellipsis strokeWidth={1.5} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-52" onCloseAutoFocus={menuDone}>
            {canEdit && (
              <>
                <DropdownMenuItem onSelect={() => fileInput.current?.click()}>Import CSV at {addr(sel.r1, sel.c1)}…</DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={exportCsv}>Export CSV</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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
      </header>

      <div className="flex h-subbar shrink-0 items-center gap-2 border-b px-gutter">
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
              const g = parseRange(name ?? "");
              if (!g) return setProblem(`Go to a cell (B3), a range (A1:C9), columns (A:C) or rows (2:5), up to ${addr(MAX_ROWS - 1, MAX_COLS - 1)}.`);
              setName(undefined);
              selectRange(g);
              focusGrid();
            }
          }}
          className="h-control w-24 shrink-0 rounded-control border bg-transparent px-2 font-mono text-meta outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <input
          aria-label={`Contents of ${activeKey}`}
          spellCheck={false}
          readOnly={!canEdit}
          value={editing ? editing.text : (activeCell?.input ?? "")}
          placeholder={canEdit ? "A value, or a formula: =SUM(A1:A9)" : ""}
          onFocus={() => canEdit && !editingRef.current && setEditing({ key: activeKey, text: activeCell?.input ?? "", arrows: false, from: "bar" })}
          onChange={(e) => setEditing({ ...(editingRef.current ?? { key: activeKey, arrows: false, from: "bar" }), text: e.target.value })}
          onKeyDown={onEditKey}
          onBlur={() => editingRef.current?.from === "bar" && commit()}
          className="h-control min-w-0 flex-1 rounded-control border bg-transparent px-2 font-mono text-meta outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </div>

      <div
        ref={scroller}
        tabIndex={0}
        role="region"
        aria-label="Sheet"
        aria-describedby="sheet-at"
        className="sheet-scroll min-h-0 flex-1"
        onKeyDown={onGridKey}
        onPointerDown={onPointerDown}
        onPointerOver={(e) => {
          const p = dragging.current ? cellAt(e.target) : undefined;
          if (p && (p.r !== corner.r || p.c !== corner.c)) setCorner(p);
        }}
        onClick={onClick}
        onDoubleClick={(e) => {
          const p = cellAt(e.target);
          if (p && pointer.current === "mouse") startEdit();
        }}
      >
        <div className="relative" style={{ width: lefts[MAX_COLS], height: HEAD_H + MAX_ROWS * ROW_H }}>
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
                  <th key={c} scope="col" className={cn(c >= sel.c1 && c <= sel.c2 && "on")} onPointerDown={(e) => selectHeader(e, { c })}>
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
          {editing?.from === "cell" && (
            <input
              key={editing.key}
              autoFocus
              aria-label={`Edit ${editing.key}`}
              spellCheck={false}
              className={cn("sheet-editor", activeCell?.bold && "font-semibold")}
              style={{ ...rectOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c }), width: editorWidth }}
              value={editing.text}
              onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
              onChange={(e) => setEditing({ ...editingRef.current!, text: e.target.value })}
              onKeyDown={onEditKey}
              onBlur={commit}
            />
          )}
        </div>
      </div>

      <footer className="flex h-subbar shrink-0 items-center border-t px-gutter text-meta">
        <p id="sheet-at" className="sr-only" aria-live="polite">
          {activeKey} {activeCell ? display(activeCell, activeValue) : "empty"}
        </p>
        {problem ? (
          <p role="alert" className="truncate text-destructive">
            {problem}
          </p>
        ) : activeError ? (
          <p className="truncate text-destructive">
            {activeKey}: {activeError.message}
          </p>
        ) : (
          <p className="truncate text-muted-foreground">Agents reach this sheet with the appOS CLI: appos attach &lt;this file's link, from Share&gt;.</p>
        )}
      </footer>
    </div>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Sheet worker={worker} />;
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Sheets</h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">
        <p className="py-6 text-center text-muted-foreground">{problem}</p>
      </main>
    </div>
  );
}

/** The file appOS opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (await appos.files.open({ kind: "Sheets" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Sheets from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a sheet from appOS's Home, or make one with New file." };
  try {
    return { worker: await appos.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
