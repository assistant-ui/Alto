// Sheets' one module for the page and the LiveWorker: a sheet's cells, the changes made to them, and what its formulas
// compute. The page draws what evaluate() gives and the LiveWorker answers agents with it, so both see the same values.
//
//   A cell     { input, bold?, format? }   input is what was typed: 12, hello, =SUM(A1:A3); a leading ' keeps it text
//   A sheet    { "B3": cell, … }           by address, only the cells with something in them
//   A change   { input?, bold?, format? }  what changes in one cell: the fields left out stay as they are
//
// Formulas: numbers, "text", TRUE and FALSE; references (B3, $B$3), ranges (A1:B9, A:A, A2:A, 2:5); + - * / ^ (power),
// & (joins text), = <> < > <= >=, a % after a number; and SUM, AVERAGE, MIN, MAX, COUNT, SUMIF, COUNTIF, IF, AND,
// OR, NOT, ABS, ROUND, ROUNDUP, ROUNDDOWN, NPV, IRR, PMT, CONCAT. Errors show in the cell: #REF! (a reference off the sheet, or a circular one), #DIV/0!,
// #NAME? (an unknown function or name), #VALUE! (text where a number goes), #NUM!, #N/A (the wrong number of
// arguments), #ERROR! (a formula that can't be read, or that Sheets has a fault with) and #CALC! (more calculation than one run does: MAX_WORK). Each
// comes with a sentence saying why.

import { BEFORE, BEHIND, DECIMAL_COMMA, GROUPED, narrow, PLAIN, SPACES } from "../../shared/amount";
export { narrow } from "../../shared/amount";

/** The sheet's size: rows 1 to 1000, columns A to Z. */
export const MAX_ROWS = 1000;
export const MAX_COLS = 26;
/** The longest input one cell takes, and all the cells' inputs together, in characters. */
export const MAX_INPUT = 5000;
export const MAX_CHARS = 1_000_000;
/** A column's width, in CSS pixels. */
export const DEFAULT_WIDTH = 100;
export const MIN_WIDTH = 32;
export const MAX_WIDTH = 800;

export const FORMATS = ["number", "percent", "currency"] as const;
export type Format = (typeof FORMATS)[number];
export type Cell = { input: string; bold?: true; format?: Format };
export type Cells = Record<string, Cell>;
export type Snapshot = Record<string, Cell | null>;
export type Change = { input?: string; bold?: boolean; format?: Format | null };
export type Changes = Record<string, Change>;

// --- Addresses ---------------------------------------------------------------------------------------------------

/** A column's letters from its index: 0 is A, 25 is Z, 26 is AA. */
export function colName(c: number): string {
  let name = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** A column's index from its letters, any case. */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** A cell's address from its row and column (both from 0): addr(2, 1) is B3. */
export const addr = (r: number, c: number) => `${colName(c)}${r + 1}`;

/** Row and column (from 0) of an address on the sheet (B3, b3, $B$3); undefined for one that isn't, or is off it. */
export function parseAddr(text: string): { r: number; c: number } | undefined {
  // As the cells have it, B3, without the pattern: each change of the sheet reads the address of every cell.
  const col = text.charCodeAt(0) - 65;
  if (col >= 0 && col < MAX_COLS && text.length < 6) {
    let row = 0;
    for (let i = 1; i < text.length && row <= MAX_ROWS; i++) {
      const digit = text.charCodeAt(i) - 48;
      row = digit >= 0 && digit <= 9 ? row * 10 + digit : NaN;
    }
    if (row >= 1 && row <= MAX_ROWS) return { r: row - 1, c: col };
  }
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(text.trim());
  if (!m) return undefined;
  const r = Number(m[2]) - 1;
  const c = colIndex(m[1]!);
  return r >= 0 && r < MAX_ROWS && c < MAX_COLS ? { r, c } : undefined;
}

/** A rectangle of cells, its rows and columns from 0, first to last inclusive. */
export type Range = { r1: number; c1: number; r2: number; c2: number };

const SHEET: Range = { r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 };

export const inRange = (g: Range, r: number, c: number) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;

/** The range from one corner to the other, either way round. */
export const span = (a: { r: number; c: number }, b: { r: number; c: number }): Range => ({
  r1: Math.min(a.r, b.r),
  c1: Math.min(a.c, b.c),
  r2: Math.max(a.r, b.r),
  c2: Math.max(a.c, b.c),
});

/**
 * A range as people write it: B3, A1:C9, whole columns (A:C), whole rows (2:5), any case. Undefined for text that
 * isn't one, or reaches off the sheet.
 */
export function parseRange(text: string): Range | undefined {
  const t = text.trim();
  const rows = /^\$?(\d{1,7}):\$?(\d{1,7})$/.exec(t);
  if (rows) {
    const [a, b] = [Number(rows[1]) - 1, Number(rows[2]) - 1];
    return a >= 0 && b >= 0 && a < MAX_ROWS && b < MAX_ROWS ? { r1: Math.min(a, b), c1: 0, r2: Math.max(a, b), c2: MAX_COLS - 1 } : undefined;
  }
  const cols = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/.exec(t);
  if (cols) {
    const [a, b] = [colIndex(cols[1]!), colIndex(cols[2]!)];
    return a < MAX_COLS && b < MAX_COLS ? { r1: 0, c1: Math.min(a, b), r2: MAX_ROWS - 1, c2: Math.max(a, b) } : undefined;
  }
  const [from, to = from, more] = t.split(":");
  if (more !== undefined || from === undefined) return undefined;
  const a = parseAddr(from);
  const b = parseAddr(to);
  return a && b ? span(a, b) : undefined;
}

/** How people write a range: B3, A1:C9, A:C, 2:5. */
export function rangeText(g: Range): string {
  if (g.r1 === 0 && g.r2 === MAX_ROWS - 1) return `${colName(g.c1)}:${colName(g.c2)}`;
  if (g.c1 === 0 && g.c2 === MAX_COLS - 1) return `${g.r1 + 1}:${g.r2 + 1}`;
  const a = addr(g.r1, g.c1);
  return g.r1 === g.r2 && g.c1 === g.c2 ? a : `${a}:${addr(g.r2, g.c2)}`;
}

/** The smallest range that holds every one of these cells' addresses; undefined for none. */
export function bounds(keys: Iterable<string>): Range | undefined {
  let g: Range | undefined;
  for (const key of keys) {
    const p = parseAddr(key);
    if (!p) continue;
    g = g ? span({ r: Math.min(g.r1, p.r), c: Math.min(g.c1, p.c) }, { r: Math.max(g.r2, p.r), c: Math.max(g.c2, p.c) }) : span(p, p);
  }
  return g;
}

// --- Changes -----------------------------------------------------------------------------------------------------

const codePointWidth = (code: number) => (code > 0xffff ? 2 : 1);

/**
 * Count Unicode code points without making an array of a whole input, which may be too long. A formula's function counts
 * only a text that is charged to its run: one it was given (Run's `at`), or one it made, through counted().
 */
function characters(text: string): number {
  if (text.length < 2) return text.length;
  const first = text.search(/[\uD800-\uDBFF]/);
  if (first < 0) return text.length;
  let count = first;
  for (let i = first; i < text.length; i += codePointWidth(text.codePointAt(i)!)) count++;
  return count;
}

/** The cell a change leaves, or undefined when it leaves nothing (no input, no bold, no format). */
export function merged(cell: Cell | undefined, change: Change): Cell | undefined {
  const input = change.input ?? cell?.input ?? "";
  const bold = change.bold ?? cell?.bold ?? false;
  const format = change.format === undefined ? cell?.format : (change.format ?? undefined);
  if (!input && !bold && !format) return undefined;
  return { input, ...(bold && { bold: true as const }), ...(format && { format }) };
}

export const sameCell = (a: Cell | undefined | null, b: Cell | undefined | null) =>
  (a?.input ?? "") === (b?.input ?? "") && !!a?.bold === !!b?.bold && (a?.format ?? null) === (b?.format ?? null);

/** The change that makes a cell exactly `cell` (none: empty). */
export const asChange = (cell: Cell | undefined | null): Change => ({ input: cell?.input ?? "", bold: !!cell?.bold, format: cell?.format ?? null });

/**
 * `raw` as changes, or every problem with it. A change is { input?, bold?, format? }; agents may write a cell as its
 * input alone: a string, a number, true or false, or null for none. Checked against `cells`, the sheet it goes on, for
 * the limit on all the inputs together, unless not `counted`. Undo and redo also name the values they saw. A change in flight
 * must not replace somebody else's work that the page hasn't seen yet.
 */
export function checkChanges(cells: Cells, raw: unknown, expected?: Snapshot, counted = true): { changes: Changes; problems: string[] } {
  const changes: Changes = {};
  const problems: string[] = [];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { changes, problems: ['Send the cells as an object by address: { "A1": "Name", "B2": "=SUM(B3:B9)" }.'] };
  }
  let total = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const p = parseAddr(key);
    if (!p) {
      problems.push(`${JSON.stringify(key)} isn't a cell on the sheet: write an address from A1 to ${addr(MAX_ROWS - 1, MAX_COLS - 1)}.`);
      continue;
    }
    const at = addr(p.r, p.c);
    if (expected !== undefined && (!expected || !Object.hasOwn(expected, at) || !sameCell(cells[at], expected[at]))) {
      problems.push(`${at} changed while this edit was on its way. Check the sheet and try again.`);
      continue;
    }
    const given = isRecord(value) ? value.input : value;
    // The JSON it came in has lost its digits already: 1234567890123456789 arrives as 1234567890123456800.
    if (Number.isInteger(given) && !Number.isSafeInteger(given)) {
      problems.push(`${at}: a whole number past ${Number.MAX_SAFE_INTEGER} can lose digits when it is sent as a number. Send it as text, in quotes.`);
      continue;
    }
    let change: Change;
    if (value === null) change = { input: "" };
    else if (typeof value === "string") change = { input: value };
    else if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        problems.push(`${at}: ${value} isn't a number a cell holds.`);
        continue;
      }
      change = { input: String(value) };
    } else if (typeof value === "boolean") change = { input: value ? "TRUE" : "FALSE" };
    else if (typeof value === "object" && !Array.isArray(value)) {
      const v = value as Record<string, unknown>;
      change = {};
      const extra = Object.keys(v).filter((k) => k !== "input" && k !== "bold" && k !== "format");
      if (extra.length) problems.push(`${at}: a cell has input, bold and format, not ${extra.map((k) => JSON.stringify(k)).join(", ")}.`);
      if (v.input !== undefined) {
        if (typeof v.input === "string") change.input = v.input;
        else if (v.input === null) change.input = "";
        else if (typeof v.input === "number" && Number.isFinite(v.input)) change.input = String(v.input);
        else problems.push(`${at}: input is text, such as "12" or "=A1*2".`);
      }
      if (v.bold !== undefined) {
        if (typeof v.bold === "boolean") change.bold = v.bold;
        else problems.push(`${at}: bold is true or false.`);
      }
      if (v.format !== undefined) {
        if (v.format === null || FORMATS.includes(v.format as Format)) change.format = v.format as Format | null;
        else problems.push(`${at}: format is ${FORMATS.map((f) => `"${f}"`).join(", ")} or null, not ${JSON.stringify(v.format)}.`);
      }
    } else {
      problems.push(`${at}: write a cell as its input (text, a number, true or false) or as { input, bold, format }.`);
      continue;
    }
    if (change.input !== undefined) {
      const length = characters(change.input);
      if (length > MAX_INPUT)
        problems.push(`${at}: a cell holds at most ${MAX_INPUT} characters; this is ${length}.`);
      // Two keys in one write (A1 and $A$1) can name the same cell.
      total += length - characters(changes[at]?.input ?? "");
    }
    changes[at] = { ...changes[at], ...change };
  }
  if (!counted) return { changes, problems };
  // Each code point takes at least one UTF-16 unit. Most writes needn't scan the text already on the sheet.
  if (Object.values(cells).reduce((size, { input }) => size + input.length, total) > MAX_CHARS) {
    for (const [key, { input }] of Object.entries(cells)) if (changes[key]?.input === undefined) total += characters(input);
    if (total > MAX_CHARS)
      problems.push(
        `A sheet holds at most ${MAX_CHARS} characters in all its cells; this would make it ${total}. Clear some cells first.`,
      );
  }
  return { changes, problems };
}

/**
 * Makes `changes` on `cells` (in place: the LiveWorker's state, or the page's draft of it) and answers the cells
 * that changed, as they are now (null: emptied).
 */
export function applyChanges(cells: Cells, changes: Changes): Record<string, Cell | null> {
  const changed: Record<string, Cell | null> = {};
  for (const [key, change] of Object.entries(changes)) {
    const was = cells[key];
    const next = merged(was, change);
    if (sameCell(was, next)) continue;
    if (next) cells[key] = next;
    else delete cells[key];
    changed[key] = next ?? null;
  }
  return changed;
}

/** The changes that empty every cell in `g`: input, bold and format. */
export function clearing(cells: Cells, g: Range): Changes {
  const changes: Changes = {};
  for (const key of Object.keys(cells)) {
    const p = parseAddr(key);
    if (p && inRange(g, p.r, p.c)) changes[key] = asChange(null);
  }
  return changes;
}

// --- Values ------------------------------------------------------------------------------------------------------

export type ErrorCode = "#REF!" | "#DIV/0!" | "#NAME?" | "#VALUE!" | "#NUM!" | "#N/A" | "#ERROR!" | "#CALC!";
const ERROR_CODES: readonly string[] = ["#REF!", "#DIV/0!", "#NAME?", "#VALUE!", "#NUM!", "#N/A", "#ERROR!", "#CALC!"];

/** A cell's error: its code, as the cell shows it, and why. */
export class SheetError {
  readonly code: ErrorCode;
  readonly message: string;

  constructor(code: ErrorCode, message: string) {
    this.code = code;
    this.message = message;
  }
}

/** What a cell holds once computed: a number, text, TRUE or FALSE, nothing (null) or an error. */
export type Value = number | string | boolean | null | SheetError;

// Multiplying or dividing by 100 can move a decimal tie just below halfway (0.205 / 100 falls short of 0.00205).
export function shiftDecimal(n: number, places: number): number {
  if (n === 0) return n;
  const [mantissa, exponent] = n.toExponential().split("e");
  return Number(`${mantissa}e${Number(exponent) + places}`);
}

// Scale before conversion so 1e+310% fits as 1e+308 and long decimals round only once.
// A formula's number may have no exponent: =50% has none.
function percentage(mantissa: string, exponent = ""): number {
  return Number(`${mantissa}e${BigInt(exponent.slice(1)) - 2n}`);
}

/** What a currency and its number are written with, besides digits. */
export const MONEY_CHARS = `$₩€£¥RCHFkrzłKč'’${SPACES}`;

const NUMBER = new RegExp(String.raw`^([+-]?)(${BEFORE}?)([\d.][\d.,'’${SPACES}]*)([eE][+-]?\d+)?(%?)[${SPACES}]?(${BEHIND}?)$`);

/** How a number is spelled: `digits` in plain ones with a decimal point, `before` and `behind` its currency (behind with a space), and whether it has marks of thousands and a comma for the decimals. */
export type Spelling = { sign: string; before: string; digits: string; power: string; percent: string; behind: string; grouped: boolean; comma: boolean };

/**
 * How `text` spells a number, typed or shown; undefined for text that isn't one. Without a currency only 1,234.5 is one,
 * with one also 1.234,50 and 5,00. Three digits after an amount's only mark are thousands, 1.200 € as 1,200 €, except after
 * $, ₩, €, £ or ¥, where a point is the decimal one.
 */
export function spelling(text: string): Spelling | undefined {
  const [, sign = "", before = "", written = "", power = "", percent = "", behind = ""] = NUMBER.exec(text) ?? [];
  if (behind && (before || percent)) return undefined;
  const amount = written.trim();
  const as = (digits: string, grouped: boolean, comma: boolean) => ({ sign, before: before.replace(/\s/, " "), digits, power, percent, behind: behind && ` ${behind}`, grouped, comma });
  if (!before && !behind) return PLAIN.test(written) ? as(written.replaceAll(",", ""), written.includes(","), false) : undefined;
  const thousands = before.length !== 1 && /^[1-9]\d{0,2}\.\d{3}$/.test(amount);
  if (PLAIN.test(amount) && !thousands && !/^0+,/.test(amount)) return as(amount.replaceAll(",", ""), amount.includes(","), false);
  const [, mark, point] = GROUPED.exec(amount) ?? [];
  if (mark && mark !== point) {
    const [whole, part] = point ? amount.split(point) : [amount];
    return as(`${whole!.replace(/\D/g, "")}${part ? `.${part}` : ""}`, true, mark === "." || point === ",");
  }
  return DECIMAL_COMMA.test(amount) ? as(amount.replace(",", "."), false, true) : undefined;
}

/** `text`, a number with a decimal point, as spelling() reads it with one: 1.459 € gets a fourth decimal, as it would be 1459. Undefined for text that isn't one. */
export function withPoint(text: string): string | undefined {
  return [text, text.replace(/\.\d{3}(?!\d)/, (part) => `${part}0`)].find((way) => spelling(way)?.comma === false);
}

/** The currency a number is typed with, or "". It starts with a space if it goes behind the number. */
export function currencyOf(input: string): string {
  const s = spelling(narrow(input));
  return s ? s.before || s.behind : "";
}

/** A number as people type it: 12, -1.5, 1,234.5, 1e3, 12%, $5, 5,00 €, １２. Undefined for text that isn't one. */
export function parseNumber(text: string): number | undefined {
  const s = spelling(narrow(text));
  if (!s) return undefined;
  const n = s.percent ? percentage(s.digits, s.power) : Number(s.digits + s.power);
  if (!Number.isFinite(n)) return undefined;
  return s.sign === "-" ? -n : n;
}

/** What a cell that isn't a formula holds: its input read as a number, TRUE or FALSE, or text. */
export function literal(input: string): Value {
  if (input === "") return null;
  if (input.startsWith("'")) return input.slice(1);
  const n = parseNumber(input);
  if (n !== undefined) return n;
  const word = input.trim().toUpperCase();
  return word === "TRUE" ? true : word === "FALSE" ? false : input;
}

export const isFormula = (input: string) => input.length > 1 && input.startsWith("=");

/** Unformatted results and text joins keep safe integers exact and round other numbers to 15 significant digits. */
export function general(n: number): string {
  if (Number.isSafeInteger(n)) return String(n);
  const rounded = Number(n.toPrecision(15));
  return String(Number.isFinite(rounded) ? rounded : n);
}

/**
 * A non-negative number times 10^shift with `digits` decimals, written from its shortest digits: toFixed would show a
 * double's binary noise from 1e14 up and switch to exponents at 1e21.
 */
function fixed(r: number, digits: number, shift: number): string[] {
  if (!Number.isFinite(r)) return [String(r)];
  const [mantissa, exponent] = r.toExponential().split("e");
  const decimal = mantissa!.replace(".", "");
  const point = r === 0 ? 1 : Number(exponent) + 1 + shift;
  const whole = point <= 0 ? "0" : decimal.slice(0, point).padEnd(point, "0");
  const part = point < 0 ? "0".repeat(-point) + decimal : decimal.slice(point);
  return digits > 0 ? [whole, part.padEnd(digits, "0")] : [whole];
}

function grouped(n: number, digits: number, shift = 0): string {
  const [whole, part] = fixed(Math.abs(round(n, digits + shift)), digits, shift);
  const text = `${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${part ? `.${part}` : ""}`;
  return n < 0 && /[1-9]/.test(text) ? `-${text}` : text;
}

/** A number in a format: 1,234.50 (number), 12.50% (percent), $1,234.50 (currency, in `sign`; 1,234.50 € with one that currencyOf() has behind). */
export function formatNumber(n: number, format: Format, sign = "$"): string {
  if (format === "percent") {
    if (!Number.isFinite(n)) return `${n}%`;
    return `${grouped(n, 2, 2)}%`;
  }
  if (format === "currency") {
    const text = grouped(n, 2);
    if (sign.startsWith(" ")) return `${text}${sign}`;
    return text.startsWith("-") ? `-${sign}${text.slice(1)}` : `${sign}${text}`;
  }
  return grouped(n, 2);
}

/** A value as text, as & and CONCAT join it. */
export function textOf(v: Exclude<Value, SheetError>): string {
  return v === null ? "" : typeof v === "number" ? general(v) : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v;
}

/** The full text before fitting it to the column. An unformatted number keeps its spelling as typed, in plain digits. `sign`: what the Currency format shows (currencies), dollars when left out. */
export function display(cell: Cell | undefined, value: Value, sign?: string): string {
  if (value instanceof SheetError) return value.code;
  if (typeof value === "number") {
    if (cell?.format) return formatNumber(value, cell.format, currencyOf(cell.input) || sign);
    return cell && !isFormula(cell.input) ? narrow(cell.input) : general(value);
  }
  return textOf(value);
}

// --- Formulas: reading -------------------------------------------------------------------------------------------

/** One end of a reference as written: its row or column may be left out (A:A, A2:A, 2:5), and either may be fixed with $. */
type End = { r?: number; c?: number; ar: boolean; ac: boolean };

type Token =
  | { t: "num"; v: number; s: number; e: number }
  | { t: "str"; v: string; s: number; e: number }
  | { t: "err"; v: ErrorCode; s: number; e: number }
  | { t: "ref"; a: End; b?: End; s: number; e: number }
  | { t: "name"; v: string; s: number; e: number }
  | { t: "op"; v: string; s: number; e: number };

/** Why a formula can't be read. Not an Error: `parsed` keeps it, and by its stack an Error keeps the whole calculation it was thrown in. */
class ReadError {
  readonly message: string;

  constructor(message: string) {
    this.message = message;
  }
}

let report = (what: string) => console.error(`formula-fault: ${what}`);
const reported = new Set<string>();

/** Hands each fault in Sheets' own formula code to `to`, once: the error's name and its place in the code, never its message, which can quote what people wrote. */
export function onFormulaFault(to: (what: string) => void) {
  report = to;
}

/** Where in the code an error was thrown: the function, line and column of the first place its stack names, without the file's address. */
function placeOf(e: Error): string {
  const frame = /^(?:\s*at )?(.*?)[ @(]*(?:\w[\w+.-]*:|\/).*?:(\d+:\d+)\)?$/m.exec((e.stack ?? "").replace(e.message, ""));
  return frame ? `${frame[1] || "?"} ${frame[2]}` : "?";
}

/** Notes a fault in Sheets' own code, and answers what its formula's cell says. The other cells go on. */
function fault(where: "read" | "calculate", e: unknown): string {
  const what = e instanceof Error ? `${where} ${e.name} at ${placeOf(e)}` : `${where} ${typeof e}`;
  if (!reported.has(what)) {
    reported.add(what);
    report(what);
  }
  return "Sheets has a fault and can't work out this formula. The formula is kept as it is written.";
}

const CELL_REF = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/;
const COL_REF = /^(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.$])/;
const ROW_RANGE = /^(\$?)(\d{1,7})\s*:\s*(\$?)(\d{1,7})(?![A-Za-z0-9_(.$])/;
/**
 * What a formula that isn't whole may have, wherever a whole reference may stand: a row whose range has no second end yet
 * (2: or $2:), and the start of a reference, such as the second end of a range (B2:, B2:$, B2:B$). $ and a number alone may
 * be an amount, so it is read and stays as written. Every formula in the sheet is read by OPEN_REF as rows move, and two runs
 * of spaces that touch would take time by the square.
 */
const OPEN_ROW = /^(\$?)(\d{1,7})(?=\s*:\s*(?:\$\s*)?(?:[-),+*/^&=<>%]|$))/;
const OPEN_REF = /^(?::(?:\s*(?:\$[A-Za-z]{0,3}\$?|[A-Za-z]{1,3}\$))?|\$\d+(?:\.\d*)?|\$[A-Za-z]{0,3}\$?|[A-Za-z]{1,3}\$)(?=\s*(?:[-),+*/^&=<>%]|$))/;
/** A formula that may not be whole: one in the sheet (saved), or the one somebody is typing. Only there is 2: a row: saved, it is what they wrote. */
type Half = "saved" | "typed";
const OPS = ["<=", ">=", "<>", "+", "-", "*", "/", "^", "&", "=", "<", ">", "%", "(", ")", ","];

function end(m: RegExpExecArray, withRow: boolean): End {
  return { c: colIndex(m[2]!), ac: m[1] === "$", ...(withRow ? { r: Number(m[4]) - 1, ar: m[3] === "$" } : { ar: false }) };
}

/** A formula's tokens, from after its =. Each knows where it is in the text (s to e), for shift() to rewrite it. `half`: a text in quotes may still be open, and goes to the end, and a reference may be half written (OPEN_REF, and OPEN_ROW as it is typed). Throws only ReadError. */
function tokenize(src: string, half?: Half): Token[] {
  try {
    return tokensOf(src, half);
  } catch (e) {
    throw e instanceof ReadError ? e : new ReadError(fault("read", e));
  }
}

function tokensOf(src: string, half?: Half): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const rest = src.slice(i);
    const rows = ROW_RANGE.exec(rest);
    if (rows) {
      const a = { r: Number(rows[2]) - 1, ar: rows[1] === "$", ac: false };
      const b = { r: Number(rows[4]) - 1, ar: rows[3] === "$", ac: false };
      out.push({ t: "ref", a, b, s: i, e: i + rows[0].length });
      i += rows[0].length;
      continue;
    }
    // After a word or a value it is none: "at 10:".
    const before = out.at(-1);
    const row = half === "typed" && (!before || (before.t === "op" && before.v !== ")" && before.v !== "%")) ? OPEN_ROW.exec(rest) : undefined;
    if (row) {
      out.push({ t: "ref", a: { r: Number(row[2]) - 1, ar: row[1] === "$", ac: false }, s: i, e: i + row[0].length });
      i += row[0].length;
      continue;
    }
    const num = /^(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?(\s*%)?/.exec(rest);
    if (num) {
      const v = num[3] ? percentage(num[1]!, num[2]) : Number(num[0]);
      out.push({ t: "num", v, s: i, e: i + num[0].length });
      i += num[0].length;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let v = "";
      for (;;) {
        if (j >= src.length && half) break;
        if (j >= src.length) throw new ReadError("A text in quotes isn't closed: add its closing \".");
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            v += '"';
            j += 2;
            continue;
          }
          break;
        }
        v += src[j++];
      }
      out.push({ t: "str", v, s: i, e: j + 1 });
      i = j + 1;
      continue;
    }
    if (ch === "#") {
      const code = ERROR_CODES.find((c) => rest.toUpperCase().startsWith(c));
      if (!code) throw new ReadError(`${rest.slice(0, 8)} isn't an error code.`);
      out.push({ t: "err", v: code as ErrorCode, s: i, e: i + code.length });
      i += code.length;
      continue;
    }
    if (/[A-Za-z$_]/.test(ch)) {
      // A reference: B3, $B$3, B3:C9, A:C, A2:A. A name followed by ( is a function, even LOG10 (a cell, as letters
      // and digits).
      const cell = CELL_REF.exec(rest);
      const col = cell ? undefined : COL_REF.exec(rest);
      const first = cell ?? col;
      if (first) {
        const after = rest.slice(first[0].length);
        const colon = /^\s*:\s*/.exec(after);
        if (colon) {
          const tail = after.slice(colon[0].length);
          const cell2 = CELL_REF.exec(tail);
          const col2 = cell2 ? undefined : COL_REF.exec(tail);
          const second = cell2 ?? col2;
          // A:A2 isn't a range: a whole column runs to a whole column; a cell, to a cell or a whole column (A2:A).
          if (second && !/^[A-Za-z0-9_(.]/.test(tail.slice(second[0].length)) && !(col && cell2)) {
            const length = first[0].length + colon[0].length + second[0].length;
            out.push({ t: "ref", a: end(first, !!cell), b: end(second, !!cell2), s: i, e: i + length });
            i += length;
            continue;
          }
        }
        if (cell && !/^[A-Za-z0-9_(.]/.test(after)) {
          out.push({ t: "ref", a: end(cell, true), s: i, e: i + cell[0].length });
          i += cell[0].length;
          continue;
        }
      }
      const name = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
      if (name) {
        out.push({ t: "name", v: name[0], s: i, e: i + name[0].length });
        i += name[0].length;
        continue;
      }
    }
    const op = OPS.find((o) => rest.startsWith(o)) ?? (half ? OPEN_REF.exec(rest)?.[0] : undefined);
    if (!op) throw new ReadError(`${ch} can't go in a formula there.`);
    out.push({ t: "op", v: op, s: i, e: i + op.length });
    i += op.length;
  }
  return out;
}

type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "err"; v: SheetError }
  | { k: "name"; v: string }
  | { k: "ref"; r: number; c: number }
  | { k: "range"; g: Range }
  | { k: "neg"; x: Node }
  | { k: "pct"; x: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "call"; name: string; args: Node[] };

/** How tightly each operator binds (Excel's order): comparisons, &, + -, * /, ^; then a leading - and a trailing %. */
const BINARY: Record<string, number> = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };
const PREFIX = 6;
const POSTFIX = 7;
/** Parsing and evaluating one expression recurse. Chains between cells use their own stack. */
const MAX_DEPTH = 256;

function refNode(t: Extract<Token, { t: "ref" }>): Node {
  if (!t.b) return { k: "ref", r: t.a.r!, c: t.a.c! };
  const a = { r: t.a.r ?? SHEET.r1, c: t.a.c ?? SHEET.c1 };
  const b = { r: t.b.r ?? SHEET.r2, c: t.b.c ?? SHEET.c2 };
  return { k: "range", g: span(a, b) };
}

function parse(src: string): Node {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v: string) => toks[i]?.t === "op" && (toks[i] as { v: string }).v === v;
  const where = () => (toks[i] ? `at “${src.slice(toks[i]!.s, toks[i]!.e)}”` : "at its end");

  function expr(min: number, depth = 0): Node {
    if (depth > MAX_DEPTH) throw new ReadError("This formula is nested too deeply. Split it across cells.");
    let left = prefix(depth);
    for (;;) {
      const t = peek();
      if (t?.t !== "op") break;
      if (t.v === "%") {
        if (POSTFIX < min) break;
        i++;
        left = { k: "pct", x: left };
        continue;
      }
      const bp = BINARY[t.v];
      if (bp === undefined || bp < min) break;
      i++;
      left = { k: "bin", op: t.v, a: left, b: expr(bp + 1, depth + 1) };
    }
    return left;
  }

  function prefix(depth: number): Node {
    const t = toks[i++];
    if (!t) throw new ReadError("The formula ends too soon.");
    switch (t.t) {
      case "num":
        return { k: "num", v: t.v };
      case "str":
        return { k: "str", v: t.v };
      case "err":
        return { k: "err", v: new SheetError(t.v, t.v === "#REF!" ? "A reference here was to a cell that's no longer on the sheet." : `The formula holds ${t.v}.`) };
      case "ref":
        return refNode(t);
      case "name": {
        if (isOp("(")) {
          i++;
          const args: Node[] = [];
          if (isOp(")")) i++;
          else {
            for (;;) {
              args.push(expr(0, depth + 1));
              if (isOp(",")) {
                i++;
                continue;
              }
              if (isOp(")")) {
                i++;
                break;
              }
              throw new ReadError(`${t.v.toUpperCase()}( needs a , or ) ${where()}.`);
            }
          }
          return { k: "call", name: t.v.toUpperCase(), args };
        }
        const word = t.v.toUpperCase();
        return word === "TRUE" ? { k: "bool", v: true } : word === "FALSE" ? { k: "bool", v: false } : { k: "name", v: t.v };
      }
      case "op":
        if (t.v === "-") return { k: "neg", x: expr(PREFIX, depth + 1) };
        if (t.v === "+") return expr(PREFIX, depth + 1);
        if (t.v === "(") {
          const inner = expr(0, depth + 1);
          if (!isOp(")")) throw new ReadError(`A ( isn't closed: add a ) ${where()}.`);
          i++;
          return inner;
        }
    }
    i--;
    throw new ReadError(`Something is missing ${where()}.`);
  }

  if (!toks.length) throw new ReadError("The formula is empty.");
  const node = expr(0);
  if (i < toks.length) throw new ReadError(`Something is out of place ${where()}.`);
  return node;
}

/**
 * Formulas as read, by their text: the same text reads the same wherever it is (its references are where it says).
 * Kept up to 10,000 formulas and PARSED_CHARS characters of them, then started again: a formula as read takes about
 * fifty times its text, and the LiveWorker's memory is shared with other files.
 */
const parsed = new Map<string, Node | ReadError>();
const PARSED_CHARS = 250_000;
let parsedChars = 0;

function read(input: string): Node | ReadError {
  let node = parsed.get(input);
  if (!node) {
    try {
      node = parse(input.slice(1));
    } catch (e) {
      node = e instanceof ReadError ? e : new ReadError(fault("read", e));
    }
    if (parsed.size >= 10_000 || parsedChars + input.length > PARSED_CHARS) {
      parsed.clear();
      parsedChars = 0;
    }
    parsed.set(input, node);
    parsedChars += input.length;
  }
  return node;
}

/** Leave an invalid reference as written so a move can't make it point to an unrelated cell. */
function onSheet(t: Extract<Token, { t: "ref" }>): boolean {
  const inside = (e: End) => inRange(SHEET, e.r ?? 0, e.c ?? 0);
  return inside(t.a) && (!t.b || inside(t.b));
}

/**
 * The formula `input` moved by `dr` rows and `dc` columns, as a copy pastes it or a sort moves it: each reference
 * moves with it, except a part fixed with $. One moved off the sheet becomes #REF!. Anything else comes back as it is.
 */
export function shift(input: string, dr: number, dc: number): string {
  if (!isFormula(input) || (!dr && !dc)) return input;
  let toks: Token[];
  try {
    toks = tokenize(input.slice(1));
  } catch {
    return input;
  }
  const src = input.slice(1);
  let out = "";
  let at = 0;
  const move = (e: End): string | undefined => {
    const c = e.c === undefined || e.ac ? e.c : e.c + dc;
    const r = e.r === undefined || e.ar ? e.r : e.r + dr;
    if (c !== undefined && (c < 0 || c >= MAX_COLS)) return undefined;
    if (r !== undefined && (r < 0 || r >= MAX_ROWS)) return undefined;
    const col = c === undefined ? "" : `${e.ac ? "$" : ""}${colName(c)}`;
    const row = r === undefined ? "" : `${e.ar ? "$" : ""}${r + 1}`;
    return col + row;
  };
  for (const t of toks) {
    if (t.t !== "ref" || !onSheet(t)) continue;
    const a = move(t.a);
    const b = t.b && move(t.b);
    out += src.slice(at, t.s) + (a === undefined || (t.b && b === undefined) ? "#REF!" : t.b ? `${a}:${b}` : a);
    at = t.e;
  }
  return `=${out}${src.slice(at)}`;
}

/** The top or the bottom end of a range. */
type Edge = "lo" | "hi";

/** How many consecutive rows from `at` total any range ending just above the insert. */
function totalsBelow(cells: Cells, at: number): number {
  let r = at;
  for (; r < MAX_ROWS; r++) {
    let found = false;
    for (let c = 0; c < MAX_COLS; c++) {
      const cell = cells[addr(r, c)];
      if (cell && addedUp(cell.input, r).some((g) => g.r2 === at - 1 && g.r1 >= 0 && g.c2 < MAX_COLS)) {
        found = true;
        break;
      }
    }
    if (!found) break;
  }
  // A total in the first row may still be on its way to the file.
  return Math.max(1, r - at);
}

/**
 * The formula `input` after `count` rows are inserted before row `at` (from 0), or with a negative `count`, the
 * -count rows from `at` deleted: each reference follows the cells it names, $ or not, as in other spreadsheets. A
 * range takes in rows inserted inside it and loses the deleted ones; a reference to a cell deleted, or a range
 * deleted whole, becomes #REF!, and so does a cell pushed off the sheet (a range's end stops at its last row).
 * One whose last text in quotes isn't closed yet, as while it is typed, is followed too.
 * `r`: the formula's row before an insert. `grow` says how many rows of totals take it in.
 * `only`: just these rows follow (fixedRows), each as the end of its range that it was, and the others stay as written.
 * `half`: whether it is being typed.
 */
function rowsMoved(input: string, at: number, count: number, r?: number, grow = 0, only?: Map<number, Edge>, half: Half = "saved"): string {
  if (!isFormula(input) || !count) return input;
  let toks: Token[];
  try {
    toks = tokenize(input.slice(1), half);
  } catch {
    return input;
  }
  const src = input.slice(1);
  const last = at - count - 1;
  const under = r !== undefined && r >= at && r < at + grow ? addedUp(input, r).filter((g) => g.r2 === at - 1) : [];
  /** Where row `r` goes, or undefined for a deleted one; `edge` says which end of a range it is, which stays inside. */
  const row = (r: number, edge?: Edge): number | undefined => {
    if (r < at) return r;
    if (count > 0) return r + count < MAX_ROWS ? r + count : edge === "hi" ? MAX_ROWS - 1 : undefined;
    if (r > last) return r + count;
    return edge === "lo" ? at : edge === "hi" ? at - 1 : undefined;
  };
  const text = (e: End, r: number | undefined) => `${e.c === undefined ? "" : `${e.ac ? "$" : ""}${colName(e.c)}`}${r === undefined ? "" : `${e.ar ? "$" : ""}${r + 1}`}`;
  let out = "";
  let from = 0;
  for (const [i, t] of toks.entries()) {
    if (t.t !== "ref" || !onSheet(t)) continue;
    const place = (e: End) => 2 * i + (e === t.b ? 1 : 0);
    const stays = (e: End) => !!only && e.r !== undefined && !only.has(place(e));
    let moved: string;
    if (!t.b) {
      const r = stays(t.a) ? t.a.r : row(t.a.r!);
      if (r === t.a.r) continue;
      moved = r === undefined ? "#REF!" : text(t.a, r);
    } else if (t.a.r === undefined && t.b.r === undefined) {
      // Whole columns (A:C) stay whole columns.
      continue;
    } else {
      // A range's ends as written may run either way (B5:B2); the top one is lo, an end with no row (A2:A) the sheet's.
      const [ra, rb] = [t.a.r ?? MAX_ROWS - 1, t.b.r ?? MAX_ROWS - 1];
      const [lo, hi] = [Math.min(ra, rb), Math.max(ra, rb)];
      const { g } = refNode(t) as Extract<Node, { k: "range" }>;
      const grows = under.some((u) => u.r1 === g.r1 && u.r2 === g.r2 && u.c1 === g.c1 && u.c2 === g.c2);
      const to = (e: End, r: number) =>
        e.r === undefined || stays(e) ? e.r : grows && r === hi && (lo < hi || e === t.b) ? r + count : row(r, only?.get(place(e)) ?? (r === lo ? "lo" : "hi"));
      const [a, b] = [to(t.a, ra), to(t.b, rb)];
      const off = (e: End, r?: number) => e.r !== undefined && r === undefined;
      const gone = off(t.a, a) || off(t.b, b) || (!stays(t.a) && !stays(t.b) && count < 0 && lo >= at && hi <= last);
      if (!gone && a === t.a.r && b === t.b.r) continue;
      moved = gone ? "#REF!" : `${text(t.a, a)}:${text(t.b, b)}`;
    }
    out += src.slice(from, t.s) + moved;
    from = t.e;
  }
  return from ? `=${out}${src.slice(from)}` : input;
}

/**
 * The changes that insert `count` empty rows before row `at` (from 0), or with a negative `count`, delete the -count
 * rows from `at`: the cells under them move, and every formula's references follow (rowsMoved). Or why it can't: an
 * insert that would push cells off the sheet. `grow`: totals right under inserted rows take them in.
 */
export function movingRows(cells: Cells, at: number, count: number, grow = false): { changes: Changes; totals: number } | { problem: string } {
  if (count > 0) {
    let first = MAX_ROWS;
    for (const key of Object.keys(cells)) {
      const p = parseAddr(key);
      if (p && p.r >= at && p.r + count >= MAX_ROWS) first = Math.min(first, p.r);
    }
    if (first < MAX_ROWS)
      return {
        problem: `Row ${first + 1} has cells, and ${count} more row${count === 1 ? "" : "s"} would push them past row ${MAX_ROWS}, where the sheet ends. Clear them first, or insert fewer rows.`,
      };
  }
  const what = count > 0 ? `insert ${count === 1 ? "the row" : "the rows"}` : `delete ${count === -1 ? "the row" : "the rows"}`;
  const totals = grow && count > 0 ? totalsBelow(cells, at) : 0;
  const next: Cells = {};
  let total = 0;
  for (const [key, cell] of Object.entries(cells)) {
    const p = parseAddr(key);
    if (!p || (count < 0 && p.r >= at && p.r < at - count)) continue;
    const input = rowsMoved(cell.input, at, count, p.r, totals);
    // A formula gets longer when its references do (B9 to B10, a deleted cell to #REF!): said here, as what stops the rows.
    const length = characters(input);
    if (length > MAX_INPUT)
      return {
        problem: `Can't ${what}: the formula in ${key} would grow to ${length} characters as its references move, and a cell holds at most ${MAX_INPUT}. Shorten that formula first.`,
      };
    total += length;
    next[addr(p.r >= at ? p.r + count : p.r, p.c)] = { ...cell, input };
  }
  if (total > MAX_CHARS)
    return { problem: `Can't ${what}: with the formulas' references moved the sheet would hold ${total} characters, and it holds at most ${MAX_CHARS}. Clear some cells first.` };
  const changes: Changes = {};
  for (const key of new Set([...Object.keys(cells), ...Object.keys(next)])) if (!sameCell(cells[key], next[key])) changes[key] = asChange(next[key]);
  return { changes, totals };
}

// --- Rows that moved --------------------------------------------------------------------------------------------
//
// A change names its cells by address, as its sender saw the sheet. Rows inserted, deleted or sorted meanwhile put
// other cells at those addresses, so the sheet counts each such move (`n`) and keeps the last ones: a change says the
// count it saw, and its addresses are moved with the rows, or it is refused when they can't be (the row is gone, its
// rows were sorted, or the moves are too long ago).

/**
 * Rows inserted (count over 0) or deleted (under 0) at row `at` (from 0), or the rows `at` to `to` sorted. `back`:
 * the move takes that one back (by its number, the count it made): deleted rows put back, a sort undone. `grow`:
 * how many rows of totals take in an insert. Without it, none do.
 */
export type RowMove = ({ at: number; count: number; grow?: number } | { at: number; to: number }) & { back?: number };
/** How many row moves the sheet has had, and the last of them, oldest first: the last is move number `n`. */
export type Moves = { n: number; last: RowMove[] };
/** Twice the steps a page keeps to undo: taking each of a person's own row moves back counts one more. */
export const KEPT_MOVES = 256;

/** Counts a move, in place. */
export function noteMove(moves: Moves, move: RowMove) {
  moves.n++;
  moves.last.push(move);
  if (moves.last.length > KEPT_MOVES) moves.last.shift();
}

/** Move number `n`, while it is still kept. */
export function moveNumbered(moves: Moves, n: unknown): RowMove | undefined {
  return typeof n === "number" && Number.isInteger(n) && n <= moves.n ? moves.last[moves.last.length - 1 - (moves.n - n)] : undefined;
}

/**
 * The moves made since the sheet had had `seen` of them; undefined when that isn't known any more. A move taken back
 * since (`back`) leaves no trace: both are left out, so a cell is followed through a delete and its undo, or a sort
 * and its undo, as if neither had happened.
 */
export function movesSince(moves: Moves, seen: unknown): RowMove[] | undefined {
  if (typeof seen !== "number" || !Number.isInteger(seen)) return undefined;
  const k = moves.n - seen;
  if (k < 0 || k > moves.last.length) return undefined;
  const out: (RowMove & { n?: number })[] = [];
  moves.last.slice(moves.last.length - k).forEach((m, i) => {
    const j = m.back === undefined ? -1 : out.findIndex((o) => o.n === m.back);
    const undone = out[j];
    // Deleted rows that went back count as never deleted only if they went back exactly where they would be had they
    // stayed. (Two deletes at one place, taken back in the order they were made, don't: then both moves stand.)
    const stayed = undone && !("to" in undone) && !("to" in m) && undone.count === -m.count ? withRows(out.slice(j + 1), undone.at, m.count) : undefined;
    if (undone && "to" in undone && "to" in m) {
      // Every part of the sort: rows put back inside it since (withRows) made two of it.
      for (let i = out.length - 1; i >= 0; i--) if (out[i]!.n === m.back) out.splice(i, 1);
    } else if (stayed?.at === m.at) out.splice(j, out.length - j, ...stayed.moves);
    else out.push({ ...m, n: seen + 1 + i });
  });
  return out;
}

/**
 * `since` as it would have been had the `n` rows deleted at `at` just before it still been there, and where those
 * rows are after it (`at`). A sort around the place comes out as two with its number; rows deleted on both sides of
 * it come out as two without one.
 */
function withRows(since: (RowMove & { n?: number })[], at: number, n: number): { moves: (RowMove & { n?: number })[]; at: number } {
  const moves: (RowMove & { n?: number })[] = [];
  for (const m of since) {
    if ("to" in m) {
      if (m.to < at) moves.push(m);
      else if (m.at >= at) moves.push({ ...m, at: m.at + n, to: m.to + n });
      else moves.push({ ...m, to: at - 1 }, { ...m, at: at + n, to: m.to + n });
    } else if (m.count > 0) {
      const insert = { ...m, at: m.at <= at ? m.at : m.at + n };
      if (m.grow && m.at <= at && at < m.at + m.grow) insert.grow = m.grow + n;
      moves.push(insert);
      if (m.at <= at) at += m.count;
    } else {
      const end = m.at - m.count;
      if (end <= at) {
        moves.push(m);
        at += m.count;
      } else if (m.at >= at) moves.push({ ...m, at: m.at + n });
      else {
        moves.push({ at: m.at, count: m.at - at }, { at: m.at + n, count: at - end });
        at = m.at;
      }
    }
  }
  return { moves, at };
}

/** Where row `r` is after `since`; undefined when it was deleted, or sorted with others. */
export function rowAfter(r: number, since: RowMove[]): number | undefined {
  for (const m of since) {
    if ("to" in m) {
      if (r >= m.at && r <= m.to) return undefined;
    } else if (r >= m.at) {
      if (m.count < 0 && r < m.at - m.count) return undefined;
      r += m.count;
    }
  }
  return r < MAX_ROWS ? r : undefined;
}

/** A place between rows (rows go in before row `r`) after `since`: where a deleted row was, if it was. */
export function pointAfter(r: number, since: RowMove[]): number {
  for (const m of since) if (!("to" in m) && r >= m.at) r = m.count < 0 && r < m.at - m.count ? m.at : r + m.count;
  return Math.min(r, MAX_ROWS - 1);
}

/** An address after `since`; undefined when its row can't be followed. Text that isn't an address comes back as it is. */
export function addrAfter(key: string, since: RowMove[]): string | undefined {
  const p = since.length ? parseAddr(key) : undefined;
  if (!p) return key;
  const r = rowAfter(p.r, since);
  return r === undefined ? undefined : addr(r, p.c);
}

/**
 * A range after `since`: the same rows, each of them, still one block in the same order; else undefined. Whole
 * columns stay whole. (Every row, not the two ends: a row deleted from the middle and another put in there leaves
 * the ends as far apart, and the range would take in somebody's new row.)
 */
export function rangeAfter(g: Range, since: RowMove[]): Range | undefined {
  if (!since.length || (g.r1 === 0 && g.r2 === MAX_ROWS - 1)) return g;
  const r1 = rowAfter(g.r1, since);
  if (r1 === undefined) return undefined;
  for (let r = g.r1 + 1; r <= g.r2; r++) if (rowAfter(r, since) !== r1 + r - g.r1) return undefined;
  return { ...g, r1, r2: r1 + g.r2 - g.r1 };
}

/**
 * The rows `r1` to `r2` a person has picked, after `since`: those of them that are left, with what was put in between them.
 * With none left, the row that is in the first one's place. A sort leaves them where they are, and so are whole columns.
 */
export function pickedAfter(r1: number, r2: number, since: RowMove[]): [number, number] {
  if (r1 === 0 && r2 === MAX_ROWS - 1) return [r1, r2];
  for (const m of since) {
    if ("to" in m) continue;
    const end = m.at - Math.min(m.count, 0);
    if (r1 >= m.at && r2 < end) r2 = r1;
    else {
      r1 = r1 >= end ? r1 + m.count : Math.min(r1, m.at);
      r2 = r2 >= end ? r2 + m.count : Math.min(r2, m.at - 1);
    }
  }
  return [Math.min(r1, MAX_ROWS - 1), Math.min(r2, MAX_ROWS - 1)];
}

/** The cells of a change or a snapshot, by their addresses after `since`; undefined when one can't be followed. */
export function keysAfter<T>(byKey: Record<string, T>, since: RowMove[]): Record<string, T> | undefined {
  if (!since.length) return byKey;
  // No prototype: a key that is no address stays as it is, and "__proto__" must stay a key.
  const out: Record<string, T> = Object.create(null);
  for (const [key, value] of Object.entries(byKey)) {
    const to = addrAfter(key, since);
    if (to === undefined) return undefined;
    out[to] = value;
  }
  return out;
}

/** A formula after `since`: its references follow the rows inserted and deleted, as the sheet's own formulas did. A sort leaves it, as it leaves the formulas outside it. `key`: the cell it is in, before them. `only`, `half`: rowsMoved's. */
export function inputAfter(input: string, since: RowMove[], key?: string, only?: Map<number, Edge>, half?: Half): string {
  let r = key && isFormula(input) ? parseAddr(key)?.r : undefined;
  for (const m of since) {
    if (!("to" in m)) input = rowsMoved(input, m.at, m.count, r, m.grow, only, half);
    r = r === undefined ? r : rowAfter(r, [m]);
  }
  return input;
}

/**
 * The same for a copied formula, before shift: only its rows fixed with $ follow. `own`: what was copied with it, where
 * that is pasted in the rows it had. The copy of one of its cells is in the same row there, so A$1 reads that and stays,
 * and $A$1 too where it is pasted in the columns it had (`over`). `by`: how many rows down it is pasted (shift's).
 */
export function copiedAfter(input: string, since: RowMove[], by: number, own?: Range, over = false): string {
  return since.length ? inputAfter(input, since, undefined, fixedRows(input, since, by, own, over)) : input;
}

/** The rows fixed with $ in a formula but for those of `own`'s cells, each by its token's place there (a move keeps it): twice that, and one more for a range's second end. With each, which end of its range it is: once some rows have moved, that can't be told from the rows. A range in one row grows from its fixed end to where its other one is pasted: above, the fixed one is the bottom. With both fixed, the first is the top. */
function fixedRows(input: string, since: RowMove[], by: number, own?: Range, over = false): Map<number, Edge> {
  const out = new Map<number, Edge>();
  if (!isFormula(input)) return out;
  try {
    tokenize(input.slice(1)).forEach((t, i) => {
      if (t.t !== "ref") return;
      const top = Math.min(t.a.r ?? MAX_ROWS, t.b?.r ?? MAX_ROWS);
      [t.a, t.b].forEach((e, j) => {
        if (!e?.ar || (own && (over || !e.ac) && e.c !== undefined && inRange(own, e.r!, e.c))) return;
        const other = j ? t.a : t.b;
        const bottom = other?.r !== e.r ? e.r !== top : other!.ar ? j === 1 : e.r! + by < pointAfter(e.r!, since);
        out.set(2 * i + j, bottom ? "hi" : "lo");
      });
    });
  } catch {
    // It can't be read, so it stays as it is (rowsMoved).
  }
  return out;
}

/** Whether the place `at` in a formula somebody is typing is in a reference or right behind it, where more of its number may come, or a colon that makes $2 a row. */
export function inReference(input: string, at: number): boolean {
  if (!isFormula(input)) return false;
  try {
    return tokenize(input.slice(1), "typed").some((t) => (t.t === "ref" || (t.t === "op" && /^\$\d+$/.test(t.v))) && at > t.s + 1 && at <= t.e + 1);
  } catch {
    return false;
  }
}

/**
 * `shown`, a formula somebody is typing, with its references as in `moved`, the same formula after rows moved, and where
 * the places `at` in it (the caret, a selection's ends) are then. A reference with one of them inside it stays as shown.
 * A formula that can't be read comes back as `moved`.
 */
export function typingAfter(shown: string, moved: string, at: number[]): { text: string; at: number[] } {
  if (shown === moved) return { text: shown, at };
  let was: Token[];
  let now: Token[];
  try {
    [was, now] = [tokenize(shown.slice(1), "typed"), tokenize(moved.slice(1), "typed")];
  } catch {
    return { text: moved, at: at.map((p) => Math.min(p, moved.length)) };
  }
  let text = "=";
  let from = 1;
  const to = [...at];
  was.forEach((t, i) => {
    const [s, e] = [t.s + 1, t.e + 1];
    const next = at.some((p) => p > s && p < e) ? shown.slice(s, e) : moved.slice(now[i]!.s + 1, now[i]!.e + 1);
    text += shown.slice(from, s) + next;
    from = e;
    at.forEach((p, j) => p >= e && (to[j]! += next.length - (e - s)));
  });
  return { text: text + shown.slice(from), at: to };
}

/**
 * The cells of a change or a snapshot after `since`: each at its address now (keysAfter), and each formula reading
 * the cells it read. Undefined when one can't be followed.
 */
export function cellsAfter<T>(byKey: Record<string, T>, since: RowMove[]): Record<string, T> | undefined {
  if (!since.length) return byKey;
  // No prototype: a key that is no address stays as it is, and "__proto__" must stay a key.
  const out: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(byKey)) {
    const to = addrAfter(key, since);
    if (to === undefined) return undefined;
    const cell = value as unknown;
    if (typeof cell === "string") out[to] = inputAfter(cell, since, key);
    else if (typeof cell === "object" && cell !== null && typeof (cell as { input?: unknown }).input === "string") out[to] = { ...cell, input: inputAfter((cell as { input: string }).input, since, key) };
    else out[to] = cell;
  }
  return out as Record<string, T>;
}

export const MOVED =
  "Rows were inserted, deleted or sorted before this change arrived, and its cells can't be found again from where they were, so it wasn't made. Look at the sheet as it is now and make the change again.";

/**
 * What a formula reads, as written: each reference as a range, and whether it was written as one, with a colon
 * (B2:B9, and B3:B3, but not B3). None for an input that isn't a formula, or can't be read.
 */
export function reads(input: string): { g: Range; range: boolean }[] {
  if (!isFormula(input)) return [];
  let toks: Token[];
  try {
    toks = tokenize(input.slice(1));
  } catch {
    return [];
  }
  const out: { g: Range; range: boolean }[] = [];
  for (const t of toks) {
    if (t.t !== "ref") continue;
    const n = refNode(t);
    out.push({ g: n.k === "ref" ? { r1: n.r, c1: n.c, r2: n.r, c2: n.c } : (n as Extract<Node, { k: "range" }>).g, range: !!t.b });
  }
  return out;
}

/**
 * The ranges, written as one, of rows above its own that a formula in row `r` reads as a total does, whatever its function:
 *   =SUM(B2:B9) in row 10      the rows above added up; =SUM(B2:B2) under one row too
 *   =SUM(B2:D2) in row 3       the one row above added up across, when the formula reads nothing in its own row
 * A row that reads its own row as well is data, whatever else it reads:
 *   =SUM(B3:D3)-SUM(B$2:D$2)   each row against the first
 *   =SUM(B$2:B3), =C2+B3       a running total
 */
function addedUp(input: string, r: number): Range[] {
  const read = reads(input);
  const ownRow = read.some(({ g }) => g.r1 <= r && g.r2 >= r);
  return read.flatMap(({ g, range }) => (range && g.r2 < r && (g.r2 > g.r1 || g.c1 === g.c2 || !ownRow) ? [g] : []));
}

// --- Formulas: computing -----------------------------------------------------------------------------------------

/** Where the sheet's cells are, column by column: each column's rows in order. */
class Columns {
  readonly #rows = new Map<number, number[]>();

  constructor(keys: Iterable<string>) {
    for (const key of keys) {
      const p = parseAddr(key);
      if (!p) continue;
      const rows = this.#rows.get(p.c);
      if (rows) rows.push(p.r);
      else this.#rows.set(p.c, [p.r]);
    }
    for (const rows of this.#rows.values()) rows.sort((a, b) => a - b);
  }

  /**
   * The cells there are in `g`, column by column. It costs the cells it gives and little else: a whole column costs
   * only the cells it has, and cells beside the range cost nothing, so the work evaluate() counts is the work done.
   */
  *in(g: Range): Generator<[number, number]> {
    for (let c = Math.max(0, g.c1); c <= Math.min(g.c2, MAX_COLS - 1); c++) {
      const rows = this.#rows.get(c);
      if (!rows) continue;
      for (let i = this.#first(rows, g.r1); i < rows.length && rows[i]! <= g.r2; i++) yield [rows[i]!, c];
    }
  }

  /** Calls `see` with each cell there is in `g`, as in() gives them, until it answers something: that answer. */
  each<T>(g: Range, see: (r: number, c: number) => T | void): T | void {
    for (let c = Math.max(0, g.c1); c <= Math.min(g.c2, MAX_COLS - 1); c++) {
      const rows = this.#rows.get(c);
      if (!rows) continue;
      for (let i = this.#first(rows, g.r1); i < rows.length && rows[i]! <= g.r2; i++) {
        const out = see(rows[i]!, c);
        if (out !== undefined) return out;
      }
    }
  }

  /** The first of `rows` at or after row `r`. */
  #first(rows: number[], r: number): number {
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid]! < r) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The same cells row by row, as text joins them. */
  inRows(g: Range): [number, number][] {
    return [...this.in(g)].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
}

const offSheet = (r: number, c: number) =>
  new SheetError("#REF!", `${colName(c)}${r + 1} is off the sheet: it has rows 1 to ${MAX_ROWS} and columns A to ${colName(MAX_COLS - 1)}.`);

/** Text read as a number for arithmetic (Excel's rule: "3" is 3), or #VALUE!. Empty text isn't 0: a missing number would go unseen. */
function toNumber(v: Value): number | SheetError {
  if (v instanceof SheetError || typeof v === "number") return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v.trim() === "") return new SheetError("#VALUE!", "One value is empty text, where a number goes.");
  return parseNumber(v) ?? new SheetError("#VALUE!", `“${v.length > 20 ? `${v.slice(0, 20)}…` : v}” is text, where a number goes.`);
}

function toBool(v: Value): boolean | SheetError {
  if (v instanceof SheetError || typeof v === "boolean") return v;
  if (v === null) return false;
  if (typeof v === "number") return v !== 0;
  const word = v.trim().toUpperCase();
  if (word === "TRUE") return true;
  if (word === "FALSE") return false;
  return new SheetError("#VALUE!", `“${v}” is text, where TRUE or FALSE goes.`);
}

/**
 * The lowercase letters that share a one-letter uppercase with another one, each with that other: µ with μ, ς with σ.
 * They are all of those (Unicode 18), but for ı, which stays apart from i. A letter whose uppercase is several letters
 * (ß, U+0390) stays apart from any other with that uppercase.
 */
const FOLDS = [..."µſ\u0345ςϐϑϕϖϰϱϵ\u1c80\u1c81\u1c82\u1c83\u1c84\u1c85\u1c86\u1c87\u1c88ẛ\u1fbe"].map((letter) => [letter, letter.toUpperCase().toLowerCase()] as const);
const FOLDABLE = new RegExp(`[${FOLDS.map(([letter]) => letter).join("")}]`);

/** `text` as comparisons see it, case aside. ß isn't SS. In native passes over the whole text: MAX_WORK's price for text counts on it. */
function caseKey(text: string) {
  const lower = text.toLowerCase();
  return FOLDABLE.test(lower) ? FOLDS.reduce((key, [letter, fold]) => key.replaceAll(letter, fold), lower) : lower;
}

/** `n` to 15 significant digits, which leaves out what binary fractions add (0.1+0.2 is 0.3). From 1e15 on as it is, so whole numbers stay exact. */
const to15Digits = (n: number) => (Math.abs(n) < 1e15 ? Number(n.toPrecision(15)) : n);

/** Below 0, 0 or above it as `x` is less than, equal to or more than `y`, each to 15 digits. Only two that are close need that rounding, which is slow. */
function difference(x: number, y: number): number {
  const d = x - y;
  return d === 0 || Math.abs(d) > 2e-14 * Math.max(Math.abs(x), Math.abs(y)) ? d : to15Digits(x) - to15Digits(y);
}

/** Comparison as spreadsheets do it: numbers before text before TRUE and FALSE; text case aside; nothing as 0 or "". */
function compare(a: Exclude<Value, SheetError>, b: Exclude<Value, SheetError>): number {
  const blank = (other: Exclude<Value, SheetError>) => (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0);
  const x = a === null ? blank(b) : a;
  const y = b === null ? blank(a) : b;
  const rank = (v: number | string | boolean) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "string") {
    const [p, q] = [caseKey(x), caseKey(y as string)];
    return p < q ? -1 : p > q ? 1 : 0;
  }
  return difference(Number(x), Number(y));
}

/**
 * Rounds by decimal digits as written (1.005 to 2 places is 1.01): ROUNDUP away from zero, ROUNDDOWN toward it, ROUND to
 * the nearer, half away from zero. It goes by the first 15 digits, or by all where the last one kept is the 15th or past it.
 */
function round(n: number, digits: number, way: "ROUND" | "ROUNDUP" | "ROUNDDOWN" = "ROUND"): number {
  if (!Number.isFinite(n)) return n;
  // Rounding up to 1e400 is as much too large as to any more.
  const d = Math.max(Math.trunc(digits), -400);
  if (Math.abs(n) * 10 ** d < 1e14) n = to15Digits(n);
  const [mantissa, exponent] = Math.abs(n).toExponential().split("e");
  const decimal = mantissa!.replace(".", "");
  const keep = Number(exponent) + 1 + d;
  if (n === 0) return 0;
  if (keep >= decimal.length) return n;
  // The discarded digits are never all zeros: toExponential() ends in none. The resulting integer can exceed Number.MAX_SAFE_INTEGER.
  const away = way === "ROUNDUP" || (way === "ROUND" && decimal[keep]! >= "5");
  const rounded = BigInt(decimal.slice(0, Math.max(keep, 0))) + (away ? 1n : 0n);
  return Number(`${n < 0 ? -rounded : rounded}e${-d}`);
}

const ARITY: Record<string, [number, number]> = {
  SUM: [1, 255],
  AVERAGE: [1, 255],
  MIN: [1, 255],
  MAX: [1, 255],
  COUNT: [1, 255],
  SUMIF: [2, 3],
  COUNTIF: [2, 2],
  IF: [2, 3],
  AND: [1, 255],
  OR: [1, 255],
  NOT: [1, 1],
  ABS: [1, 1],
  ROUND: [1, 2],
  ROUNDUP: [1, 2],
  ROUNDDOWN: [1, 2],
  NPV: [2, 255],
  IRR: [1, 2],
  PMT: [3, 5],
  CONCAT: [1, 255],
  CONCATENATE: [1, 255],
};

/**
 * The work one evaluate() does at most: a step for each cell a function reads in a range, and for each formula a
 * range holds when it works out what reads what, and one for each 32 characters of the texts formulas take and
 * criteria go through. Past it, the formulas still to compute show #CALC!, so a sheet of many big ranges or long texts
 * can't keep the page or the LiveWorker busy. The same function over the same range (=SUM(A:F) in every row) counts
 * once: its result is kept for the rest of the run. So is each text as criteria compare it (folded()).
 */
const MAX_WORK = 2_000_000;

class Exhausted extends Error {}

type Read = (r: number, c: number) => Value;

/**
 * One evaluate(): each cell's value so far, read by `at`, which counts the text it gives, or by `uncounted`, only for a
 * function that passes over cells' text or counts it itself (folded()); where the cells are, the results kept, the texts
 * criteria read (folded()), the branch each IF takes (ifBranch()), and the work done.
 */
type Run = { at: Read; uncounted: Read; rows: Columns; kept: Map<string, Value>; folded: Map<string, Folded>; branches: Map<Node[], Node>; work: number };

function spend(run: Run, steps = 1) {
  run.work += steps;
  if (run.work > MAX_WORK) throw new Exhausted();
}

/** Counts going through `v` once, if it is text, and answers it. A short text costs nothing beside the step for its cell. */
function counted<T extends Value>(v: T, run: Run): T {
  if (typeof v === "string") spend(run, Math.floor(v.length / 32));
  return v;
}

/** SUMIF's cells to add: as many as it looks in, from the top left of the ones it's given (as other spreadsheets do). */
const sumArea = (looked: Range, given: Range): Range => ({
  r1: given.r1,
  c1: given.c1,
  r2: given.r1 + looked.r2 - looked.r1,
  c2: given.c1 + looked.c2 - looked.c1,
});

/** A reference argument as a range (a cell is a range of one); undefined for any other. */
const areaOf = (n: Node): Range | undefined => (n.k === "range" ? n.g : n.k === "ref" ? { r1: n.r, c1: n.c, r2: n.r, c2: n.c } : undefined);

/** A sheet's computed values: every cell's, by address (nothing for an empty one). */
export type Values = (key: string) => Value;

/** A kept result must not retain the evaluator's temporary ranges and text caches. */
function valuesOf(known: Value[], inputs: (string | undefined)[]) {
  const valueAt = (r: number, c: number): Value => {
    if (r < 0 || r >= MAX_ROWS || c < 0 || c >= MAX_COLS) return offSheet(r, c);
    const i = r * MAX_COLS + c;
    const v = known[i];
    if (v !== undefined) return v;
    const input = inputs[i];
    // A formula not computed yet reads as nothing; evaluate() computes the ones a formula reads before it.
    return input === undefined || isFormula(input) ? null : (known[i] = literal(input));
  };
  const byKey: Values = (key) => {
    const p = parseAddr(key);
    return p ? valueAt(p.r, p.c) : null;
  };
  return { valueAt, byKey };
}

/**
 * Computes each formula after the ones it reads, without recursing down long chains. Formulas that read each
 * other in a circle are #REF!, and so is whatever reads them. A range is a step of its own between a formula and
 * the formulas in it, so a range many formulas read is gone through once. At MAX_WORK it stops: what's left is #CALC!.
 */
export function evaluate(cells: Cells): Values {
  return calculate(cells).byKey;
}

type Calculation = { byKey: Values; inputs: (string | undefined)[]; count: number };

/** The sign each cell shows in the Currency format, by address. */
export type Signs = (key: string) => string | undefined;

/**
 * The sign the Currency format shows in a cell: the one its amount is typed with, and in a formula the one of the cells
 * it reads, through other formulas too. "" where those have different ones, and undefined where none has one: then it is
 * dollars. A number without a sign in the Currency format is dollars as well. Past MAX_WORK it stops: "" from there on.
 */
export function currencies(cells: Cells): Signs {
  /** By cell, and by range (A1:B9), so a range many formulas read is gone through once. */
  const known = new Map<string, string | undefined>();
  /** The ranges read, by name. One may reach past the sheet, where there are no cells. */
  const ranges = new Map<string, Range>();
  let columns: Columns | undefined;
  let work = 0;
  const own = ({ input, format }: Cell) => currencyOf(input) || (format === "currency" && typeof literal(input) === "number" ? "$" : undefined);
  /** What a formula or a range reads; undefined for any other cell. */
  const readBy = (name: string): string[] | undefined => {
    const range = ranges.get(name);
    if (range) return Array.from((columns ??= new Columns(Object.keys(cells))).in(range), ([r, c]) => addr(r, c));
    if (!cells[name] || !isFormula(cells[name].input)) return undefined;
    return reads(cells[name].input).map(({ g }) => {
      const part = rangeText(g);
      if (part.includes(":")) ranges.set(part, g);
      return part;
    });
  };
  return (key) => {
    if (cells[key]?.format !== "currency") return undefined;
    // Not by recursion: formulas can read each other in long chains.
    const pending = [key];
    const reading = new Map<string, string[]>();
    while (pending.length) {
      const name = pending.at(-1)!;
      const parts = reading.get(name) ?? (known.has(name) ? undefined : readBy(name));
      if (parts && !reading.has(name)) {
        if ((work += 1 + parts.length) > MAX_WORK) return "";
        reading.set(name, parts);
        for (const part of parts) if (!known.has(part) && !reading.has(part)) pending.push(part);
        continue;
      }
      pending.pop();
      if (known.has(name)) continue;
      const cell = cells[name];
      if (!parts) {
        known.set(name, cell && own(cell));
        continue;
      }
      // €5 and 5 € are the same currency: the first says where it goes.
      const signs = parts.map((part) => known.get(part)).filter((sign) => sign !== undefined);
      known.set(name, new Set(signs.map((sign) => sign.trim())).size > 1 ? "" : signs.length ? signs[0] : cell?.format === "currency" ? "$" : undefined);
    }
    return known.get(key);
  };
}

/** Reuse the result of the last set of inputs. A blank formatted cell still counts toward range work. */
export function calculator() {
  let last: Calculation | undefined;
  return (cells: Cells) => (last = calculate(cells, last)).byKey;
}

function calculate(cells: Cells, previous?: Calculation): Calculation {
  // Full arrays: with gaps, as the cells come in any order, each is a slow look-up.
  const inputs: (string | undefined)[] = Array(MAX_ROWS * MAX_COLS).fill(undefined);
  const formulaAt: (string | undefined)[] = Array(MAX_ROWS * MAX_COLS).fill(undefined);
  let count = 0;
  const addrs = Object.keys(cells);
  for (const key of addrs) {
    const cell = cells[key]!;
    const p = parseAddr(key);
    if (!p) continue;
    const i = p.r * MAX_COLS + p.c;
    if (previous && previous.inputs[i] !== cell.input) previous = undefined;
    inputs[i] = cell.input;
    count++;
    if (isFormula(cell.input)) formulaAt[i] = key;
  }
  if (previous && count === previous.count) return previous;
  const values = new Map<string, Value>();
  const known: Value[] = Array(MAX_ROWS * MAX_COLS).fill(undefined);
  // Start in row order so write order can't change which formulas get #CALC!.
  const formulas = formulaAt.filter((key) => key !== undefined);
  const withFormulas = new Columns(formulas);
  const settle = (key: string, v: Value) => {
    values.set(key, v);
    const p = parseAddr(key)!;
    known[p.r * MAX_COLS + p.c] = v;
  };
  /** The ranges formulas read, by their name among the cells (":r1,c1,r2,c2", which no cell's address is). */
  const ranges = new Map<string, Range>();
  /** The ranges whose formulas all have their values. */
  const finished = new Set<string>();

  const { valueAt, byKey } = valuesOf(known, inputs);
  const run: Run = { at: (r, c) => counted(valueAt(r, c), run), uncounted: valueAt, rows: new Columns(addrs), kept: new Map(), folded: new Map(), branches: new Map(), work: 0 };

  const rangeKey = (g: Range) => {
    const key = `:${g.r1},${g.c1},${g.r2},${g.c2}`;
    if (!ranges.has(key)) ranges.set(key, g);
    return key;
  };

  /** Yield the formulas a condition reads before deciding which branch to follow. */
  function* walk(node: Node | ReadError): Generator<string> {
    if (node instanceof ReadError) return;
    const pending = [node];
    while (pending.length) {
      const n = pending.pop()!;
      switch (n.k) {
        case "ref": {
          const k = n.r < MAX_ROWS && n.c < MAX_COLS && n.r >= 0 ? addr(n.r, n.c) : undefined;
          if (k && cells[k] && isFormula(cells[k].input)) yield k;
          break;
        }
        case "range":
          yield rangeKey(n.g);
          break;
        case "neg":
        case "pct":
          pending.push(n.x);
          break;
        case "bin":
          pending.push(n.b, n.a);
          break;
        case "call": {
          if (n.name !== "IF") {
            let count = n.args.length;
            if (n.name === "SUMIF") {
              const [looked, , given] = n.args.map(areaOf);
              if (looked && given) {
                // The third argument gives only the starting cell. The first sets the size of the sum range.
                yield rangeKey(sumArea(looked, given));
                if (count === 3) count = 2;
              }
            }
            for (let i = count - 1; i >= 0; i--) pending.push(n.args[i]!);
            break;
          }
          if (n.args.length < ARITY.IF[0] || n.args.length > ARITY.IF[1]) break;
          // A dependency still without a value is in this circle. Neither branch can be chosen.
          let circular = false;
          for (const dep of walk(n.args[0]!)) {
            yield dep;
            if (!values.has(dep) && !finished.has(dep)) circular = true;
          }
          if (!circular) pending.push(ifBranch(n.args, run));
        }
      }
    }
  }

  /** A fault while one formula is worked out is that cell's error. Exhausted ends the whole run. */
  const faulty = (e: unknown) => {
    if (e instanceof Exhausted) throw e;
    return new SheetError("#ERROR!", fault("calculate", e));
  };

  function* reads(key: string): Generator<string> {
    const g = ranges.get(key);
    if (!g) {
      try {
        yield* walk(read(cells[key]!.input));
      } catch (e) {
        settle(key, faulty(e));
      }
      return;
    }
    for (const [r, c] of withFormulas.in(g)) {
      spend(run);
      // A formula that has its value needs no second visit. With a running total in every row, that is most of them.
      if (known[r * MAX_COLS + c] === undefined) yield addr(r, c);
    }
  }

  try {
    for (const { group, circular } of circles(formulas, reads)) {
      const own = group.filter((k) => !ranges.has(k));
      for (const k of group) if (ranges.has(k)) finished.add(k);
      if (!own.length) continue;
      if (circular) {
        const names = own.length > 1 ? `${own.slice(0, 4).join(", ")}${own.length > 4 ? "…" : ""} read each other` : `${own[0]} reads itself`;
        for (const key of own) settle(key, new SheetError("#REF!", `Circular reference: ${names}.`));
        continue;
      }
      const key = own[0]!;
      // Its condition had a fault (reads).
      if (values.has(key)) continue;
      const node = read(cells[key]!.input);
      try {
        const v = node instanceof ReadError ? new SheetError("#ERROR!", node.message) : scalar(node, run);
        settle(key, v === null ? 0 : v);
      } catch (e) {
        settle(key, faulty(e));
      }
    }
  } catch (e) {
    if (!(e instanceof Exhausted)) throw e;
    const stopped = new SheetError(
      "#CALC!",
      `Sheets stopped calculating: this sheet's formulas read more than ${grouped(MAX_WORK, 0)} cells, or too much long text. Read smaller ranges (A2:A200, not A:A) or shorter texts, or fewer.`,
    );
    for (const key of formulas) if (!values.has(key)) settle(key, stopped);
  }
  return { byKey, inputs, count };
}

/**
 * Tarjan's strongly connected components, without recursion. Yield each group as it finishes so its values
 * are available when the next IF condition needs them.
 */
function* circles(keys: string[], reads: (key: string) => Iterator<string>) {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  let next = 0;
  const visit = (v: string) => {
    index.set(v, next);
    low.set(v, next++);
    stack.push(v);
    onStack.add(v);
    return { v, deps: reads(v), self: false };
  };
  for (const start of keys) {
    if (index.has(start)) continue;
    const work = [visit(start)];
    while (work.length) {
      const top = work[work.length - 1]!;
      const dep = top.deps.next();
      if (!dep.done) {
        const w = dep.value;
        if (w === top.v) top.self = true;
        else if (!index.has(w)) work.push(visit(w));
        else if (onStack.has(w)) low.set(top.v, Math.min(low.get(top.v)!, index.get(w)!));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.v, Math.min(low.get(parent.v)!, low.get(top.v)!));
      if (low.get(top.v) === index.get(top.v)) {
        const group: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          group.push(w);
        } while (w !== top.v);
        yield { group: group.reverse(), circular: group.length > 1 || top.self };
      }
    }
  }
}

function checkedResult(v: Value): Value {
  return typeof v === "number" && !Number.isFinite(v) ? new SheetError("#NUM!", "The result is too big, or not a number.") : v;
}

/** What a function over a range reads, as text: the same SUM(A:F) anywhere reads the same. Null for any other call. */
const keys = new WeakMap<Node, string | null>();
function keyOf(n: Extract<Node, { k: "call" }>): string | null {
  let key = keys.get(n);
  if (key !== undefined) return key;
  key = null;
  if (n.args.some((a) => a.k === "range")) {
    const parts = n.args.map((a) =>
      a.k === "range"
        ? `r${a.g.r1},${a.g.c1},${a.g.r2},${a.g.c2}`
        : a.k === "ref"
          ? `c${a.r},${a.c}`
          : a.k === "num" || a.k === "bool"
            ? `${a.k[0]}${a.v}`
            : a.k === "str"
              ? `s${JSON.stringify(a.v)}`
              : undefined,
    );
    if (!parts.includes(undefined)) key = `${n.name}(${parts.join(";")})`;
  }
  keys.set(n, key);
  return key;
}

/** One value from a node: a range of one cell is that cell; a bigger one has no single value. */
function scalar(n: Node, run: Run): Value {
  switch (n.k) {
    case "num":
      return checkedResult(n.v);
    case "str":
    case "bool":
      return n.v;
    case "err":
      return n.v;
    case "name":
      return new SheetError("#NAME?", `${n.v} isn't a function or a name a formula knows. Put text in quotes: "${n.v}".`);
    case "ref":
      return run.at(n.r, n.c);
    case "range":
      if (n.g.r2 >= MAX_ROWS || n.g.c2 >= MAX_COLS || n.g.r1 < 0) return offSheet(Math.max(n.g.r1, n.g.r2), Math.max(n.g.c1, n.g.c2));
      if (n.g.r1 === n.g.r2 && n.g.c1 === n.g.c2) return run.at(n.g.r1, n.g.c1);
      return new SheetError("#VALUE!", `${rangeText(n.g)} is a range, where one value goes. Add it up with SUM(${rangeText(n.g)}), say.`);
    case "neg": {
      const v = numberIn(n.x, run);
      return v instanceof SheetError ? v : -v;
    }
    case "pct": {
      const v = numberIn(n.x, run);
      return v instanceof SheetError ? v : shiftDecimal(v, -2);
    }
    case "bin":
      return binary(n, run);
    case "call": {
      // Every cell it reads has its value by now (evaluate computes them first), so its result stands for the run.
      const key = keyOf(n);
      if (key !== null && run.kept.has(key)) return counted(run.kept.get(key)!, run);
      const v = checkedResult(call(n.name, n.args, run));
      if (key !== null) run.kept.set(key, v);
      return v;
    }
  }
}

const textTooLong = () =>
  new SheetError(
    "#VALUE!",
    `A text result can have at most ${MAX_INPUT} characters. Join fewer cells.`,
  );

/** A node's value read as a number, as toNumber() does. For empty text, the error names the cell that holds it. */
function numberIn(n: Node, run: Run, v = scalar(n, run)): number | SheetError {
  const cell = typeof v === "string" && v.trim() === "" && cellOf(n, run);
  return cell ? new SheetError("#VALUE!", `${cell} holds empty text, where a number goes.`) : toNumber(v);
}

/** The cell a node takes its value from as it is, if it does. */
function cellOf(n: Node, run: Run): string | undefined {
  if (n.k === "call" && n.name === "IF") return cellOf(ifBranch(n.args, run), run);
  return n.k === "ref" ? addr(n.r, n.c) : n.k === "range" ? addr(n.g.r1, n.g.c1) : undefined;
}

function binary(n: Extract<Node, { k: "bin" }>, run: Run): Value {
  const { op } = n;
  const a = scalar(n.a, run);
  const b = scalar(n.b, run);
  if (a instanceof SheetError) return a;
  if (b instanceof SheetError) return b;
  if (op === "&") {
    const text = textOf(a) + textOf(b);
    return text.length > MAX_INPUT && characters(counted(text, run)) > MAX_INPUT ? textTooLong() : text;
  }
  if (BINARY[op] === 1) {
    const d = compare(a, b);
    return op === "=" ? d === 0 : op === "<>" ? d !== 0 : op === "<" ? d < 0 : op === ">" ? d > 0 : op === "<=" ? d <= 0 : d >= 0;
  }
  const x = numberIn(n.a, run, a);
  if (x instanceof SheetError) return x;
  const y = numberIn(n.b, run, b);
  if (y instanceof SheetError) return y;
  if (op === "/" && y === 0) return new SheetError("#DIV/0!", "Division by zero.");
  const v = op === "+" ? x + y : op === "-" ? x - y : op === "*" ? x * y : op === "/" ? x / y : x ** y;
  if (op === "^" && x === 0 && y < 0) return new SheetError("#DIV/0!", "0 to a negative power divides by zero.");
  return checkedResult(v);
}

/**
 * Calls `see` with the values of an aggregate's arguments, until it answers an error: a valid reference's (a cell, a range)
 * as they are (`ref`), its empty cells left out, column by column or (`byRow`, as text joins them) row by row; any
 * other argument's, as computed. Answers the error that stopped it. `read` is run.uncounted for a `see` that passes
 * over cells' text.
 */
function eachArg(args: Node[], run: Run, see: (v: Value, ref: boolean) => SheetError | void, { byRow = false, read = run.at } = {}): SheetError | void {
  for (const n of args) {
    let out: SheetError | void = undefined;
    if (n.k === "range") {
      const g = n.g;
      if (g.r1 < 0 || g.r2 >= MAX_ROWS || g.c2 >= MAX_COLS) out = see(offSheet(g.r1 < 0 ? g.r1 : g.r2, g.c2), false);
      else if (!byRow)
        out = run.rows.each(g, (r, c) => {
          spend(run);
          return see(read(r, c), true);
        });
      else {
        // Putting the cells in rows is work on all of them, even when the text is full after a few.
        const cells = run.rows.inRows(g);
        spend(run, cells.length);
        for (const [r, c] of cells) if ((out = see(read(r, c), true))) break;
      }
    } else out = see(scalar(n, run), n.k === "ref" && inRange(SHEET, n.r, n.c));
    if (out) return out;
  }
}

/**
 * The numbers an aggregate (SUM, AVERAGE, MIN, MAX) takes: from a reference, only its numbers (its text and TRUE or
 * FALSE are left out); any other argument read as a number. The first error is the answer. `byRow` for NPV and IRR,
 * whose payments come in the order people read them.
 */
function numbers(args: Node[], run: Run, byRow = false): number[] | SheetError {
  const out: number[] = [];
  const stopped = eachArg(args, run, (v, ref) => {
    if (v instanceof SheetError) return v;
    if (ref) {
      if (typeof v === "number") out.push(v);
      return;
    }
    const n = toNumber(v);
    if (n instanceof SheetError) return n;
    out.push(n);
  }, { byRow, read: run.uncounted });
  return stopped ?? out;
}

// A formula can read MAX_WORK cells, including repeated ranges, plus up to 255 individual arguments.
const SUM_SCALE = 2 ** Math.ceil(Math.log2(MAX_WORK + ARITY.SUM[1]));
const additionError = (a: number, b: number, sum: number) => Math.abs(a) >= Math.abs(b) ? a - sum + b : b - sum + a;

/**
 * Neumaier summation saves amounts lost to rounding. The correction can itself
 * lose a small amount, so keep that too in case the larger amounts cancel.
 */
class Sum {
  #sum = 0;
  #correction = 0;
  #rest = 0;

  add(amount: number) {
    const n = amount / SUM_SCALE;
    const s = this.#sum;
    const next = s + n;
    this.#sum = next;
    // Keep the correction in the original units, including any part too small to scale.
    const error = additionError(s, n, next) * SUM_SCALE + (amount - n * SUM_SCALE);
    if (error === 0) return;
    const corrected = this.#correction + error;
    this.#rest += additionError(this.#correction, error, corrected);
    this.#correction = corrected;
  }

  /** Discount the subtotal and its rounding errors by one period, without raising the rate to a large power. */
  discount(by: number) {
    this.#sum *= by;
    this.#correction *= by;
    this.#rest *= by;
  }

  value(divisor = 1) {
    const total = this.#sum * SUM_SCALE + this.#correction;
    if (Number.isFinite(total)) return (total + this.#rest) / divisor;
    // The total may overflow even though the result fits. Divide before putting the scale back.
    return (this.#sum / divisor + this.#correction / divisor / SUM_SCALE) * SUM_SCALE;
  }
}

/** The value of payments starting now and its slope for IRR. */
function worth(payments: number[], rate: number): [number, number] {
  const x = 1 / (1 + rate);
  let [sum, slope] = [0, 0];
  for (let i = payments.length - 1; i >= 0; i--) {
    slope = slope * x + sum;
    sum = sum * x + payments[i]!;
  }
  return [sum, -slope * x * x];
}

/** Whether `payments` really are worth nothing at `rate`: what is left of them is only the rounding of their sum (`left`, as a part of it). */
function worthless(payments: number[], rate: number, left = 1e-12): boolean {
  // Counted from the end that weighs most, so that nothing grows past what a number holds.
  const late = rate < 0;
  const by = late ? 1 + rate : 1 / (1 + rate);
  let [sum, size] = [0, 0];
  for (let i = 0; i < payments.length; i++) {
    const n = payments[late ? i : payments.length - 1 - i]!;
    sum = sum * by + n;
    size = size * by + Math.abs(n);
  }
  return Math.abs(sum) <= left * size;
}

/**
 * The rate at which `payments` are worth nothing: Newton's steps from `guess`, and where they lead nowhere, the crossing
 * nearest to it that a search finds. An answer is put back in before it is given: one that doesn't fit is #NUM!.
 */
function irr(payments: number[], guess: number, run: Run): number | SheetError {
  if (!payments.some((n) => n > 0) || !payments.some((n) => n < 0)) return new SheetError("#NUM!", "IRR needs at least one payment out (a negative number) and one in (a positive one).");
  if (guess <= -1) return new SheetError("#NUM!", "IRR's guess is a rate above -100%.");
  // The rate is the same for payments of any size, and without the empty periods before the first and after the last.
  const most = payments.reduce((n, payment) => Math.max(n, Math.abs(payment)), 0);
  const all = payments.map((payment) => payment / most);
  const sized = all.slice(
    all.findIndex((n) => n !== 0),
    all.findLastIndex((n) => n !== 0) + 1,
  );
  const cost = Math.ceil(sized.length / 16);
  const at = (rate: number) => {
    spend(run, cost);
    return worth(sized, rate);
  };
  const fits = (rate: number, left?: number) => {
    spend(run, cost);
    return worthless(sized, rate, left);
  };
  /**
   * `rate` as exact as it gets. Where the worth only touches zero, its sum is lost in rounding for a good way around the
   * rate, but the slope is not: there the rate is where the slope turns.
   */
  const settled = (rate: number) => {
    let [lo, hi] = [rate - 1e-4 * (1 + rate), rate + 1e-4 * (1 + rate)];
    const [[low, down], [high, up]] = [at(lo), at(hi)];
    if (low > 0 !== high > 0 || down > 0 === up > 0) return rate;
    for (let i = 0; i < 45; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid)[1] > 0 === down > 0) lo = mid;
      else hi = mid;
    }
    const turn = Number(((lo + hi) / 2).toFixed(12)) + 0;
    return fits(turn, 1e-15) ? turn : rate;
  };
  let rate = guess;
  /** The rate Newton's steps came closest to standing still at, and how far the step there was. */
  let [still, shortest] = [guess, Infinity];
  for (let i = 0; i < 60; i++) {
    const [sum, slope] = at(rate);
    if (sum === 0) return settled(rate);
    const step = rate - sum / slope;
    if (!Number.isFinite(step)) break;
    // A step past -100% goes half the way there.
    const next = step > -1 ? step : (rate - 1) / 2;
    if (Math.abs(next - rate) <= 1e-12 * Math.max(1, Math.abs(next))) {
      if (fits(next)) return settled(next);
      break;
    }
    if (Math.abs(next - rate) < shortest) [still, shortest] = [next, Math.abs(next - rate)];
    rate = next;
  }
  // Steps of an eighth of 1 + rate's size each way: from -99.99% to about a million times the money a period.
  const side = (up: boolean): [number, number] | undefined => {
    let [was, sum] = [guess, at(guess)[0]];
    for (let i = 0; i < 120; i++) {
      const next = up ? (1 + was) * 1.125 - 1 : (1 + was) / 1.125 - 1;
      const there = at(next)[0];
      if (there === 0) return [next, next];
      if (sum > 0 !== there > 0) return [was, next];
      [was, sum] = [next, there];
    }
    return undefined;
  };
  const [below, above] = [side(false), side(true)];
  const found = below && above ? (guess - below[0] <= above[0] - guess ? below : above) : (below ?? above);
  if (found) {
    let [lo, hi] = found;
    const positive = at(lo)[0] > 0;
    for (let i = 0; i < 60 && lo !== hi; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid)[0] > 0 === positive) lo = mid;
      else hi = mid;
    }
    if (fits((lo + hi) / 2)) return (lo + hi) / 2;
  } else if (fits(still)) return settled(still);
  return new SheetError("#NUM!", "IRR found no rate for these payments. If there is one, a guess near it helps, such as IRR(B2:B9, 50%).");
}

/** The payment each period that pays `pv` off to `fv` in `periods`, at the period's end, or with `early` its start: money out is negative. */
function pmt(rate: number, periods: number, pv: number, fv: number, early: boolean): number | SheetError {
  if (periods === 0) return new SheetError("#NUM!", "PMT's second argument, the number of payments, can't be 0.");
  if (rate <= -1) return new SheetError("#NUM!", "PMT's rate is above -100% a period.");
  if (fv === 0 && periods === (early ? 1 : -1)) return -pv * periods;
  // Reversing the periods exchanges the starting and ending balances.
  if (periods < 0) [pv, fv] = [-fv, -pv];
  const adjusted = rate / (early ? 1 + rate : 1);
  if (pv === -fv) return -pv * adjusted;
  const n = Math.abs(periods);
  const log = Math.log1p(rate);
  const power = n * log;
  if (power === 0) return -(pv + fv) / n;
  const growth = -Math.expm1(-Math.abs(power));
  // Combine the amounts before dividing, at whichever end keeps the balances from growing.
  const near = rate > 0 ? pv : fv;
  const far = rate > 0 ? fv : pv;
  const multiplier = Math.abs(adjusted);
  // Subtract in whole decimal units when the balances can cancel. Otherwise 1 - 92% falls short of 0.08.
  const units = rate * 1e15;
  const canCancel = Math.sign(near) === -Math.sign(far);
  const base = rate < 0 && canCancel && Number.isInteger(units) ? (1e15 + units) / 1e15 : 1 + rate;
  // The discount and not the growth, which can be too large for a number.
  const discount = 1 + rate - 1 === rate ? base ** (rate > 0 ? -n : n) : Math.exp(-Math.abs(power));
  const balance = difference(-far * discount, near);
  // Divide the smaller factor first, so the quotient fits even at a tiny rate or payment count.
  return Math.abs(balance) < multiplier ? (balance / growth) * multiplier : balance * (multiplier / growth);
}

/** The branch an IF takes, worked out once a run: walk() asks for it, and so does each IF whose condition this one is in. */
function ifBranch(args: Node[], run: Run): Node {
  const had = run.branches.get(args);
  if (had) return had;
  const test = toBool(scalar(args[0]!, run));
  const branch: Node = test instanceof SheetError ? { k: "err", v: test } : test ? args[1]! : (args[2] ?? { k: "bool", v: false });
  run.branches.set(args, branch);
  return branch;
}

/** The longest criterion SUMIF and COUNTIF take, in characters, as in other spreadsheets. */
const MAX_CRITERION = 255;

/**
 * The cells a criterion picks, as SUMIF and COUNTIF read it: a value (5, "done", TRUE) picks the cells equal to it, and
 * one in text may start with = <> < > <= or >= (">10", "<>done"). A number picks numbers; text picks text, case aside,
 * with * for any characters and ? for one (~* and ~? for themselves); "" picks empty cells, and "<>" the others. Text
 * that reads as a number, as "00712", picks that number and the cells with the same text.
 */
function criterion(want: Exclude<Value, SheetError>, run: Run): ((v: Value) => boolean) | SheetError {
  let op = "=";
  let operand: Exclude<Value, SheetError> = want ?? 0;
  let written: string | undefined;
  if (typeof want === "string") {
    const length = characters(want);
    if (length > MAX_CRITERION) return new SheetError("#VALUE!", `A criterion has at most ${MAX_CRITERION} characters; this one has ${length}.`);
    const m = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(want)!;
    op = m[1] ?? "=";
    if (op === "=" || op === "<>") written = caseKey(m[2]!);
    const word = m[2]!.trim().toUpperCase();
    operand = m[2] === "" ? "" : (parseNumber(m[2]!) ?? (word === "TRUE" ? true : word === "FALSE" ? false : m[2]!));
  }
  const holds = (d: number) => (op === "=" ? d === 0 : op === "<>" ? d !== 0 : op === "<" ? d < 0 : op === ">" ? d > 0 : op === "<=" ? d <= 0 : d >= 0);
  if (typeof operand === "number" || typeof operand === "boolean") {
    const kind = typeof operand;
    const n = Number(operand);
    return (v) => (typeof v === kind ? holds(difference(Number(v), n)) : typeof v === "string" && folded(v, run).key === written ? op === "=" : op === "<>");
  }
  if (op === "=" || op === "<>") {
    const text = caseKey(operand);
    if (text === "") return (v) => (v === null || v === "") === (op === "=");
    const pattern = /[*?~]/.test(text) ? wildcards(text) : undefined;
    const equal = (v: Value) => {
      if (typeof v !== "string") return false;
      const cell = folded(v, run);
      if (!pattern) return cell.key === text;
      const [matched, steps] = matches(pattern, cell);
      spend(run, Math.ceil(steps / 32));
      return matched;
    };
    return op === "=" ? equal : (v) => !equal(v);
  }
  const text = caseKey(operand);
  return (v) => {
    if (typeof v !== "string" || v === "") return false;
    const { key } = folded(v, run);
    return holds(key < text ? -1 : key > text ? 1 : 0);
  };
}

/** Negative numbers distinguish the two wildcards from literal code points, even for ~* and ~?. */
const STAR = -1;
const ANY_CHAR = -2;

function wildcards(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length;) {
    const ch = text[i]!;
    const code = text.codePointAt(i)!;
    i += codePointWidth(code);
    if (ch === "~" && /[*?~]/.test(text[i] ?? "")) out.push(text.codePointAt(i++)!);
    else out.push(ch === "*" ? STAR : ch === "?" ? ANY_CHAR : code);
  }
  return out;
}

/** A text as criteria compare it (caseKey), and where lowercasing changed its length, the width of each source character in `key`. */
type Folded = { key: string; widths?: Uint8Array };

/** `text` folded, once a run however many criteria read it. */
function folded(text: string, run: Run): Folded {
  let out = run.folded.get(text);
  if (out) return out;
  const key = caseKey(counted(text, run));
  // Lowercasing can expand one character (İ becomes i plus a dot). A wildcard can start only at a source character boundary.
  let widths: Uint8Array | undefined;
  if (key.length !== text.length) {
    // Character by character is slower than the pass counted above, and the widths are kept.
    spend(run, Math.ceil(text.length / 2));
    widths = new Uint8Array(key.length);
    let i = 0;
    for (const ch of text) {
      const width = caseKey(ch).length;
      widths[i] = width;
      i += width;
    }
  }
  out = { key, widths };
  run.folded.set(text, out);
  return out;
}

/** Whether a text matches the characters `pattern` (wildcards()), and the steps it took: a scan that goes back only to the last *. */
function matches(pattern: number[], { key, widths }: Folded): [boolean, number] {
  const widthAt = (i: number) => widths?.[i] ?? codePointWidth(key.codePointAt(i)!);
  let [t, p, star, back, steps] = [0, 0, -1, 0, 0];
  while (t < key.length) {
    steps++;
    if (p < pattern.length) {
      const token = pattern[p]!;
      if (token === STAR && widthAt(t)) {
        [star, back, p] = [p, t, p + 1];
        continue;
      }
      const code = key.codePointAt(t)!;
      const width = token === ANY_CHAR ? widthAt(t) : token === code ? codePointWidth(code) : 0;
      if (width) {
        t += width;
        p++;
        continue;
      }
    }
    if (star < 0) return [false, steps];
    back += widthAt(back);
    [p, t] = [star + 1, back];
  }
  while (pattern[p] === STAR) p++;
  return [p === pattern.length, steps];
}

function call(name: string, args: Node[], run: Run): Value {
  const arity = ARITY[name];
  if (!arity)
    return new SheetError(
      "#NAME?",
      `There's no function ${name}. Sheets has ${Object.keys(ARITY)
        .filter((f) => f !== "CONCATENATE")
        .join(", ")}.`,
    );
  if (args.length < arity[0] || args.length > arity[1]) {
    const want = arity[0] === arity[1] ? `${arity[0]}` : arity[1] === 255 ? `at least ${arity[0]}` : `${arity[0]} ${arity[1] - arity[0] === 1 ? "or" : "to"} ${arity[1]}`;
    return new SheetError("#N/A", `${name} takes ${want} argument${want === "1" ? "" : "s"}, not ${args.length}.`);
  }
  switch (name) {
    case "SUM":
    case "AVERAGE":
    case "MIN":
    case "MAX": {
      const ns = numbers(args, run);
      if (ns instanceof SheetError) return ns;
      if (name === "SUM" || name === "AVERAGE") {
        const sum = new Sum();
        for (const n of ns) sum.add(n);
        if (name === "SUM") return sum.value();
        if (!ns.length) return new SheetError("#DIV/0!", "AVERAGE has no numbers to average.");
        return sum.value(ns.length);
      }
      if (!ns.length) return 0;
      return ns.reduce((best, n) => (name === "MIN" ? Math.min(best, n) : Math.max(best, n)));
    }
    case "COUNT": {
      let count = 0;
      const stopped = eachArg(args, run, (v, ref) => {
        if (!ref && v instanceof SheetError && v.code === "#REF!") return v;
        if (typeof v === "number" || (!ref && typeof v === "boolean") || (!ref && typeof v === "string" && parseNumber(v) !== undefined)) count++;
      }, { read: run.uncounted });
      return stopped ?? count;
    }
    case "SUMIF":
    case "COUNTIF": {
      if (args[0]?.k === "err") return args[0].v;
      const looked = areaOf(args[0]!);
      if (!looked) return new SheetError("#VALUE!", `${name} looks in a range, such as A2:A20: its first argument is one.`);
      if (args[2]?.k === "err") return args[2].v;
      const given = args[2] && areaOf(args[2]);
      if (args[2] && !given) return new SheetError("#VALUE!", "SUMIF adds up a range, such as B2:B20: its third argument is one.");
      const added = given ? sumArea(looked, given) : looked;
      for (const g of [looked, added]) if (g.r1 < 0 || g.r2 >= MAX_ROWS || g.c2 >= MAX_COLS) return offSheet(g.r1 < 0 ? g.r1 : g.r2, g.c2);
      const want = scalar(args[1]!, run);
      if (want instanceof SheetError) return want;
      const picks = criterion(want, run);
      if (picks instanceof SheetError) return picks;
      if (name === "COUNTIF") {
        let count = 0;
        let filled = 0;
        run.rows.each(looked, (r, c) => {
          spend(run);
          filled++;
          if (picks(run.uncounted(r, c))) count++;
        });
        const empty = (looked.r2 - looked.r1 + 1) * (looked.c2 - looked.c1 + 1) - filled;
        return empty && picks(null) ? count + empty : count;
      }
      const sum = new Sum();
      const stopped = run.rows.each(added, (r, c) => {
        spend(run);
        const v = run.uncounted(r, c);
        if ((typeof v !== "number" && !(v instanceof SheetError)) || !picks(given ? run.uncounted(r - added.r1 + looked.r1, c - added.c1 + looked.c1) : v)) return;
        if (v instanceof SheetError) return v;
        sum.add(v);
      });
      return stopped ?? sum.value();
    }
    case "IF":
      return scalar(ifBranch(args, run), run);
    case "AND":
    case "OR": {
      let [all, any, seen] = [true, false, false];
      const stopped = eachArg(args, run, (v, ref) => {
        if (v instanceof SheetError) return v;
        // From a reference, as other spreadsheets do: its text and empty cells are left out.
        if (ref && (v === null || typeof v === "string")) return;
        const b = toBool(v);
        if (b instanceof SheetError) return b;
        [all, any, seen] = [all && b, any || b, true];
      }, { read: run.uncounted });
      if (stopped) return stopped;
      if (!seen) return new SheetError("#VALUE!", `${name} has no TRUE or FALSE to go by: its cells are empty, or text.`);
      return name === "AND" ? all : any;
    }
    case "NOT": {
      const b = toBool(scalar(args[0]!, run));
      return b instanceof SheetError ? b : !b;
    }
    case "ABS": {
      const n = numberIn(args[0]!, run);
      return n instanceof SheetError ? n : Math.abs(n);
    }
    case "ROUND":
    case "ROUNDUP":
    case "ROUNDDOWN": {
      const n = numberIn(args[0]!, run);
      if (n instanceof SheetError) return n;
      const d = args[1] ? numberIn(args[1], run) : 0;
      if (d instanceof SheetError) return d;
      return round(n, d, name);
    }
    case "NPV": {
      const rate = numberIn(args[0]!, run);
      if (rate instanceof SheetError) return rate;
      const payments = numbers(args.slice(1), run, true);
      if (payments instanceof SheetError) return payments;
      if (!payments.length) return new SheetError("#VALUE!", "NPV has no payments to add up: its cells are empty, or text.");
      if (rate === -1) return new SheetError("#DIV/0!", "NPV at a rate of -100% divides by zero.");
      const sum = new Sum();
      const by = 1 / (1 + rate);
      for (let i = payments.length - 1; i >= 0; i--) {
        sum.discount(by);
        sum.add(payments[i]!);
      }
      // The first payment is one period from now.
      return sum.value(1 + rate);
    }
    case "IRR": {
      const payments = numbers(args.slice(0, 1), run, true);
      if (payments instanceof SheetError) return payments;
      const guess = args[1] ? numberIn(args[1], run) : 0.1;
      return guess instanceof SheetError ? guess : irr(payments, guess, run);
    }
    case "PMT": {
      const given: number[] = [];
      for (const arg of args) {
        const n = numberIn(arg, run);
        if (n instanceof SheetError) return n;
        given.push(n);
      }
      const [rate, periods, pv, fv = 0, early = 0] = given;
      return pmt(rate!, periods!, pv!, fv, early !== 0);
    }
    default: {
      let text = "";
      let length = 0;
      const stopped = eachArg(
        args,
        run,
        (v) => {
          if (v instanceof SheetError) return v;
          const part = textOf(v);
          length += characters(part);
          // A surrogate pair split across arguments becomes one character in the result.
          if (/^[\uDC00-\uDFFF]/.test(part) && /[\uD800-\uDBFF]$/.test(text)) length--;
          if (length > MAX_INPUT) return textTooLong();
          text += part;
        },
        { byRow: true },
      );
      return stopped ?? text;
    }
  }
}

// --- Sorting -----------------------------------------------------------------------------------------------------

/**
 * The changes that sort the rows of `g` by column `col` (its computed values): numbers, then text (case aside), then
 * TRUE and FALSE, then errors, smallest first or, `descending`, largest first; empty cells last either way. Rows that
 * tie keep their order. A formula moves with its row, its references moved as a paste moves them.
 */
export function sorting(cells: Cells, g: Range, col: number, descending = false): Changes {
  const values = evaluate(cells);
  const rank = (v: Value) => (v === null || v === "" ? 4 : v instanceof SheetError ? 3 : typeof v === "boolean" ? 2 : typeof v === "string" ? 1 : 0);
  const rows = Array.from({ length: g.r2 - g.r1 + 1 }, (_, i) => g.r1 + i);
  const key = new Map(rows.map((r) => [r, values(addr(r, col))]));
  const order = [...rows].sort((a, b) => {
    const [x, y] = [key.get(a)!, key.get(b)!];
    const [rx, ry] = [rank(x), rank(y)];
    if (rx === 4 || ry === 4) return rx - ry;
    const d = rx !== ry ? rx - ry : rx === 3 ? 0 : compare(x as Exclude<Value, SheetError>, y as Exclude<Value, SheetError>);
    return descending ? -d : d;
  });
  const changes: Changes = {};
  order.forEach((from, i) => {
    const to = g.r1 + i;
    if (from === to) return;
    for (let c = g.c1; c <= g.c2; c++) {
      const cell = cells[addr(from, c)];
      const moved = cell && { ...cell, input: shift(cell.input, to - from, 0) };
      if (!sameCell(cells[addr(to, c)], moved)) changes[addr(to, c)] = asChange(moved);
    }
  });
  return changes;
}

/** Whether `sel` says by itself which rows a sort moves: more than one row, and not whole columns. */
export const picksRows = (sel: Range) => sel.r2 > sel.r1 && !(sel.r1 === 0 && sel.r2 === MAX_ROWS - 1);

/**
 * What a sort by column `col` moves for the selection `sel`: whole rows of its table, so each row's cells stay
 * together. The table is the columns beside the selection that have something in the rows sorted, out to an empty
 * column on each side; whole rows selected are the whole width. A selection of more than one row sorts those rows.
 * One cell, or whole columns, sorts the table's rows, but not row 1 when that is its `header`, nor, with `leave`, its
 * totals: the first row with a formula that adds up rows above it from the first one on, such as =SUM(B2:B9), and every
 * row under it (a tax, a grand total, a note). That is a guess, so it is a narrow one, a formula filled down a column is
 * data, and the menu says which rows stay and takes them in too. `totals`: how many they are. Undefined for fewer than two rows.
 */
export function sortArea(cells: Cells, sel: Range, col: number, header = true, leave = true): { g: Range; totals: number } | undefined {
  const picked = picksRows(sel);
  // Where there is something to read: a cell with only bold or a format joins no table, beside it or under it.
  const where = new Columns(Object.keys(cells).filter((key) => cells[key]!.input));
  const filled = (g: Range) => g.r2 >= g.r1 && where.each(g, () => true) === true;
  const lastRow = (c1: number, c2: number) => {
    let last = -1;
    where.each({ r1: 0, c1, r2: MAX_ROWS - 1, c2 }, (r) => void (last = Math.max(last, r)));
    return last;
  };
  let [c1, c2] = sel.c1 === 0 && sel.c2 === MAX_COLS - 1 ? [0, MAX_COLS - 1] : [Math.min(sel.c1, col), Math.max(sel.c2, col)];
  const r1 = picked ? sel.r1 : header ? 1 : 0;
  let r2 = picked ? Math.min(sel.r2, lastRow(0, MAX_COLS - 1)) : lastRow(c1, c2);
  for (let grew = true; grew;) {
    const was = [c1, c2, r2];
    while (c1 > 0 && filled({ r1, c1: c1 - 1, r2, c2: c1 - 1 })) c1--;
    while (c2 < MAX_COLS - 1 && filled({ r1, c1: c2 + 1, r2, c2: c2 + 1 })) c2++;
    if (!picked) r2 = lastRow(c1, c2);
    grew = was[0] !== c1 || was[1] !== c2 || was[2] !== r2;
  }
  let totals = 0;
  if (!picked && leave) {
    const inTable = (g: Range) => g.c1 <= c2 && g.c2 >= c1;
    const first = (g: Range) => inTable(g) && g.r1 <= r1 && g.r2 >= r1;
    // In a range (addedUp), or cell by cell (=B2+B3+B4). What it reads beside the table, such as prices, is none of its rows.
    const addsUp = (input: string, r: number) => {
      if (addedUp(input, r).some(first)) return true;
      const read = reads(input).map(({ g }) => g);
      return read.some(first) && read.every((g) => g.r2 < r) && read.some((g) => inTable(g) && g.r2 > r1);
    };
    // Each formula once for its column, written as it would be in the last row, with the rows it is in. Two that follow each
    // other are filled down, and data; a subtotal and, further down, the total may be alike too.
    const formulas = new Map<string, { input: string; rows: Set<number> }>();
    for (const [key, { input }] of Object.entries(cells)) {
      const p = isFormula(input) ? parseAddr(key) : undefined;
      if (!p || p.c < c1 || p.c > c2 || p.r < r1) continue;
      const as = `${p.c} ${shift(input, r2 - p.r, 0)}`;
      const same = formulas.get(as);
      if (same) same.rows.add(p.r);
      else formulas.set(as, { input, rows: new Set([p.r]) });
    }
    let end = r2 + 1;
    for (const { input, rows } of formulas.values()) {
      const r = Math.min(...rows);
      const at = [...rows][0]!;
      if (r < end && ![...rows].some((row) => rows.has(row + 1)) && addsUp(shift(input, r - at, 0), r)) end = r;
    }
    totals = r2 + 1 - end;
    r2 = end - 1;
  }
  return r2 > r1 ? { g: { r1, c1, r2, c2 }, totals } : undefined;
}

/** The rows and columns that hold something: from A1 to the last of each. Undefined for an empty sheet. */
export function used(cells: Cells): Range | undefined {
  const g = bounds(Object.keys(cells));
  return g && { r1: 0, c1: 0, r2: g.r2, c2: g.c2 };
}

// --- Commands ----------------------------------------------------------------------------------------------------
//
// What each of the sheet's commands does, worked out here once: for the LiveWorker (host.ts), which keeps it, and for
// a page's copy while its command is on the way (main.tsx). Each answers a Plan, the cells to change and, when rows
// move, the move, or throws Refused with a sentence. Whoever makes a plan makes all of it in one step, so rows never
// move without being counted, also when no cell changes: rows inserted under the last cell still move the address of
// whoever is about to write there. `seen`, in every one, is the sheet's count of moves (moves.n) as the sender saw
// it; the plan is made where those cells are now.

export type Sheet = { cells: Cells; moves: Moves };
export type Plan = { changes: Changes; move?: RowMove };
export type RefusedCode = "invalid" | "moved" | "changed";

export class Refused extends Error {
  readonly code: RefusedCode;

  constructor(message: string, code: RefusedCode) {
    super(message);
    this.code = code;
  }
}

const refuse = (message: string, code: RefusedCode = "invalid"): never => {
  throw new Refused(message, code);
};

const sinceSeen = (sheet: Sheet, seen: unknown): RowMove[] => movesSince(sheet.moves, seen) ?? refuse(MOVED, "moved");

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const RANGE_HELP = `a cell (B3), a range (A1:C9), columns (A:C) or rows (2:5), within A1:${addr(MAX_ROWS - 1, MAX_COLS - 1)}`;

export function rangeOf(text: unknown, name = "range"): Range {
  const g = typeof text === "string" ? parseRange(text) : undefined;
  return g ?? refuse(`\`${name}\` is ${RANGE_HELP}, not ${JSON.stringify(text)}.`);
}

/** Row `row` (from 1) and `count` rows from it (1 when left out), from 0. Refused off the sheet. */
function rowsOf(row: unknown, count: unknown, del: boolean): [number, number] {
  const n = count ?? 1;
  if (typeof row !== "number" || !Number.isInteger(row) || row < 1 || row > MAX_ROWS) return refuse(`\`row\` is a row number from 1 to ${MAX_ROWS}, not ${JSON.stringify(row)}.`);
  const most = del ? MAX_ROWS + 1 - row : MAX_ROWS - 1;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > most) return refuse(`\`count\` is a number of rows from 1 to ${most}, not ${JSON.stringify(count)}.`);
  return [row - 1, n];
}

/** The plan's changes, checked as any write's (each cell, and the sheet's size with them). */
function checked(sheet: Sheet, raw: unknown, expected?: Snapshot, counted?: boolean): Changes {
  const { changes, problems } = checkChanges(sheet.cells, raw, expected, counted);
  if (problems.length) refuse(problems.length === 1 ? problems[0]! : `${problems.length} problems: ${problems.slice(0, 5).join(" ")}${problems.length > 5 ? " …" : ""}`);
  return changes;
}

/** The cells in rows `r1` to `r2`, whatever the column. */
export function inRows(cells: Cells, r1: number, r2: number): Cells {
  const out: Cells = {};
  for (const [key, cell] of Object.entries(cells)) {
    const p = parseAddr(key);
    if (p && p.r >= r1 && p.r <= r2) out[key] = cell;
  }
  return out;
}

function sameRows(cells: Cells, g: Range, expected: Record<string, unknown>): boolean {
  const now = inRows(cells, g.r1, g.r2);
  const keys = Object.keys(now);
  return keys.length === Object.keys(expected).length && keys.every((key) => isRecord(expected[key]) && sameCell(now[key], expected[key] as Cell));
}

/** A cell as a write takes it whole, from one a page sent back (a deleted row's, a sort's): checkChanges says what's wrong with it. */
const whole = (cell: unknown): unknown => (isRecord(cell) ? { input: cell.input ?? "", bold: cell.bold ?? false, format: cell.format ?? null } : cell === null ? asChange(null) : cell);

/** Changes cells by address; with `expected`, only while each is still as it says. `counted` as in checkChanges. */
export function writing(sheet: Sheet, raw: unknown, expected: Snapshot | null | undefined, seen: unknown, counted?: boolean): Plan {
  const since = sinceSeen(sheet, seen);
  const now = isRecord(raw) ? cellsAfter(raw, since) : raw;
  // A page that checks nothing leaves `expected` out, and the wire carries that as null between two arguments.
  const expectedNow = expected ? cellsAfter(expected, since) : undefined;
  if (now === undefined || (expected && !expectedNow)) return refuse(MOVED, "moved");
  return { changes: checked(sheet, now, expectedNow, counted) };
}

/** Empties the cells in `range`. */
export function clearingRange(sheet: Sheet, range: unknown, seen: unknown): Plan {
  const g = rangeAfter(rangeOf(range), sinceSeen(sheet, seen)) ?? refuse(MOVED, "moved");
  return { changes: clearing(sheet.cells, g) };
}

export const UNSORTABLE = "Those rows were changed since they were sorted, so the sort can't be undone as a whole. Sort them again the way you want them.";

/** Sorts the rows of `range` by `column` (its letter). `g` is where they are. */
export function sortingRows(sheet: Sheet, range: unknown, column: unknown, descending: unknown, seen: unknown): Plan & { move: RowMove; g: Range } {
  const g = rangeAfter(rangeOf(range), sinceSeen(sheet, seen)) ?? refuse(MOVED, "moved");
  const col = typeof column === "string" && /^[A-Za-z]{1,3}$/.test(column) ? colIndex(column) : -1;
  if (col < g.c1 || col > g.c2) refuse(`\`column\` is a column of the range, ${colName(g.c1)} to ${colName(g.c2)}, not ${JSON.stringify(column)}.`);
  return { changes: sorting(sheet.cells, g, col, descending === true), move: { at: g.r1, to: g.r2 }, g };
}

/**
 * Takes a sort back: the cells it changed (`before`, as they were) go back, while every cell in its rows is still
 * as the sort left it (`rows`) or has only moved with rows inserted or deleted above. It moves rows as a sort does,
 * and is counted as one.
 */
export function unsortingRows(sheet: Sheet, range: unknown, before: unknown, rows: unknown, seen: unknown): Plan & { move: RowMove; g: Range } {
  const since = sinceSeen(sheet, seen);
  if (!isRecord(before) || !isRecord(rows)) return refuse("`before` and `rows` are cells by address, as the sort answered them.");
  const g = rangeAfter(rangeOf(range), since);
  const was = cellsAfter(before, since);
  const left = cellsAfter(rows, since);
  if (!g || !was || !left || !sameRows(sheet.cells, g, left)) return refuse(UNSORTABLE, "changed");
  const raw: Record<string, unknown> = {};
  for (const [key, cell] of Object.entries(was)) {
    const p = parseAddr(key);
    if (!p || !inRange(g, p.r, p.c)) return refuse(`${JSON.stringify(key)} isn't a cell of the rows sorted, ${rangeText(g)}.`);
    raw[key] = whole(cell);
  }
  // The sort this takes back, when `seen` is the count that sort made: together they leave no trace (movesSince).
  const sort = moveNumbered(sheet.moves, seen);
  const g0 = rangeOf(range);
  const back = sort && "to" in sort && sort.at === g0.r1 && sort.to === g0.r2 ? { back: seen as number } : {};
  return { changes: checked(sheet, raw), move: { at: g.r1, to: g.r2, ...back }, g };
}

/** Inserts `count` empty rows before row `row` (from 1). Totals right under them take them in. `at` is where they went (from 0). */
export function insertingRows(sheet: Sheet, row: unknown, count: unknown, seen: unknown): Plan & { move: RowMove; at: number } {
  const [from, n] = rowsOf(row, count, false);
  const at = pointAfter(from, sinceSeen(sheet, seen));
  const moved = movingRows(sheet.cells, at, n, true);
  if ("problem" in moved) return refuse(moved.problem);
  return { changes: moved.changes, move: { at, count: n, grow: moved.totals }, at };
}

export const WRITTEN_IN = "Someone has written in the inserted rows since, so undo would delete that. Delete the rows yourself if they should go.";
export const READ_SINCE = "A formula reads the inserted rows now, so undo would break it. Delete the rows yourself if they should go.";
export const READ_AGAIN = "A formula written since reads those rows, so redo would break it. Delete the rows yourself if they should go.";

/**
 * Undo removes inserted rows only while they are empty and no formula breaks without them. Redo removes only rows that
 * are still as the undo restored them, and breaks only the formulas the delete broke before (`mend`), as they were.
 */
export function deletingRows(sheet: Sheet, row: unknown, count: unknown, seen: unknown, ifEmpty?: unknown, expected?: unknown, mend?: unknown): Plan & { move: RowMove; at: number; count: number } {
  const [from, n] = rowsOf(row, count, true);
  const since = sinceSeen(sheet, seen);
  const g = rangeAfter({ r1: from, c1: 0, r2: from + n - 1, c2: 0 }, since) ?? refuse(MOVED, "moved");
  if (ifEmpty === true && Object.keys(inRows(sheet.cells, g.r1, g.r2)).length) return refuse(WRITTEN_IN, "changed");
  const broken = (input: string) => input.split("#REF!").length;
  const unnamed = (known: Record<string, unknown>) => {
    const was = new Map(Object.entries(known).map(([key, m]) => [addrAfter(key, since), isRecord(m) && typeof m.was === "string" && inputAfter(m.was, since, key)]));
    return Object.entries(deletedRows(sheet.cells, g.r1, n).mend).some(([key, m]) => broken(m.now) > broken(m.was) && was.get(key) !== m.was);
  };
  if (ifEmpty === true && unnamed({})) return refuse(READ_SINCE, "changed");
  // Left out, also as the null the wire puts in the place of an argument left out before another.
  if (expected !== undefined && expected !== null) {
    const restored = isRecord(expected) && cellsAfter(expected, since);
    if (!restored || !sameRows(sheet.cells, g, restored)) return refuse("Those rows changed after they were restored. Check them before deleting them again.", "changed");
  }
  if (isRecord(mend) && unnamed(mend)) return refuse(READ_AGAIN, "changed");
  const moved = movingRows(sheet.cells, g.r1, -n);
  if ("problem" in moved) return refuse(moved.problem);
  return { changes: moved.changes, move: { at: g.r1, count: -n }, at: g.r1, count: n };
}

/** A formula a delete changed for good, by its address before the delete: as putting the rows back alone leaves it (`now`), and as it was. */
export type Mend = Record<string, { now: string; was: string }>;

/** What deleting the `count` rows from `at` (from 0) takes away, for restoringRows to put back: their cells, and the formulas that read them. */
export function deletedRows(cells: Cells, at: number, count: number): { gone: Cells; mend: Mend } {
  const gone: Cells = {};
  const mend: Mend = {};
  for (const [key, cell] of Object.entries(cells)) {
    const p = parseAddr(key);
    if (!p) continue;
    if (p.r >= at && p.r < at + count) gone[key] = cell;
    else {
      const now = rowsMoved(rowsMoved(cell.input, at, -count), at, count);
      if (now !== cell.input) mend[key] = { now, was: cell.input };
    }
  }
  return { gone, mend };
}

/** `was`, a formula from before rows were deleted, with each range as far down as in `now`, the same formula since: it may have taken in rows put in above it. A range with no last row (A2:A) has the sheet's. One that can't be read stays as it was. */
function reaching(was: string, now: string): string {
  let old: Token[];
  let since: Token[];
  try {
    [old, since] = [tokenize(was.slice(1), "saved"), tokenize(now.slice(1), "saved")];
  } catch {
    return was;
  }
  const bottom = (t?: Token) => (t?.t === "ref" && t.b ? Math.max(t.a.r ?? MAX_ROWS, t.b.r ?? MAX_ROWS) : 0);
  // From the last one, so the places of those before it stay.
  return old.reduceRight((out, t, i) => (bottom(since[i]) > bottom(t) ? out.slice(0, t.s + 1) + now.slice(since[i]!.s + 1, since[i]!.e + 1) + out.slice(t.e + 1) : out), was);
}

/**
 * Takes a delete back: the `count` rows deleted at row `row` (from 1) go back in with their cells (`gone`), and each
 * formula the delete changed (`mend`) reads them again, if it is still as the delete left it. Rows moved since the
 * delete (`seen`: the count it answered) are followed: the rows go back between the rows they were between, and
 * `gone` and `mend`, written before those moves, are read as if the rows had been there through them (withRows).
 * Answers `mend` as it is now: the formulas that read the rows again.
 */
export function restoringRows(sheet: Sheet, row: unknown, count: unknown, gone: unknown, mend: unknown, seen: unknown): Plan & { move: RowMove; at: number; count: number; mend: Mend } {
  // As many rows as a delete takes: all of them, from row 1.
  const [from, n] = rowsOf(row, count, true);
  const since = sinceSeen(sheet, seen);
  if (!isRecord(gone) || !isRecord(mend)) return refuse("`gone` and `mend` are cells by address, as the delete answered them.");
  // The moves since, as they would have been with the rows still there, and where the rows go back.
  const { moves: through, at } = withRows(since, from, n);
  if (at + n > MAX_ROWS) return refuse(`The ${n === 1 ? "row" : `${n} rows`} would go back past row ${MAX_ROWS}, where the sheet ends. Delete rows above first.`);
  const moved = movingRows(sheet.cells, at, n);
  if ("problem" in moved) return refuse(moved.problem);
  const next = { ...sheet.cells };
  applyChanges(next, moved.changes);
  const raw: Record<string, unknown> = { ...moved.changes };
  for (const [key, cell] of Object.entries(gone)) {
    const p = parseAddr(key);
    if (!p || p.r < from || p.r >= from + n || !isRecord(cell) || typeof cell.input !== "string") return refuse(`${JSON.stringify(key)} isn't a cell of the rows deleted.`);
    raw[addr(at + p.r - from, p.c)] = whole({ ...cell, input: inputAfter(cell.input, through, key) });
  }
  const mended: Mend = {};
  for (const [key, m] of Object.entries(mend)) {
    const p = parseAddr(key);
    const to = p && (p.r < from || p.r >= from + n) ? rowAfter(p.r, through) : undefined;
    if (!p || to === undefined || !isRecord(m) || typeof m.now !== "string" || typeof m.was !== "string") continue;
    const there = addr(to, p.c);
    // `now` as the sheet has come to it: without the rows until they went back in, now.
    const now = rowsMoved(inputAfter(rowsMoved(m.now, from, -n), since, addr(p.r < from ? p.r : p.r - n, p.c)), at, n);
    if (next[there]?.input !== now) continue;
    const was = reaching(inputAfter(m.was, through, key), now);
    raw[there] = { ...(raw[there] as Change | undefined), input: was };
    mended[there] = { now, was };
  }
  // The delete this takes back, when `seen` is the count that delete made: together they leave no trace (movesSince).
  const del = moveNumbered(sheet.moves, seen);
  const back = del && !("to" in del) && del.at === from && del.count === -n ? { back: seen as number } : {};
  return { changes: checked(sheet, raw), move: { at, count: n, ...back }, at, count: n, mend: mended };
}
