import { decimalSignsOf } from "../../shared/decimal-sign";
import { cellsOf, nextBar } from "../../shared/markdown-table";
import { separatorOf, type Separator } from "../../shared/separator";
import { isQuotedTsvField } from "../../shared/tsv-quote";
import { BEFORE, BEHIND, currencyOf, narrow, parseNumber, spelling, SYMBOL, withPoint } from "../shared/sheet";

/** The rows of `text`, separated by `separator`: separatorOf() for CSV, "\t" for what Google Sheets and Excel copy. */
export function parseRows(text: string, separator: Separator): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  // Remember the opening row until the field closes, even across line breaks.
  let quoted: number | undefined;
  let rowStart = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') {
        field += ch;
        continue;
      }
      if (text[i + 1] === '"') {
        field += '"';
        i++;
        continue;
      }
      if (separator !== "\t") {
        while (text[i + 1] === " " || text[i + 1] === "\t") i++;
        const next = text[i + 1];
        if (next !== undefined && next !== separator && next !== "\r" && next !== "\n") {
          throw new Error(`CSV row ${quoted} has text after a closing quote. Add a comma or line break, or end the file at the quote.`);
        }
      }
      quoted = undefined;
      continue;
    }
    if (ch === '"' && field === "" && (separator !== "\t" || isQuotedTsvField(text, i))) {
      quoted = rows.length + 1;
    } else if (ch === separator) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      rowStart = i + 1;
      row = [];
      field = "";
    } else field += ch;
  }
  // A quoted empty field still counts as a row, even with padding after the quote.
  if (rowStart < text.length) {
    row.push(field);
    rows.push(row);
  }
  if (separator !== "\t" && quoted) throw new Error(`CSV row ${quoted} is missing a closing quote.`);
  return rows;
}

/** A line of a Markdown table as its cells, or undefined without a bar. */
const barred = (line: string) => (nextBar(line) !== -1 && !/[\r\n]/.test(line) ? cellsOf(line) : undefined);

/** The rows of pasted text: tab-separated, and each Markdown table in it (a line of headings, then one of dashes for as many columns) as its cells. A lone dash is a value. */
export function pastedRows(text: string): string[][] {
  const rows = parseRows(text, "\t");
  const cellsAt = (i: number) => (rows[i]?.length === 1 ? barred(rows[i][0]!) : undefined);
  for (let i = 0; i + 1 < rows.length; i++) {
    const head = cellsAt(i);
    const rule = head && cellsAt(i + 1);
    if (!rule || rule.length !== head.length || !rule.every((cell) => /^(:?--+:?|:-:?|-:)$/.test(cell))) continue;
    rows.splice(i, 2, head);
    for (let cells; (cells = cellsAt(i + 1)); ) rows[++i] = cells;
  }
  return rows;
}

/** OWASP's list (community.owasp.org/attacks/CSV_Injection). The last four are the full-width = + - and @. */
const FORMULA_LIKE = /^'*[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/;

/** Protect formula-like text on copy and export. Numbers such as -5 bypass this helper. */
export const asText = (text: string) => (FORMULA_LIKE.test(text) ? `'${text}` : text);

const BRACKETED = String.raw`\(\s*(\S.*\S|\S)\s*\)`;
/** Accounting formats allow spaces after the sign, brackets or a minus on either side of the currency for negatives,
 * and a dash for zero (" $ -   " on copy or " $-   " in a CSV file saved by Excel).
 * Keep minus placement and spacing inside brackets in sync with AMOUNT in apps/shared/separator.ts. */
const ACCOUNTING: [RegExp, string][] = [
  [new RegExp(String.raw`^(${BEFORE})\s*-$`), "$10"],
  [new RegExp(String.raw`^-\s+(${BEHIND})$`), "0 $1"],
  [new RegExp(String.raw`^(${BEFORE}?)\s*${BRACKETED}$`), "-$1$2"],
  [new RegExp(String.raw`^${BRACKETED}\s*(${BEHIND})$`), "-$1 $2"],
  [new RegExp(String.raw`^-\s+(${BEFORE}.*|\d.*${BEHIND})$`), "-$1"],
  [new RegExp(String.raw`^(${BEFORE})\s*-\s*(?=[\d.])`), "-$1"],
  [new RegExp(String.raw`^(-?${SYMBOL})\s+`), "$1"],
];
/** A number in an accounting format as Sheets spells it: " $ (1,234.50) " is -$1,234.50, " $ 5.00 " is $5.00, " $ -   " is $0, " -   € " is 0 €. Undefined for other text. */
function accounting(field: string): string | undefined {
  const spelled = narrow(field);
  const plain = ACCOUNTING.reduce((text, [from, to]) => text.replace(from, to), spelled);
  return plain !== spelled && parseNumber(plain) !== undefined ? plain : undefined;
}

/** What a typed text puts in its cell: an amount in an accounting format as Sheets spells it, and any other text as it is. */
export function asTyped(text: string): string {
  const amount = accounting(text);
  return amount && currencyOf(amount) ? amount : text;
}

/** What a field that is pasted or imported puts in its cell. A cell consumes one leading apostrophe, so a literal one is doubled. */
export const asInput = (field: string) =>
  field.startsWith("'") && !FORMULA_LIKE.test(field) ? `'${field}` : (accounting(field) ?? field);

/** A number with a decimal point as Sheets reads it, or undefined. One such as 0,500 it reads as 500, but a 0 doesn't start thousands. */
const pointed = (input: string) => (parseNumber(input) !== undefined && !/^\D*0\d*,/.test(input) ? withPoint(input) : undefined);

/**
 * A number written with a decimal comma as Sheets writes it: 1.234,56 is 1,234.56. Undefined for other text, for four
 * numbers up to 255, which could be an IP address, and for a whole part of more digits than a number keeps.
 */
export function fromCommas(field: string): string | undefined {
  field = narrow(field);
  const turned = field.replace(/(?<=\d)[.,]|[.,](?=\d)/g, (mark) => (mark === "." ? "," : "."));
  const input = accounting(turned) ?? turned;
  const parts = field.split(".");
  if (parts.length === 4 && parts.every((part) => String(Number(part) & 255) === part)) return undefined;
  if (turned !== field && field.replace(/[,e].*/i, "").replace(/\D/g, "").replace(/^0+|0+$/g, "").length > 15) return undefined;
  return pointed(input);
}

/**
 * What each field of a CSV file puts in its cell. Where the comma is the decimal sign, Excel separates fields with ";". Each
 * column has its own decimal sign there, and one that doesn't show it goes by the others: by the comma if any has it. A
 * number that could be either stays text where nothing decides, as 1,500 also does without a decimal comma. Between tabs or
 * bars that goes for a file that has a decimal comma; any other is read as one with commas between its fields. `commas`: a
 * field read with one that couldn't be otherwise.
 */
export function inputsOf(csv: string): { rows: string[][]; commas?: string } {
  const by = separatorOf(csv);
  const rows = parseRows(csv, by);
  const point = (field: string) => pointed(accounting(field) ?? narrow(field));
  const signs = decimalSignsOf(rows.map((row) => row.map(narrow)), point, fromCommas);
  if (by === "," || (by !== ";" && !signs.some((sign) => sign === "," || sign === "both"))) return { rows: rows.map((row) => row.map(asInput)) };
  let commas: string | undefined;
  const inputOf = (field: string, column: number) => {
    const sign = signs[column];
    const spelled = narrow(field);
    const turned = fromCommas(spelled);
    if (sign === "," && turned !== undefined) {
      if (spelled.includes(",") && !point(spelled)) commas ??= field;
      return turned;
    }
    const input = asInput(field);
    if (currencyOf(input)) {
      const pointing = point(spelled);
      if (sign === "." && pointing !== undefined) return pointing;
      // 5,00 € and 1.200,50 € can be read one way only, and 1.200 € is 1200 if its column doesn't say otherwise.
      if (spelling(narrow(input))!.comma && (pointing === undefined || sign !== "both")) return input;
    }
    const either = spelled.includes(",") || (turned !== undefined && spelled.includes(".") && sign !== ".");
    return either && parseNumber(input) !== undefined ? `'${field}` : input;
  };
  return { rows: rows.map((row) => row.map(inputOf)), commas };
}
