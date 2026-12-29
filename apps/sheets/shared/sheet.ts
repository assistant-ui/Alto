// Sheets' one module for the page and the LiveWorker: a sheet's cells, the changes made to them, and what its formulas
// compute. The page draws what evaluate() gives and the LiveWorker answers agents with it, so both see the same values.
//
//   A cell     { input, bold?, format? }   input is what was typed: 12, hello, =SUM(A1:A3); a leading ' keeps it text
//   A sheet    { "B3": cell, … }           by address, only the cells with something in them
//   A change   { input?, bold?, format? }  what changes in one cell: the fields left out stay as they are
//
// Formulas: numbers, "text", TRUE and FALSE; references (B3, $B$3), ranges (A1:B9, A:A, A2:A, 2:5); + - * / ^ (power),
// & (joins text), = <> < > <= >=, a % after a number; and SUM, AVERAGE, MIN, MAX, COUNT, SUMIF, COUNTIF, IF, AND,
// OR, NOT, ABS, ROUND, CONCAT. Errors show in the cell: #REF! (a reference off the sheet, or a circular one), #DIV/0!,
// #NAME? (an unknown function or name), #VALUE! (text where a number goes), #NUM!, #N/A (the wrong number of
// arguments), #ERROR! (a formula that can't be read) and #CALC! (more calculation than one run does: MAX_WORK). Each
// comes with a sentence saying why.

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
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(text.trim());
  if (!m) return undefined;
  const r = Number(m[2]) - 1;
  const c = colIndex(m[1]!);
  return r >= 0 && r < MAX_ROWS && c < MAX_COLS ? { r, c } : undefined;
}

/** A rectangle of cells, its rows and columns from 0, first to last inclusive. */
export type Range = { r1: number; c1: number; r2: number; c2: number };

export const SHEET: Range = { r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 };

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
 * the limit on all the inputs together. Undo and redo also name the values they saw. A change in flight
 * must not replace somebody else's work that the page hasn't seen yet.
 */
export function checkChanges(cells: Cells, raw: unknown, expected?: Snapshot): { changes: Changes; problems: string[] } {
  const changes: Changes = {};
  const problems: string[] = [];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { changes, problems: ['Send the cells as an object by address: { "A1": "Name", "B2": "=SUM(B3:B9)" }.'] };
  }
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
    if (change.input !== undefined && change.input.length > MAX_INPUT) problems.push(`${at}: a cell holds at most ${MAX_INPUT} characters; this is ${change.input.length}.`);
    changes[at] = { ...changes[at], ...change };
  }
  let total = 0;
  for (const [key, cell] of Object.entries(cells)) total += (changes[key]?.input ?? cell.input).length;
  for (const [key, change] of Object.entries(changes)) if (!cells[key]) total += change.input?.length ?? 0;
  if (total > MAX_CHARS) problems.push(`A sheet holds at most ${MAX_CHARS} characters in all its cells; this would make it ${total}. Clear some cells first.`);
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

/** A number as people type it: 12, -1.5, 1,234.5, 1e3, 12%, $5. Undefined for text that isn't one. */
export function parseNumber(text: string): number | undefined {
  const m = /^([+-]?)(\$?)(\d{1,3}(?:,\d{3})+(?:\.\d*)?|\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?(%?)$/.exec(text.trim());
  if (!m) return undefined;
  let n = Number(m[3]!.replaceAll(",", "") + (m[4] ?? ""));
  if (m[5]) n /= 100;
  if (m[1] === "-") n = -n;
  return Number.isFinite(n) ? n : undefined;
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

/** A number as a formula's result shows with no format: at most 10 significant digits, no trailing zeros. */
export function general(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const text = n.toPrecision(10);
  const rounded = Number(text);
  return Number.isFinite(rounded) ? String(rounded) : text;
}

function grouped(n: number, digits: number): string {
  const [whole, part] = Math.abs(round(n, digits)).toFixed(digits).split(".");
  const text = `${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${part ? `.${part}` : ""}`;
  return n < 0 && /[1-9]/.test(text) ? `-${text}` : text;
}

/** A number in a format: 1,234.50 (number), 12.50% (percent), $1,234.50 (currency). */
export function formatNumber(n: number, format: Format): string {
  if (format === "percent") {
    if (!Number.isFinite(n)) return `${n}%`;
    // Multiplying by 100 can put a tie just below halfway (0.00035 becomes 0.034999999999999996).
    const overflow = Math.abs(n) > Number.MAX_VALUE / 100;
    const [mantissa, exponent] = (overflow ? general(n) : n.toExponential()).split("e");
    const power = Number(exponent) + 2;
    if (overflow) return `${mantissa}e+${power}%`;
    const percent = Number(`${mantissa}e${power}`);
    return `${grouped(percent, 2)}%`;
  }
  if (format === "currency") {
    const text = grouped(n, 2);
    return text.startsWith("-") ? `-$${text.slice(1)}` : `$${text}`;
  }
  return grouped(n, 2);
}

/** A value as text, as & and CONCAT join it. */
export function textOf(v: Exclude<Value, SheetError>): string {
  return v === null ? "" : typeof v === "number" ? general(v) : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v;
}

/** What a cell shows: its value in its format; a cell that isn't a formula shows its number as it was typed. */
export function display(cell: Cell | undefined, value: Value): string {
  if (value instanceof SheetError) return value.code;
  if (typeof value === "number") {
    if (cell?.format) return formatNumber(value, cell.format);
    return cell && !isFormula(cell.input) ? cell.input.trim() : general(value);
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

class ReadError extends Error {}

const CELL_REF = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/;
const COL_REF = /^(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.$])/;
const ROW_RANGE = /^(\$?)(\d{1,7})\s*:\s*(\$?)(\d{1,7})(?![A-Za-z0-9_(.$])/;
const OPS = ["<=", ">=", "<>", "+", "-", "*", "/", "^", "&", "=", "<", ">", "%", "(", ")", ","];

function end(m: RegExpExecArray, withRow: boolean): End {
  return { c: colIndex(m[2]!), ac: m[1] === "$", ...(withRow ? { r: Number(m[4]) - 1, ar: m[3] === "$" } : { ar: false }) };
}

/** A formula's tokens, from after its =. Each knows where it is in the text (s to e), for shift() to rewrite it. */
function tokenize(src: string): Token[] {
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
    const num = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(rest);
    if (num) {
      out.push({ t: "num", v: Number(num[0]), s: i, e: i + num[0].length });
      i += num[0].length;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let v = "";
      for (;;) {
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
    const op = OPS.find((o) => rest.startsWith(o));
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
      if (!(e instanceof ReadError)) throw e;
      node = e;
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

/**
 * The formula `input` after `count` rows are inserted before row `at` (from 0), or with a negative `count`, the
 * -count rows from `at` deleted: each reference follows the cells it names, $ or not, as in other spreadsheets. A
 * range takes in rows inserted inside it and loses the deleted ones; a reference to a cell deleted, or a range
 * deleted whole, becomes #REF!, and so does a cell pushed off the sheet (a range's end stops at its last row).
 */
export function rowsMoved(input: string, at: number, count: number): string {
  if (!isFormula(input) || !count) return input;
  let toks: Token[];
  try {
    toks = tokenize(input.slice(1));
  } catch {
    return input;
  }
  const src = input.slice(1);
  const last = at - count - 1;
  /** Where row `r` goes, or undefined for a deleted one; `edge` says which end of a range it is, which stays inside. */
  const row = (r: number, edge?: "lo" | "hi"): number | undefined => {
    if (r < at) return r;
    if (count > 0) return r + count < MAX_ROWS ? r + count : edge === "hi" ? MAX_ROWS - 1 : undefined;
    if (r > last) return r + count;
    return edge === "lo" ? at : edge === "hi" ? at - 1 : undefined;
  };
  const text = (e: End, r: number | undefined) => `${e.c === undefined ? "" : `${e.ac ? "$" : ""}${colName(e.c)}`}${r === undefined ? "" : `${e.ar ? "$" : ""}${r + 1}`}`;
  let out = "";
  let from = 0;
  for (const t of toks) {
    if (t.t !== "ref" || !onSheet(t)) continue;
    let moved: string;
    if (!t.b) {
      const r = row(t.a.r!);
      moved = r === undefined ? "#REF!" : text(t.a, r);
    } else if (t.a.r === undefined && t.b.r === undefined) {
      // Whole columns (A:C) stay whole columns.
      moved = src.slice(t.s, t.e);
    } else {
      // A range's ends as written may run either way (B5:B2); the top one is lo, an end with no row (A2:A) the sheet's.
      const [ra, rb] = [t.a.r ?? MAX_ROWS - 1, t.b.r ?? MAX_ROWS - 1];
      const [lo, hi] = [Math.min(ra, rb), Math.max(ra, rb)];
      const [nlo, nhi] = [row(lo, "lo"), row(hi, "hi")];
      const gone = nlo === undefined || (count < 0 && lo >= at && hi <= last);
      const top = (e: End, r: number) => (e.r === undefined ? undefined : r === lo ? nlo : nhi);
      moved = gone ? "#REF!" : `${text(t.a, top(t.a, ra))}:${text(t.b, top(t.b, rb))}`;
    }
    out += src.slice(from, t.s) + moved;
    from = t.e;
  }
  return `=${out}${src.slice(from)}`;
}

/**
 * The changes that insert `count` empty rows before row `at` (from 0), or with a negative `count`, delete the -count
 * rows from `at`: the cells under them move, and every formula's references follow (rowsMoved). Or why it can't: an
 * insert that would push cells off the sheet.
 */
export function movingRows(cells: Cells, at: number, count: number): { changes: Changes } | { problem: string } {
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
  const next: Cells = {};
  for (const [key, cell] of Object.entries(cells)) {
    const p = parseAddr(key);
    if (!p || (count < 0 && p.r >= at && p.r < at - count)) continue;
    next[addr(p.r >= at ? p.r + count : p.r, p.c)] = { ...cell, input: rowsMoved(cell.input, at, count) };
  }
  const changes: Changes = {};
  for (const key of new Set([...Object.keys(cells), ...Object.keys(next)])) if (!sameCell(cells[key], next[key])) changes[key] = asChange(next[key]);
  return { changes };
}

/** The cells a formula reads, as written: each reference a range (B3 is B3:B3). None for an input that isn't a formula, or can't be read. */
export function references(input: string): Range[] {
  if (!isFormula(input)) return [];
  let toks: Token[];
  try {
    toks = tokenize(input.slice(1));
  } catch {
    return [];
  }
  const out: Range[] = [];
  for (const t of toks) {
    if (t.t !== "ref") continue;
    const n = refNode(t);
    out.push(n.k === "ref" ? { r1: n.r, c1: n.c, r2: n.r, c2: n.c } : (n as Extract<Node, { k: "range" }>).g);
  }
  return out;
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

/** Text read as a number for arithmetic (Excel's rule: "3" is 3), or #VALUE!. */
function toNumber(v: Value): number | SheetError {
  if (v instanceof SheetError || typeof v === "number") return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v.trim() === "") return 0;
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

/** Comparison as spreadsheets do it: numbers before text before TRUE and FALSE; text case aside; nothing as 0 or "". */
function compare(a: Exclude<Value, SheetError>, b: Exclude<Value, SheetError>): number {
  const blank = (other: Exclude<Value, SheetError>) => (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0);
  const x = a === null ? blank(b) : a;
  const y = b === null ? blank(a) : b;
  const rank = (v: number | string | boolean) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "string") {
    const [p, q] = [x.toLowerCase(), (y as string).toLowerCase()];
    return p < q ? -1 : p > q ? 1 : 0;
  }
  return Number(x) - Number(y);
}

/** Rounds half away from zero, by decimal digits as written (1.005 to 2 places is 1.01). */
function round(n: number, digits: number): number {
  if (!Number.isFinite(n)) return n;
  const d = Math.trunc(digits);
  const [mantissa, exponent] = Math.abs(n).toExponential().split("e");
  const decimal = mantissa!.replace(".", "");
  const keep = Number(exponent) + 1 + d;
  if (keep < 0 || n === 0) return 0;
  if (keep >= decimal.length) return n;
  // Include the first discarded digit. The resulting integer can exceed Number.MAX_SAFE_INTEGER.
  const rounded = (BigInt(decimal.slice(0, keep + 1)) + 5n) / 10n;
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
  CONCAT: [1, 255],
  CONCATENATE: [1, 255],
};

/**
 * The work one evaluate() does at most: a step for each cell a function reads in a range, and for each formula a
 * range holds when it works out what reads what. Past it, the formulas still to compute show #CALC!, so a sheet of
 * many big ranges can't keep the page or the LiveWorker busy. The same function over the same range (=SUM(A:F) in
 * every row) counts once: its result is kept for the rest of the run.
 */
export const MAX_WORK = 2_000_000;

class Exhausted extends Error {}

/** One evaluate(): each cell's value so far, where the cells are, the results kept, and the work done. */
type Run = { at: (r: number, c: number) => Value; rows: Columns; kept: Map<string, Value>; work: number };

function spend(run: Run, steps = 1) {
  run.work += steps;
  if (run.work > MAX_WORK) throw new Exhausted();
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

/**
 * Computes each formula after the ones it reads, without recursing down long chains. Formulas that read each
 * other in a circle are #REF!, and so is whatever reads them. A range is a step of its own between a formula and
 * the formulas in it, so a range many formulas read is gone through once. At MAX_WORK it stops: what's left is #CALC!.
 */
export function evaluate(cells: Cells): Values {
  const values = new Map<string, Value>();
  /** Each cell's value by its place (row × MAX_COLS + column) once known, and the inputs that aren't formulas, read when first asked. */
  const known: Value[] = Array.from({ length: MAX_ROWS * MAX_COLS });
  const inputs: (string | undefined)[] = Array.from({ length: MAX_ROWS * MAX_COLS });
  const formulaAt: string[] = [];
  for (const [key, cell] of Object.entries(cells)) {
    const p = parseAddr(key);
    if (!p) continue;
    const i = p.r * MAX_COLS + p.c;
    if (isFormula(cell.input)) formulaAt[i] = key;
    else inputs[i] = cell.input;
  }
  // Start in row order so write order can't change which formulas get #CALC!.
  const formulas = formulaAt.filter(Boolean);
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

  const valueAt = (r: number, c: number): Value => {
    if (r < 0 || r >= MAX_ROWS || c < 0 || c >= MAX_COLS) return offSheet(r, c);
    const i = r * MAX_COLS + c;
    const v = known[i];
    if (v !== undefined) return v;
    const input = inputs[i];
    // A formula not computed yet reads as nothing; evaluate() computes the ones a formula reads before it.
    return input === undefined ? null : (known[i] = literal(input));
  };
  const run: Run = { at: valueAt, rows: new Columns(Object.keys(cells)), kept: new Map(), work: 0 };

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

  function* reads(key: string): Generator<string> {
    const g = ranges.get(key);
    if (!g) return yield* walk(read(cells[key]!.input));
    for (const [r, c] of withFormulas.in(g)) {
      spend(run);
      yield addr(r, c);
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
      const node = read(cells[key]!.input);
      const v = node instanceof ReadError ? new SheetError("#ERROR!", node.message) : scalar(node, run);
      settle(key, v === null ? 0 : v);
    }
  } catch (e) {
    if (!(e instanceof Exhausted)) throw e;
    const stopped = new SheetError(
      "#CALC!",
      `Sheets stopped calculating: this sheet's formulas read more than ${grouped(MAX_WORK, 0)} cells. Read smaller ranges (A2:A200, not A:A), or fewer.`,
    );
    for (const key of formulas) if (!values.has(key)) settle(key, stopped);
  }
  return (key: string) => {
    const p = parseAddr(key);
    return p ? valueAt(p.r, p.c) : null;
  };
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
      const v = toNumber(scalar(n.x, run));
      return v instanceof SheetError ? v : -v;
    }
    case "pct": {
      const v = toNumber(scalar(n.x, run));
      return v instanceof SheetError ? v : v / 100;
    }
    case "bin":
      return binary(n.op, scalar(n.a, run), scalar(n.b, run));
    case "call": {
      // Every cell it reads has its value by now (evaluate computes them first), so its result stands for the run.
      const key = keyOf(n);
      if (key !== null && run.kept.has(key)) return run.kept.get(key)!;
      const v = checkedResult(call(n.name, n.args, run));
      if (key !== null) run.kept.set(key, v);
      return v;
    }
  }
}

function joinText(a: string, b: string): string | SheetError {
  if (a.length + b.length > MAX_INPUT) return new SheetError("#VALUE!", `A text result can have at most ${MAX_INPUT} characters. Join fewer cells.`);
  return a + b;
}

function binary(op: string, a: Value, b: Value): Value {
  if (a instanceof SheetError) return a;
  if (b instanceof SheetError) return b;
  if (op === "&") return joinText(textOf(a), textOf(b));
  if (BINARY[op] === 1) {
    const d = compare(a, b);
    return op === "=" ? d === 0 : op === "<>" ? d !== 0 : op === "<" ? d < 0 : op === ">" ? d > 0 : op === "<=" ? d <= 0 : d >= 0;
  }
  const x = toNumber(a);
  if (x instanceof SheetError) return x;
  const y = toNumber(b);
  if (y instanceof SheetError) return y;
  if (op === "/" && y === 0) return new SheetError("#DIV/0!", "Division by zero.");
  const v = op === "+" ? x + y : op === "-" ? x - y : op === "*" ? x * y : op === "/" ? x / y : x ** y;
  if (op === "^" && x === 0 && y < 0) return new SheetError("#DIV/0!", "0 to a negative power divides by zero.");
  return checkedResult(v);
}

/**
 * Calls `see` with the values of an aggregate's arguments, until it answers an error: a valid reference's (a cell, a range)
 * as they are (`ref`), its empty cells left out, column by column or (`byRow`, as text joins them) row by row; any
 * other argument's, as computed. Answers the error that stopped it.
 */
function eachArg(args: Node[], run: Run, see: (v: Value, ref: boolean) => SheetError | void, byRow = false): SheetError | void {
  for (const n of args) {
    let out: SheetError | void = undefined;
    if (n.k === "range") {
      const g = n.g;
      if (g.r1 < 0 || g.r2 >= MAX_ROWS || g.c2 >= MAX_COLS) out = see(offSheet(g.r1 < 0 ? g.r1 : g.r2, g.c2), false);
      else if (!byRow)
        out = run.rows.each(g, (r, c) => {
          spend(run);
          return see(run.at(r, c), true);
        });
      else {
        // Putting the cells in rows is work on all of them, even when the text is full after a few.
        const cells = run.rows.inRows(g);
        spend(run, cells.length);
        for (const [r, c] of cells) if ((out = see(run.at(r, c), true))) break;
      }
    } else out = see(scalar(n, run), n.k === "ref" && inRange(SHEET, n.r, n.c));
    if (out) return out;
  }
}

/**
 * The numbers an aggregate (SUM, AVERAGE, MIN, MAX) takes: from a reference, only its numbers (its text and TRUE or
 * FALSE are left out); any other argument read as a number. The first error is the answer.
 */
function numbers(args: Node[], run: Run): number[] | SheetError {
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
  });
  return stopped ?? out;
}

function ifBranch(args: Node[], run: Run): Node {
  const test = toBool(scalar(args[0]!, run));
  if (test instanceof SheetError) return { k: "err", v: test };
  return test ? args[1]! : (args[2] ?? { k: "bool", v: false });
}

/** The longest criterion SUMIF and COUNTIF take, in characters, as in other spreadsheets. */
const MAX_CRITERION = 255;

/**
 * The cells a criterion picks, as SUMIF and COUNTIF read it: a value (5, "done", TRUE) picks the cells equal to it, and
 * one in text may start with = <> < > <= or >= (">10", "<>done"). A number picks numbers; text picks text, case aside,
 * with * for any characters and ? for one (~* and ~? for themselves); "" picks empty cells, and "<>" the others.
 */
function criterion(want: Exclude<Value, SheetError>, run: Run): ((v: Value) => boolean) | SheetError {
  let op = "=";
  let operand: Exclude<Value, SheetError> = want ?? 0;
  if (typeof want === "string") {
    if (want.length > MAX_CRITERION) return new SheetError("#VALUE!", `A criterion has at most ${MAX_CRITERION} characters; this one has ${want.length}.`);
    const m = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(want)!;
    op = m[1] ?? "=";
    const word = m[2]!.trim().toUpperCase();
    operand = m[2] === "" ? "" : (parseNumber(m[2]!) ?? (word === "TRUE" ? true : word === "FALSE" ? false : m[2]!));
  }
  const holds = (d: number) => (op === "=" ? d === 0 : op === "<>" ? d !== 0 : op === "<" ? d < 0 : op === ">" ? d > 0 : op === "<=" ? d <= 0 : d >= 0);
  if (typeof operand === "number" || typeof operand === "boolean") {
    const kind = typeof operand;
    const n = Number(operand);
    return (v) => (typeof v === kind ? holds(Number(v) - n) : op === "<>");
  }
  const text = operand.toLowerCase();
  if (op === "=" || op === "<>") {
    if (text === "") return (v) => (v === null || v === "") === (op === "=");
    const pattern = /[*?~]/.test(text) ? wildcards(text) : undefined;
    const equal = (v: Value) => {
      if (typeof v !== "string") return false;
      if (!pattern) return v.toLowerCase() === text;
      const [matched, steps] = matches(pattern, v.toLowerCase());
      spend(run, Math.ceil(steps / 32));
      return matched;
    };
    return op === "=" ? equal : (v) => !equal(v);
  }
  return (v) => typeof v === "string" && v !== "" && holds(compare(v, operand));
}

/** Negative numbers distinguish the two wildcards from literal code points, even for ~* and ~?. */
const STAR = -1;
const ANY_CHAR = -2;

const codePointWidth = (code: number) => (code > 0xffff ? 2 : 1);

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

/** Whether `text` matches the characters `pattern` (wildcards()), and the steps it took: a scan that goes back only to the last *. */
function matches(pattern: number[], text: string): [boolean, number] {
  let [t, p, star, back, steps] = [0, 0, -1, 0, 0];
  while (t < text.length) {
    steps++;
    if (p < pattern.length) {
      const token = pattern[p]!;
      if (token === STAR) {
        [star, back, p] = [p, t, p + 1];
        continue;
      }
      const code = text.codePointAt(t)!;
      if (token === code || token === ANY_CHAR) {
        t += codePointWidth(code);
        p++;
        continue;
      }
    }
    if (star < 0) return [false, steps];
    back += codePointWidth(text.codePointAt(back)!);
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
    const want = arity[0] === arity[1] ? `${arity[0]}` : arity[1] === 255 ? `at least ${arity[0]}` : `${arity[0]} or ${arity[1]}`;
    return new SheetError("#N/A", `${name} takes ${want} argument${want === "1" ? "" : "s"}, not ${args.length}.`);
  }
  switch (name) {
    case "SUM":
    case "AVERAGE":
    case "MIN":
    case "MAX": {
      const ns = numbers(args, run);
      if (ns instanceof SheetError) return ns;
      if (name === "SUM") return ns.reduce((s, n) => s + n, 0);
      if (name === "AVERAGE") return ns.length ? ns.reduce((s, n) => s + n, 0) / ns.length : new SheetError("#DIV/0!", "AVERAGE has no numbers to average.");
      if (!ns.length) return 0;
      return ns.reduce((best, n) => (name === "MIN" ? Math.min(best, n) : Math.max(best, n)));
    }
    case "COUNT": {
      let count = 0;
      const stopped = eachArg(args, run, (v, ref) => {
        if (!ref && v instanceof SheetError && v.code === "#REF!") return v;
        if (typeof v === "number" || (!ref && typeof v === "boolean") || (!ref && typeof v === "string" && parseNumber(v) !== undefined)) count++;
      });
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
          if (picks(run.at(r, c))) count++;
        });
        const empty = (looked.r2 - looked.r1 + 1) * (looked.c2 - looked.c1 + 1) - filled;
        return empty && picks(null) ? count + empty : count;
      }
      let sum = 0;
      const stopped = run.rows.each(added, (r, c) => {
        spend(run);
        const v = run.at(r, c);
        if ((typeof v !== "number" && !(v instanceof SheetError)) || !picks(given ? run.at(r - added.r1 + looked.r1, c - added.c1 + looked.c1) : v)) return;
        if (v instanceof SheetError) return v;
        sum += v;
      });
      return stopped ?? sum;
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
      });
      if (stopped) return stopped;
      if (!seen) return new SheetError("#VALUE!", `${name} has no TRUE or FALSE to go by: its cells are empty, or text.`);
      return name === "AND" ? all : any;
    }
    case "NOT": {
      const b = toBool(scalar(args[0]!, run));
      return b instanceof SheetError ? b : !b;
    }
    case "ABS": {
      const n = toNumber(scalar(args[0]!, run));
      return n instanceof SheetError ? n : Math.abs(n);
    }
    case "ROUND": {
      const n = toNumber(scalar(args[0]!, run));
      if (n instanceof SheetError) return n;
      const d = args[1] ? toNumber(scalar(args[1], run)) : 0;
      if (d instanceof SheetError) return d;
      return round(n, d);
    }
    default: {
      let text = "";
      const stopped = eachArg(
        args,
        run,
        (v) => {
          if (v instanceof SheetError) return v;
          const joined = joinText(text, textOf(v));
          if (joined instanceof SheetError) return joined;
          text = joined;
        },
        true,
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

/**
 * What a sort by column `col` moves for the selection `sel`: whole rows of its table, so each row's cells stay
 * together. The table is the columns beside the selection that have something in the rows sorted, out to an empty
 * column on each side; whole rows selected are the whole width. A selection of more than one row sorts those rows.
 * One cell, or whole columns, sorts the table's rows under row 1 (its header) but the last ones that add up the rows
 * above them: a total, such as =SUM(B2:B9), stays where it is (`totals` says how many rows that keeps). Undefined for
 * fewer than two rows.
 */
export function sortArea(cells: Cells, sel: Range, col: number): { g: Range; totals: number } | undefined {
  const picked = sel.r2 > sel.r1 && !(sel.r1 === 0 && sel.r2 === MAX_ROWS - 1);
  const where = new Columns(Object.keys(cells));
  const filled = (g: Range) => g.r2 >= g.r1 && where.each(g, () => true) === true;
  const lastRow = (c1: number, c2: number) => {
    let last = -1;
    where.each({ r1: 0, c1, r2: MAX_ROWS - 1, c2 }, (r, c) => {
      if (r > last && (picked || cells[addr(r, c)]?.input)) last = r;
    });
    return last;
  };
  let [c1, c2] = sel.c1 === 0 && sel.c2 === MAX_COLS - 1 ? [0, MAX_COLS - 1] : [Math.min(sel.c1, col), Math.max(sel.c2, col)];
  const r1 = picked ? sel.r1 : 1;
  let r2 = picked ? Math.min(sel.r2, lastRow(0, MAX_COLS - 1)) : lastRow(c1, c2);
  for (let grew = true; grew;) {
    const was = [c1, c2, r2];
    while (c1 > 0 && filled({ r1, c1: c1 - 1, r2, c2: c1 - 1 })) c1--;
    while (c2 < MAX_COLS - 1 && filled({ r1, c1: c2 + 1, r2, c2: c2 + 1 })) c2++;
    if (!picked) r2 = lastRow(c1, c2);
    grew = was[0] !== c1 || was[1] !== c2 || was[2] !== r2;
  }
  let totals = 0;
  if (!picked) {
    const formulas = new Map<number, string[]>();
    for (const [key, cell] of Object.entries(cells)) {
      const p = isFormula(cell.input) ? parseAddr(key) : undefined;
      if (p && p.c >= c1 && p.c <= c2) formulas.set(p.r, [...(formulas.get(p.r) ?? []), cell.input]);
    }
    // A total reads a range that starts at the rows sorted (or above) and ends above its own row.
    const total = (r: number) => (formulas.get(r) ?? []).some((input) => references(input).some((g) => g.r1 <= r1 && g.r2 > g.r1 && g.r2 < r));
    while (r2 - 1 > r1 && total(r2)) {
      r2--;
      totals++;
    }
  }
  return r2 > r1 ? { g: { r1, c1, r2, c2 }, totals } : undefined;
}

/** The rows and columns that hold something: from A1 to the last of each. Undefined for an empty sheet. */
export function used(cells: Cells): Range | undefined {
  const g = bounds(Object.keys(cells));
  return g && { r1: 0, c1: 0, r2: g.r2, c2: g.c2 };
}
