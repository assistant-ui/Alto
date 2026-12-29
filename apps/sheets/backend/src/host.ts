// Sheets' Statewire host: the file's sheet for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (sheetsHost). The cells live in the file's SQLite, one row a
// cell (Store); the state is what the page shows, read from there when the host is built and kept in step by each
// command. What the formulas compute is sheet.ts's, which the page runs too, so an agent reads what people see.
//
//   State   { cells: { "B3": { input, bold?, format? } }, widths: { "B": 140 }, here }
//   Tools   read { range? }          anyone on the file: each cell's input, its computed value and what it shows
//           write { cells }          owner, editor: cells by address, each its input or { input, bold, format }
//           clear { range }          owner, editor: empties the cells in a range, formatting too
//           insert_rows { row, count? }   owner, editor: empty rows before `row`; the cells under it move down
//           delete_rows { row, count? }   owner, editor: rows from `row`; the cells under them move up
//           wait_for_events { names?, cursor? }   statewire's: waits for `changed`
//   Events  changed   cells changed, on the page or by an agent: the range they're in, and how many
//
// Every change is per cell: a write sets only the cells it names, and only the fields it names in each, so two
// people, or a person and an agent, changing different cells at once both keep their change. The same cell changed at
// once ends as the last change left it. The page's other commands (sort, insertRows, deleteRows, setWidth) go
// through here too; moving rows rewrites every cell under them and every formula that reads them. Its events
// live in the file's SQLite (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts or
// upgrades. A command names its caller (`by`), so the MCP session that made a change doesn't hear it back. Hooks come
// from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { Here, type OpenIn } from "alto-ui/here-host";
import { useEffect, useState } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import {
  addr,
  applyChanges,
  bounds,
  checkChanges,
  clearing,
  colIndex,
  colName,
  display,
  evaluate,
  FORMATS,
  MAX_CHARS,
  MAX_COLS,
  MAX_INPUT,
  MAX_ROWS,
  MAX_WIDTH,
  MIN_WIDTH,
  movingRows,
  parseAddr,
  parseRange,
  rangeText,
  SheetError,
  sorting,
  used,
  type Cell,
  type Cells,
  type Changes,
  type Format,
  type Range,
  type Snapshot,
} from "../../shared/sheet";

export type State = { cells: Cells; widths: Record<string, number>; here: OpenIn[] };
export type Commands = {
  /** Changes cells by address: each its input alone, or { input?, bold?, format? } (null format: none). */
  write(changes: Changes | Record<string, unknown>, expected?: Snapshot): { changed: number };
  clear(range: string): { cleared: number };
  /** Sorts the rows of `range` by `column` (its letter), smallest first or, `descending`, largest first. */
  sort(range: string, column: string, descending?: boolean): { changed: number };
  /** Inserts `count` (default 1) empty rows before row `row` (from 1); the cells under it move down. */
  insertRows(row: number, count?: number): { changed: number };
  /** Deletes `count` (default 1) rows from row `row` (from 1); the cells under them move up. */
  deleteRows(row: number, count?: number): { changed: number };
  setWidth(column: string, width: number): { width: number };
};

/** The most cells one read answers: past them, it answers whole rows up to there and where to read on (`next`). */
const READ_CELLS = 2000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's sheet, in its SQLite: a row for each cell with something in it, and one for each column made wider. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS cells (cell TEXT PRIMARY KEY, input TEXT NOT NULL, bold INTEGER NOT NULL DEFAULT 0, format TEXT)`);
    sql(`CREATE TABLE IF NOT EXISTS columns (col TEXT PRIMARY KEY, width INTEGER NOT NULL)`);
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

/** The file as the host reads and writes it. Sheets (index.ts) gives it. */
interface SheetsFile {
  sheet: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
}

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

function mustWrite(ctx: StatewireHost.Ctx) {
  if (!canWrite(ctx)) reject("Only the file's owner and editors change the sheet. Ask the owner to make you an editor.", "forbidden");
}

const RANGE_HELP = `a cell (B3), a range (A1:C9), columns (A:C) or rows (2:5), within A1:${addr(MAX_ROWS - 1, MAX_COLS - 1)}`;

/** Row `row` (from 1) and `count` rows from it, as movingRows takes them: from 0, negative for a delete. Refused off the sheet. */
function rowsOf(row: unknown, count: unknown, del: boolean): [number, number] {
  const n = count ?? 1;
  if (!Number.isInteger(row) || (row as number) < 1 || (row as number) > MAX_ROWS) reject(`\`row\` is a row number from 1 to ${MAX_ROWS}, not ${JSON.stringify(row)}.`, "invalid");
  const most = del ? MAX_ROWS + 1 - (row as number) : MAX_ROWS - 1;
  if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > most) reject(`\`count\` is a number of rows from 1 to ${most}, not ${JSON.stringify(count)}.`, "invalid");
  return [(row as number) - 1, del ? -(n as number) : (n as number)];
}

function rangeOf(text: unknown, name = "range"): Range {
  const g = typeof text === "string" ? parseRange(text) : undefined;
  if (!g) reject(`\`${name}\` is ${RANGE_HELP}, not ${JSON.stringify(text)}.`, "invalid");
  return g!;
}

/**
 * The cells in `range` (every used one when left out) as an agent reads them: each one's input, its computed value,
 * and the text it shows where that differs; an error's code as its value, and why as `error`. Up to READ_CELLS
 * cells, in whole rows; `next` is the rest of the range.
 */
export function readCells(cells: Cells, range?: string) {
  const all = used(cells);
  const g = range === undefined ? all : rangeOf(range);
  const values = evaluate(cells);
  const out: Record<string, Record<string, unknown>> = {};
  let count = 0;
  let next: Range | undefined;
  if (g) {
    const keys = Object.keys(cells)
      .map((key) => ({ key, p: parseAddr(key)! }))
      .filter(({ p }) => p && p.r >= g.r1 && p.r <= g.r2 && p.c >= g.c1 && p.c <= g.c2)
      .sort((a, b) => a.p.r - b.p.r || a.p.c - b.p.c);
    for (let i = 0; i < keys.length;) {
      const row = keys[i]!.p.r;
      let j = i;
      while (j < keys.length && keys[j]!.p.r === row) j++;
      if (count && count + (j - i) > READ_CELLS) {
        next = { ...g, r1: row };
        break;
      }
      for (const { key } of keys.slice(i, j)) {
        const cell = cells[key]!;
        const v = values(key);
        const value = v instanceof SheetError ? v.code : v;
        const text = display(cell, v);
        out[key] = {
          input: cell.input,
          value,
          ...(typeof value === "number" && text !== String(value) && { text }),
          ...(v instanceof SheetError && { error: v.message }),
          ...(cell.bold && { bold: true }),
          ...(cell.format && { format: cell.format }),
        };
      }
      count += j - i;
      i = j;
    }
  }
  return {
    used: all ? rangeText(all) : null,
    ...(g && { range: rangeText(g) }),
    cells: out,
    ...(next && { next: rangeText(next) }),
  };
}

const SheetsHost = resource((file: SheetsFile) => {
  const [state] = useStatewireState<State>(() => ({ cells: file.sheet.cells(), widths: file.sheet.widths(), here: [] }));
  const [here] = useState(() => new Here((now) => void (state.here = now)));
  const changed = useMcpEvent({
    description: "Cells changed, on the page or by an agent: the range they're in, and how many.",
    payload: { type: "object", properties: { range: { type: "string" }, count: { type: "integer" } }, required: ["range", "count"] },
  });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  /** Every change to cells goes through here, as `ctx`'s caller: checked whole, kept a cell at a time, shown and announced. */
  function change(ctx: StatewireHost.Ctx, raw: unknown, expected?: Snapshot): number {
    mustWrite(ctx);
    const { changes, problems } = checkChanges(state.cells, raw, expected);
    if (problems.length)
      reject(problems.length === 1 ? problems[0]! : `${problems.length} problems: ${problems.slice(0, 5).join(" ")}${problems.length > 5 ? " …" : ""}`, "invalid");
    const done = applyChanges(state.cells, changes);
    for (const [key, cell] of Object.entries(done)) file.sheet.put(key, cell);
    const keys = Object.keys(done);
    if (keys.length) file.events.emit("changed", { range: rangeText(bounds(keys)!), count: keys.length }, ctx.caller);
    return keys.length;
  }

  const commands = useStatewireCommands({
    write(changes: Changes | Record<string, unknown>, expected?: Snapshot) {
      return { changed: change(this, changes, expected) };
    },
    clear(range: string) {
      mustWrite(this);
      return { cleared: change(this, clearing(state.cells, rangeOf(range))) };
    },
    sort(range: string, column: string, descending?: boolean) {
      mustWrite(this);
      const g = rangeOf(range);
      const col = typeof column === "string" && /^[A-Za-z]{1,3}$/.test(column) ? colIndex(column) : -1;
      if (col < g.c1 || col > g.c2) reject(`\`column\` is a column of the range, ${colName(g.c1)} to ${colName(g.c2)}, not ${JSON.stringify(column)}.`, "invalid");
      return { changed: change(this, sorting(state.cells, g, col, descending === true)) };
    },
    insertRows(row: number, count?: number) {
      mustWrite(this);
      const moved = movingRows(state.cells, ...rowsOf(row, count, false));
      if ("problem" in moved) return reject(moved.problem, "invalid");
      return { changed: change(this, moved.changes) };
    },
    deleteRows(row: number, count?: number) {
      mustWrite(this);
      const moved = movingRows(state.cells, ...rowsOf(row, count, true));
      if ("problem" in moved) return reject(moved.problem, "invalid");
      return { changed: change(this, moved.changes) };
    },
    setWidth(column: string, width: number) {
      mustWrite(this);
      const col = typeof column === "string" && /^[A-Za-z]{1,3}$/.test(column) ? colIndex(column) : -1;
      if (col < 0 || col >= MAX_COLS) reject(`\`column\` is a column from A to ${colName(MAX_COLS - 1)}, not ${JSON.stringify(column)}.`, "invalid");
      if (!Number.isFinite(width)) reject("`width` is a number of pixels.", "invalid");
      const w = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
      file.sheet.setWidth(colName(col), w);
      state.widths[colName(col)] = w;
      return { width: w };
    },
  });

  const mcp = useMcpServer({
    name: "sheets",
    instructions: `A spreadsheet: rows 1 to ${MAX_ROWS}, columns A to ${colName(MAX_COLS - 1)}. A cell holds an input: a number (12, 1,234.5, 12%), text, TRUE or FALSE, or a formula starting with =. Formulas use references (B3, $B$3), ranges (A1:B9, A:A, 2:5), + - * / ^ & and = <> < > <= >=, and SUM, AVERAGE, MIN, MAX, COUNT, SUMIF, COUNTIF (criteria such as ">10", "<>done", "a*"), IF, AND, OR, NOT, ABS, ROUND and CONCAT. An error shows in its cell: #REF! (off the sheet, or circular), #DIV/0!, #NAME?, #VALUE!, #NUM!, #N/A, #ERROR!, #CALC! (the sheet's formulas read too many cells at once: use smaller ranges). read gives each cell's input and what it computes to, as people see it. write sets cells by address and leaves the others as they are, so people can edit other cells meanwhile; clear empties a range; insert_rows and delete_rows move the rows under them, and formulas' references follow. A cell holds at most ${MAX_INPUT} characters, and the sheet ${MAX_CHARS} in all. wait_for_events waits for changed.`,
    tools: {
      read: tool({
        description: `The cells in a range (${RANGE_HELP}; left out, every used cell): each one's input, its computed value, the text it shows where that differs, and an error's reason. At most ${READ_CELLS} cells a read, in whole rows: \`next\` is the rest. \`used\` is the range the sheet's cells are in.`,
        parameters: { type: "object", properties: { range: { type: "string" } } },
        annotations: { readOnlyHint: true },
        execute: ({ range }) => readCells(state.cells, range),
      }),
      write: tool({
        description: `Sets cells by address. Each is its input (text such as "Name", "12" or "=SUM(B2:B9)"; a number; true or false; "" or null to empty it), or { input?, bold?, format? } where format is ${FORMATS.map((f) => `"${f}"`).join(", ")} or null. Cells not named are left as they are. Answers how many changed.`,
        parameters: {
          type: "object",
          properties: {
            cells: { type: "object", description: 'By address: { "A1": "Item", "B1": "Price", "B4": { "input": "=SUM(B2:B3)", "bold": true, "format": "currency" } }.' },
          },
          required: ["cells"],
        },
        execute: ({ cells }, { caller }) => commands.as(caller).write(cells as Record<string, unknown>),
      }),
      clear: tool({
        description: `Empties every cell in a range (${RANGE_HELP}): input, bold and format. Answers how many it cleared.`,
        parameters: { type: "object", properties: { range: { type: "string" } }, required: ["range"] },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: ({ range }, { caller }) => commands.as(caller).clear(range),
      }),
      insert_rows: tool({
        description: `Inserts empty rows before row \`row\` (1 to ${MAX_ROWS}): \`count\` of them, 1 if left out. The cells from that row down move down, and every formula's references follow the cells they name, as in other spreadsheets. Refused if it would push cells past row ${MAX_ROWS}. Answers how many cells changed.`,
        parameters: { type: "object", properties: { row: { type: "integer" }, count: { type: "integer" } }, required: ["row"] },
        execute: ({ row, count }, { caller }) => commands.as(caller).insertRows(row, count),
      }),
      delete_rows: tool({
        description: `Deletes \`count\` rows (1 if left out) from row \`row\`, their cells with them; the cells under them move up. A formula's reference to a deleted cell becomes #REF!, and a range loses the rows deleted. Answers how many cells changed.`,
        parameters: { type: "object", properties: { row: { type: "integer" }, count: { type: "integer" } }, required: ["row"] },
        annotations: { destructiveHint: true },
        execute: ({ row, count }, { caller }) => commands.as(caller).deleteRows(row, count),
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
