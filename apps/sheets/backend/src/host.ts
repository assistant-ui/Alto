// Sheets' Statewire host: the file's sheet for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (sheetsHost). The cells live in the file's SQLite, one row a
// cell (Store); the state is what the page shows, read from there when the host is built and kept in step by each
// command. What the formulas compute is sheet.ts's, which the page runs too, so an agent reads what people see.
//
//   State   { cells: { "B3": { input, bold?, format? } }, widths: { "B": 140 }, moves: { n, last }, here }
//   Tools   read { range? }          anyone on the file: each cell's input, its computed value and what it shows, `moves` and `rev`
//           write { cells, was?, moves? }  owner, editor: cells by address, each its input or { input, bold, format }
//           clear { range, rev?, moves? }  owner, editor: empties the cells in a range, formatting too
//           insert_rows { row, count?, moves? }   owner, editor: empty rows before `row`; the cells under it move down
//           delete_rows { row, count?, rev?, moves? }   owner, editor: rows from `row`; the cells under them move up
//           (`moves`: the count of the read the addresses are from; a change is made where those cells are now, or refused)
//           (`was`, `rev`: what the agent read where its change takes something away; without it, or if it has changed, refused: seen.ts)
//           wait_for_events { names?, cursor? }   statewire's: waits for `changed`
//   Events  changed   cells changed, on the page or by an agent: the range they're in, and how many
//
// Every change is per cell: a write sets only the cells it names, and only the fields it names in each, so two
// people, or a person and an agent, changing different cells at once both keep their change. The same cell changed by two
// people at once ends as the last change left it; an agent only replaces what it has read. The page's other commands (sort, unsort, insertRows, deleteRows, restoreRows,
// setWidth) go through here too; moving rows rewrites every cell under them and every formula that reads them, and
// is counted (moves) in the same step as the cells change: commit(), the one way the sheet changes. Its events
// live in the file's SQLite (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts or
// upgrades. A command names its caller (`by`), so the MCP session that made a change doesn't hear it back. Hooks come
// from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { Here, type OpenIn } from "alto-ui/here-host";
import { notDone, type Unread } from "alto-ui/as-seen";
import { useEffect, useState } from "react";
import type { Atomic } from "../../../shared/statewire-app";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { wholeCommands } from "../../../shared/whole-commands";
import { revOf, STALE, unreadBlock, unreadCells, type Saw } from "./seen";
import {
  applyChanges,
  bounds,
  clearingRange,
  colIndex,
  colName,
  deletedRows,
  deletingRows,
  DEFAULT_WIDTH,
  currencies,
  display,
  evaluate,
  FORMATS,
  inRows,
  insertingRows,
  isFormula,
  KEPT_MOVES,
  MAX_CHARS,
  MAX_COLS,
  MAX_INPUT,
  MAX_ROWS,
  MAX_WIDTH,
  merged,
  MIN_WIDTH,
  noteMove,
  parseAddr,
  RANGE_HELP,
  rangeOf,
  rangeText,
  Refused,
  restoringRows,
  SheetError,
  sortingRows,
  unsortingRows,
  used,
  writing,
  type Cell,
  type Cells,
  type Changes,
  type Format,
  type Mend,
  type Moves,
  type Plan,
  type Range,
  type RowMove,
  type Sheet,
  type Snapshot,
  type Values,
} from "../../shared/sheet";

/** `moves`: the row moves the sheet has had (sheet.ts Moves), which every command that names cells says it saw. */
export type State = { cells: Cells; widths: Record<string, number>; moves: Moves; here: OpenIn[] };
/**
 * `seen`, in every command that names cells, is state.moves.n as the sender saw it: rows that moved since move its
 * addresses and its formulas too, or it is refused when they can't be followed. Each answers `moves`, the count
 * after it: what its sender says it saw next. What each does is sheet.ts's (Commands), which the page runs too.
 */
export type Commands = {
  /** Changes cells by address: each its input alone, or { input?, bold?, format? } (null format: none). With `expected`, only while each is as it says. */
  write(changes: Changes | Record<string, unknown>, expected: Snapshot | undefined, seen: number): { changed: number; moves: number };
  clear(range: string, seen: number): { cleared: number; moves: number };
  /**
   * Sorts the rows of `range` by `column` (its letter), smallest first or, `descending`, largest first. Answers what
   * unsort takes to undo it: where the rows are (`range`), the cells it changed as they were (`before`), and every
   * cell in its rows as it left them (`rows`).
   */
  sort(range: string, column: string, descending: boolean, seen: number): { changed: number; moves: number; range: string; before: Snapshot; rows: Cells };
  /** Takes a sort back, as its answer says, while its rows are as it left them. `seen` is the count the sort answered. */
  unsort(range: string, before: Snapshot, rows: Cells, seen: number): { changed: number; moves: number };
  /** Inserts `count` (default 1) empty rows before row `row` (from 1); the cells under it move down. Answers where they went (`row`). */
  insertRows(row: number, count: number | undefined, seen: number): { changed: number; moves: number; row: number };
  /**
   * Deletes `count` (default 1) rows from row `row` (from 1); the cells under them move up. With `ifEmpty` (an insert
   * taken back), only while they are empty and no formula breaks without them. With `expected` and `mend` (a redo),
   * only while the restored rows still match and no formula breaks but those `mend` names.
   * Answers where the rows were (`row`), their cells (`gone`) and the formulas that read them (`mend`).
   */
  deleteRows(row: number, count: number | undefined, seen: number, ifEmpty?: boolean, expected?: Cells, mend?: Mend): { changed: number; moves: number; row: number; gone: Cells; mend: Mend };
  /** Restores the rows deleted at move `seen` and answers their cells and `mend` as restored, with any references that moved, for redo. */
  restoreRows(row: number, count: number, gone: Cells, mend: Mend, seen: number): { changed: number; moves: number; row: number; rows: Cells; mend: Mend };
  /**
   * With `expected` (a width undone or redone), refused unless the column is still that wide. Answers the new width, and
   * the one it replaced (`was`, absent from a file's older LiveWorker).
   */
  setWidth(column: string, width: number, expected?: number): { width: number; was?: number };
};

/** The most cells one read answers: past them, it answers whole rows up to there and where to read on (`next`). */
const READ_CELLS = 2000;
/** The most formulas one write says are errors. */
const ERRORS = 20;

/** Cells changed times cells there are, past which a change is sent as the whole sheet (about 20 ms of a page's time). */
const WHOLE_SHEET = 200_000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's sheet, in its SQLite: a row for each cell with something in it, and one for each column made wider. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS cells (cell TEXT PRIMARY KEY, input TEXT NOT NULL, bold INTEGER NOT NULL DEFAULT 0, format TEXT)`);
    sql(`CREATE TABLE IF NOT EXISTS columns (col TEXT PRIMARY KEY, width INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS moves (id INTEGER PRIMARY KEY CHECK (id = 1), n INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS row_moves (n INTEGER PRIMARY KEY, move TEXT NOT NULL)`);
  }

  /**
   * The row moves the sheet has had: how many, and the last of them. Kept, so a change sent before the LiveWorker
   * restarted is still told from one sent after, and still followed. A file from before the moves were kept, or one
   * whose last moves don't run up to the count, has only the count.
   */
  moves(): Moves {
    const n = Number(this.#sql(`SELECT n FROM moves WHERE id = 1`)[0]?.n ?? 0);
    const last: RowMove[] = [];
    let next = n;
    for (const row of this.#sql(`SELECT n, move FROM row_moves ORDER BY n DESC LIMIT ?`, KEPT_MOVES)) {
      const move = asMove(row.move);
      if (Number(row.n) !== next-- || !move) break;
      last.unshift(move);
    }
    return { n, last };
  }

  /** Keeps move number `n`, the sheet's latest. */
  noteMove(n: number, move: RowMove) {
    this.#sql(`INSERT INTO moves (id, n) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET n = excluded.n`, n);
    this.#sql(`INSERT INTO row_moves (n, move) VALUES (?, ?) ON CONFLICT (n) DO UPDATE SET move = excluded.move`, n, JSON.stringify(move));
    this.#sql(`DELETE FROM row_moves WHERE n <= ? OR n > ?`, n - KEPT_MOVES, n);
  }

  cells(): Cells {
    const cells: Cells = {};
    for (const row of this.#sql(`SELECT cell, input, bold, format FROM cells`)) {
      const format = FORMATS.includes(row.format as Format) ? (row.format as Format) : undefined;
      cells[String(row.cell)] = { input: String(row.input), ...(row.bold ? { bold: true as const } : {}), ...(format && { format }) };
    }
    return cells;
  }

  widths(): Record<string, number> {
    return Object.fromEntries(this.#sql(`SELECT col, width FROM columns`).map((r) => [String(r.col), Number(r.width)]));
  }

  /** Keeps one cell as it is now; null empties it. */
  put(key: string, cell: Cell | null) {
    if (!cell) this.#sql(`DELETE FROM cells WHERE cell = ?`, key);
    else
      this.#sql(
        `INSERT INTO cells (cell, input, bold, format) VALUES (?, ?, ?, ?) ON CONFLICT (cell) DO UPDATE SET input = excluded.input, bold = excluded.bold, format = excluded.format`,
        key,
        cell.input,
        cell.bold ? 1 : 0,
        cell.format ?? null,
      );
  }

  setWidth(col: string, width: number) {
    this.#sql(`INSERT INTO columns (col, width) VALUES (?, ?) ON CONFLICT (col) DO UPDATE SET width = excluded.width`, col, width);
  }
}

/** A kept row move as read back, or undefined for a row that isn't one. */
function asMove(text: unknown): RowMove | undefined {
  let m: unknown;
  try {
    m = JSON.parse(String(text));
  } catch {
    return undefined;
  }
  if (typeof m !== "object" || m === null) return undefined;
  const { at, count, to, back, totals, ...kept } = m as Record<string, unknown>;
  const row = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < MAX_ROWS;
  if (!row(at) || (back !== undefined && !Number.isInteger(back))) return undefined;
  const taken = back === undefined ? {} : { back: back as number };
  if (row(to) && to >= at) return { at, to, ...taken };
  if (typeof count !== "number" || !Number.isInteger(count) || count === 0 || Math.abs(count) > MAX_ROWS) return undefined;
  // Until Dec 31, 2026 an insert kept `true` for its one row of totals, with the longer runs by their range in `totals`.
  const grow = kept.grow === true ? Math.max(1, ...Object.values(totals ?? {})) : kept.grow;
  if (grow === undefined) return { at, count, ...taken };
  if (typeof grow !== "number" || count < 0 || !Number.isInteger(grow) || grow < 1 || grow > Math.max(1, MAX_ROWS - at - count)) return undefined;
  return { at, count, ...taken, grow };
}

/** The file as the host reads and writes it. Sheets (index.ts) gives it. */
interface SheetsFile {
  sheet: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  atomic: Atomic;
}

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

function mustWrite(ctx: StatewireHost.Ctx) {
  if (!canWrite(ctx)) reject("Only the file's owner and editors change the sheet. Ask the owner to make you an editor.", "forbidden");
}

/** A refusal of sheet.ts's, as the host's own. */
function refused<T>(work: () => T): T {
  try {
    return work();
  } catch (e) {
    if (e instanceof Refused) return reject(e.message, e.code);
    throw e;
  }
}

/**
 * What a read needs of the whole sheet: the range its cells are in, the cells of each row in column order, and every
 * computed value. It names cells without holding them, so a change of formatting alone keeps it. commit() drops
 * it when an input changes, a cell appears or goes, or rows move.
 */
type Reading = { all: Range | undefined; rows: { key: string; c: number }[][]; values: Values };

function readingOf(cells: Cells): Reading {
  const rows: Reading["rows"] = [];
  for (const key of Object.keys(cells)) {
    const p = parseAddr(key);
    if (p) (rows[p.r] ??= []).push({ key, c: p.c });
  }
  for (const row of rows) row?.sort((a, b) => a.c - b.c);
  return { all: used(cells), rows, values: evaluate(cells) };
}

/**
 * The cells in `range` (every used one when left out) as an agent reads them: each one's input, its computed value,
 * and the text it shows where that differs; an error's code as its value, and why as `error`. Up to READ_CELLS
 * cells, in whole rows; `next` is the rest of the range.
 */
function readCells(sheet: Sheet, range?: string, kept: { reading?: Reading } = {}) {
  const { cells } = sheet;
  const requested = range === undefined ? undefined : refused(() => rangeOf(range));
  const { all, rows, values } = (kept.reading ??= readingOf(cells));
  const signOf = currencies(cells);
  const g = requested ?? all;
  const out: Record<string, Record<string, unknown>> = {};
  let count = 0;
  let next: Range | undefined;
  if (g) {
    for (let r = g.r1; r <= g.r2; r++) {
      const row = rows[r]?.filter(({ c }) => c >= g.c1 && c <= g.c2);
      if (!row?.length) continue;
      if (count && count + row.length > READ_CELLS) {
        next = { ...g, r1: r };
        break;
      }
      for (const { key } of row) {
        const cell = cells[key]!;
        const v = values(key);
        const value = v instanceof SheetError ? v.code : v;
        const text = display(cell, v, signOf(key));
        out[key] = {
          input: cell.input,
          value,
          ...(typeof value === "number" && text !== String(value) && { text }),
          ...(v instanceof SheetError && { error: v.message }),
          ...(cell.bold && { bold: true }),
          ...(cell.format && { format: cell.format }),
        };
      }
      count += row.length;
    }
  }
  return {
    used: all ? rangeText(all) : null,
    ...(g && { range: rangeText(g) }),
    cells: out,
    ...(next && { next: rangeText(next) }),
    ...(g && { rev: revOf(sheet, next ? { ...g, r2: next.r1 - 1 } : g) }),
  };
}

const SheetsHost = resource((file: SheetsFile) => {
  // `state` is for writing. What reads the cells takes ctl.snapshot(), the same sheet as plain objects: `state` makes and
  // keeps a proxy for each cell that is read in it.
  const [state, ctl] = useStatewireState<State>(() => ({ cells: file.sheet.cells(), widths: file.sheet.widths(), moves: file.sheet.moves(), here: [] }));
  const [here] = useState(() => new Here((now) => void (state.here = now)));
  const changed = useMcpEvent({
    description: "Cells changed, on the page or by an agent: the range they're in, and how many.",
    payload: { type: "object", properties: { range: { type: "string" }, count: { type: "integer" } }, required: ["range", "count"] },
  });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);
  /** The last Reading. Only commit() knows when to drop it, as a change of formatting alone keeps it. */
  const [kept] = useState((): { reading?: Reading } => ({}));

  /**
   * Every change to the sheet goes through here, as `ctx`'s caller: the plan sheet.ts made of a command (refused
   * there, or whole), its cells and its row move, if it has one, kept in one write, and only then shown and announced:
   * one refused for want of room leaves the sheet as it was, never with half its rows moved. Nothing is awaited
   * between the plan and here, so the cells and the count change together, and rows never move any other way.
   */
  function commit(ctx: StatewireHost.Ctx, plan: Plan): number {
    const { changes, move } = plan;
    const { cells } = ctl.snapshot();
    // Before the cells change, so a commit that fails halfway leaves no reading of the cells as they were.
    const keysChanged = Object.keys(changes);
    if (kept.reading && (move || keysChanged.some((key) => {
      const cell = cells[key];
      return cell?.input !== merged(cell, changes[key]!)?.input;
    }))) kept.reading = undefined;
    const was: Cells = {};
    for (const key of keysChanged) if (cells[key]) was[key] = cells[key];
    const done = applyChanges(was, changes);
    file.atomic(() => {
      for (const [key, cell] of Object.entries(done)) file.sheet.put(key, cell);
      if (move) file.sheet.noteMove(state.moves.n + 1, move);
    });
    // A change of many cells goes to the pages as one new sheet, not cell by cell: a page applies each cell's change
    // with a pass over all the cells it has, so thousands of them at once held every open page for seconds.
    const count = keysChanged.length;
    if (count * (Object.keys(cells).length + count) > WHOLE_SHEET) {
      const next = { ...cells };
      applyChanges(next, changes);
      state.cells = next;
    } else applyChanges(state.cells, changes);
    if (move) noteMove(state.moves, move);
    const keys = Object.keys(done);
    if (keys.length) file.events.emit("changed", { range: rangeText(bounds(keys)!), count: keys.length }, ctx.caller);
    return keys.length;
  }

  /** Why each of the formulas at `keys` that shows an error does, by its address. */
  function errorsAt(keys: string[]): [string, string][] {
    const { cells } = ctl.snapshot();
    const formulas = keys.filter((key) => cells[key] && isFormula(cells[key].input));
    if (!formulas.length) return [];
    const { values } = (kept.reading ??= readingOf(cells));
    return formulas.flatMap((key): [string, string][] => {
      const v = values(key);
      return v instanceof SheetError ? [[key, `${v.code}: ${v.message}`]] : [];
    });
  }

  const mustHaveRead = (unread: Unread[]) => void (unread.length && reject(notDone(...unread), "stale"));

  // `saw`: an agent's calls alone. It doesn't see the sheet, so its write's answer has `errors`, too.
  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    write(changes: Changes | Record<string, unknown>, expected: Snapshot | undefined, seen: number, saw?: Saw) {
      mustWrite(this);
      const sheet = ctl.snapshot();
      const plan = refused(() => writing(sheet, changes, expected, seen));
      if (saw) mustHaveRead(unreadCells(sheet, plan.changes, saw.was, seen));
      const changed = commit(this, plan);
      const errors = saw ? errorsAt(Object.keys(plan.changes)) : [];
      return { changed, moves: state.moves.n, ...(errors.length && { errors: Object.fromEntries(errors.slice(0, ERRORS)), more: errors.length > ERRORS }) };
    },
    clear(range: string, seen: number, saw?: Saw) {
      mustWrite(this);
      const sheet = ctl.snapshot();
      const plan = refused(() => clearingRange(sheet, range, seen));
      if (saw) mustHaveRead(unreadBlock(sheet, range, Object.keys(plan.changes), saw.rev));
      return { cleared: commit(this, plan), moves: state.moves.n };
    },
    sort(range: string, column: string, descending: boolean, seen: number) {
      mustWrite(this);
      const sheet = ctl.snapshot();
      const plan = refused(() => sortingRows(sheet, range, column, descending, seen));
      const before: Snapshot = {};
      for (const key of Object.keys(plan.changes)) before[key] = sheet.cells[key] ?? null;
      const changed = commit(this, plan);
      return { changed, moves: state.moves.n, range: rangeText(plan.g), before, rows: inRows(ctl.snapshot().cells, plan.g.r1, plan.g.r2) };
    },
    unsort(range: string, before: Snapshot, rows: Cells, seen: number) {
      mustWrite(this);
      return { changed: commit(this, refused(() => unsortingRows(ctl.snapshot(), range, before, rows, seen))), moves: state.moves.n };
    },
    insertRows(row: number, count: number | undefined, seen: number) {
      mustWrite(this);
      const plan = refused(() => insertingRows(ctl.snapshot(), row, count, seen));
      return { changed: commit(this, plan), moves: state.moves.n, row: plan.at + 1 };
    },
    deleteRows(row: number, count: number | undefined, seen: number, ifEmpty?: boolean, expected?: Cells, mended?: Mend, saw?: Saw) {
      mustWrite(this);
      const sheet = ctl.snapshot();
      const plan = refused(() => deletingRows(sheet, row, count, seen, ifEmpty, expected, mended));
      const { gone, mend } = deletedRows(sheet.cells, plan.at, plan.count);
      if (saw) mustHaveRead(unreadBlock(sheet, `${plan.at + 1}:${plan.at + plan.count}`, Object.keys(gone), saw.rev));
      return { changed: commit(this, plan), moves: state.moves.n, row: plan.at + 1, gone, mend };
    },
    restoreRows(row: number, count: number, gone: Cells, mend: Mend, seen: number) {
      mustWrite(this);
      const plan = refused(() => restoringRows(ctl.snapshot(), row, count, gone, mend, seen));
      const changed = commit(this, plan);
      return { changed, moves: state.moves.n, row: plan.at + 1, rows: inRows(ctl.snapshot().cells, plan.at, plan.at + plan.count - 1), mend: plan.mend };
    },
    setWidth(column: string, width: number, expected?: number) {
      mustWrite(this);
      const col = typeof column === "string" && /^[A-Za-z]{1,3}$/.test(column) ? colIndex(column) : -1;
      if (col < 0 || col >= MAX_COLS) reject(`\`column\` is a column from A to ${colName(MAX_COLS - 1)}, not ${JSON.stringify(column)}.`, "invalid");
      if (!Number.isFinite(width)) reject("`width` is a number of pixels.", "invalid");
      const w = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
      const name = colName(col), was = state.widths[name] ?? DEFAULT_WIDTH;
      if (expected !== undefined && expected !== was) reject(`Column ${name} was resized since.`, "changed");
      file.sheet.setWidth(name, w);
      state.widths[name] = w;
      return { width: w, was };
    },
  }));

  /**
   * The count an agent's tool call says it saw: the `moves` a read answered it, or, left out, the count now (the
   * change is made where the addresses are at this moment).
   */
  function seenBy(moves: unknown): number {
    if (moves === undefined || moves === null) return state.moves.n;
    if (typeof moves !== "number" || !Number.isInteger(moves) || moves < 0 || moves > state.moves.n)
      reject(`\`moves\` is the number a read answered as \`moves\` (now ${state.moves.n}), not ${JSON.stringify(moves)}. Leave it out to change the sheet as it is now.`, "invalid");
    return moves as number;
  }
  const MOVES_PARAM = { type: "integer", description: "The `moves` of the read you have these addresses from, not of a later one: the change is made where those cells are now, or refused if they can't be followed." };

  const REV_PARAM = { type: "string", description: `The \`rev\` of each read that showed those cells, with spaces between. Needed when one of them has something in it. ${STALE}` };

  const mcp = useMcpServer({
    name: "sheets",
    instructions: `A spreadsheet: rows 1 to ${MAX_ROWS}, columns A to ${colName(MAX_COLS - 1)}. A cell holds an input: a number (12, 1,234.5, 12%), text, TRUE or FALSE, or a formula starting with =. Formulas use references (B3, $B$3), ranges (A1:B9, A:A, 2:5), + - * / ^ & and = <> < > <= >=, and SUM, AVERAGE, MIN, MAX, COUNT, SUMIF, COUNTIF (criteria such as ">10", "<>done", "a*"), IF, AND, OR, NOT, ABS, ROUND, ROUNDUP, ROUNDDOWN, NPV, IRR, PMT and CONCAT. An error shows in its cell: #REF! (off the sheet, or circular), #DIV/0!, #NAME?, #VALUE!, #NUM!, #N/A, #ERROR!, #CALC! (the sheet's formulas read too many cells, or too much long text, at once: use smaller ranges). read gives each cell's input and what it computes to, as people see it, and \`moves\`, how many times rows have been inserted, deleted or sorted. write sets cells by address and leaves the others as they are, so people can edit other cells meanwhile. People also type into the cells you have read: a write says in \`was\` what it read in each cell it replaces, and clear and delete_rows take the \`rev\` of each read that showed those cells. ${STALE} Without \`was\` or \`rev\`, or with one that isn't so any more, nothing is done, and the refusal says what is there now. clear empties a range; insert_rows and delete_rows move the rows under them, and formulas' references follow. People move rows while you work, and then B7 is another cell than the one you read: pass each of those four the \`moves\` of the read you have the addresses from, and it is made where your cells are now, or refused with a sentence if they can't be followed (read again then). Go on with that \`moves\` and those addresses until you read again, also after your own insert_rows and delete_rows. The \`moves\` those two answer goes with the rows as they are after them: use it for the new rows, at the \`row\` answered. A cell holds at most ${MAX_INPUT} characters, and the sheet ${MAX_CHARS} in all. wait_for_events waits for changed.`,
    tools: {
      read: tool({
        description: `The cells in a range (${RANGE_HELP}; left out, every used cell): each one's input, its computed value, the text it shows where that differs, and an error's reason. At most ${READ_CELLS} cells a read, in whole rows: \`next\` is the rest. \`used\` is the range the sheet's cells are in. \`moves\` counts the times rows were inserted, deleted or sorted: pass it to write, clear, insert_rows and delete_rows with the addresses of this read, so a change meant for the cells you read isn't made on others. If \`next\` answers another \`moves\`, rows moved in between, and some can be missing or there twice: read from the start again. \`rev\` stands for the cells this answer shows: pass it to clear or delete_rows when they go, and with \`next\`, each answer's.`,
        parameters: { type: "object", properties: { range: { type: "string" }, moves: { type: "integer", description: "As read gives it. Not used." } }, additionalProperties: false },
        annotations: { readOnlyHint: true },
        execute: ({ range }) => ({ ...readCells(ctl.snapshot(), range, kept), moves: state.moves.n }),
      }),
      write: tool({
        description: `Sets cells by address. Each is its input (text such as "Name", "12" or "=SUM(B2:B9)"; a number, one past ${Number.MAX_SAFE_INTEGER} as text; true or false; "" or null to empty it), or { input?, bold?, format? } where format is ${FORMATS.map((f) => `"${f}"`).join(", ")} or null. Cells not named are left as they are. A cell that has another input already is replaced only when \`was\` says what it is. Answers how many changed, the \`moves\` to go on with, and as \`errors\` why a formula in those cells shows an error (the first ${ERRORS} of them; \`more\` says whether some are left out). It is written all the same: correct it and write it again.`,
        parameters: {
          type: "object",
          properties: {
            cells: { type: "object", additionalProperties: true, description: 'By address: { "A1": "Item", "B1": "Price", "B4": { "input": "=SUM(B2:B3)", "bold": true, "format": "currency" } }.' },
            was: { type: "object", additionalProperties: true, description: 'The input you read in each cell of `cells` that had one, by the same address: { "A1": "Itm" }. Not needed for empty cells, or for bold and format alone.' },
            moves: MOVES_PARAM,
          },
          required: ["cells"],
          additionalProperties: false,
        },
        execute: async ({ cells, was, moves }, { caller }) => {
          const seen = seenBy(moves);
          // Not the count now: with it, the agent's other addresses would be taken for cells as they are now.
          return { ...(await commands.as(caller).write(cells as Record<string, unknown>, undefined, seen, { was })), moves: seen };
        },
      }),
      clear: tool({
        description: `Empties every cell in a range (${RANGE_HELP}): input, bold and format. Answers how many it cleared, and the \`moves\` to go on with.`,
        parameters: { type: "object", properties: { range: { type: "string" }, rev: REV_PARAM, moves: MOVES_PARAM }, required: ["range"], additionalProperties: false },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: async ({ range, rev, moves }, { caller }) => {
          const seen = seenBy(moves);
          return { ...(await commands.as(caller).clear(range, seen, { rev })), moves: seen };
        },
      }),
      insert_rows: tool({
        description: `Inserts empty rows before row \`row\` (1 to ${MAX_ROWS}): \`count\` of them, 1 if left out. The cells from that row down move down, and every formula's references follow the cells they name, as in other spreadsheets. Starting at the first row below the new rows, totals of any range ending just above the new rows include them. The first row without such a total ends the block. Refused if it would push cells past row ${MAX_ROWS}. Answers how many cells changed, the \`row\` they went in before, and \`moves\`.`,
        parameters: { type: "object", properties: { row: { type: "integer" }, count: { type: "integer" }, moves: MOVES_PARAM }, required: ["row"], additionalProperties: false },
        execute: ({ row, count, moves }, { caller }) => commands.as(caller).insertRows(row, count, seenBy(moves)),
      }),
      delete_rows: tool({
        description: `Deletes \`count\` rows (1 if left out) from row \`row\`, their cells with them; the cells under them move up. A formula's reference to a deleted cell becomes #REF!, and a range loses the rows deleted. Answers how many cells changed, the \`row\` they were deleted from, and \`moves\`.`,
        parameters: { type: "object", properties: { row: { type: "integer" }, count: { type: "integer" }, rev: REV_PARAM, moves: MOVES_PARAM }, required: ["row"], additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: async ({ row, count, rev, moves }, { caller }) => {
          // The rows' cells are the page's to keep for its undo; an agent that wants them reads them first.
          const { changed, moves: now, row: from } = await commands.as(caller).deleteRows(row, count, seenBy(moves), undefined, undefined, undefined, { rev });
          return { changed, moves: now, row: from };
        },
      }),
    },
    events: { changed },
    eventStore: file.events.store,
  });
  return {
    state,
    commands,
    mcp,
    contextChanged: (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) =>
      here.came(said, attach, canWrite((attach.caller.claims as AltoClaims).roles)),
    detached: (attach: StatewireHost.Attach) => here.left(attach),
  };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const sheetsHost = (file: SheetsFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => SheetsHost(file), env, sql);
