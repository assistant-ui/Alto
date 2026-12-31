import { literal, parseNumber } from "../shared/sheet";

// A leading quote on the clipboard is literal unless the first unescaped quote after it ends the field.
function isQuotedTsvField(text: string, start: number): boolean {
  let end = text.indexOf('"', start + 1);
  while (end !== -1 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
  if (end === -1) return false;
  const next = text[end + 1];
  return next === undefined || next === "\t" || next === "\r" || next === "\n";
}

/** The rows of `text`, separated by `separator`: "," or ";" for CSV, "\t" for what Google Sheets and Excel copy. */
export function parseRows(text: string, separator: "," | ";" | "\t"): string[][] {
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

/** OWASP's list (community.owasp.org/attacks/CSV_Injection). The last four are the full-width = + - and @. */
const FORMULA_LIKE = /^'*[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/;

/** Protect formula-like text on copy and export. Numbers such as -5 bypass this helper. */
export const asText = (text: string) => (FORMULA_LIKE.test(text) ? `'${text}` : text);

/** A number in an accounting format as Sheets spells it: " $ (1,234.50) " is -$1,234.50, " $ 5.00 " is $5.00. Undefined for other text. */
function accounting(field: string): string | undefined {
  const plain = field.trim().replace(/^(\$?)\s*\((.*)\)$/, "-$1$2").replace(/^(-?\$)\s+/, "$1");
  return plain !== field.trim() && parseNumber(plain) !== undefined ? plain : undefined;
}

/** What a field that is pasted or imported puts in its cell. A cell consumes one leading apostrophe, so a literal one is doubled. */
export const asInput = (field: string) =>
  field.startsWith("'") && !FORMULA_LIKE.test(field) ? `'${field}` : (accounting(field) ?? field);

/**
 * What each field of a CSV file puts in its cell. Where the comma is the decimal sign, Excel separates fields with ";":
 * a file is read so only when that gives every row the same columns and "," doesn't. Its fields with a comma stay text:
 * 1,500 there is one and a half.
 */
export function inputsOf(csv: string): string[][] {
  const even = (separator: "," | ";") => {
    try {
      const rows = parseRows(csv, separator);
      const [first = 0, ...rest] = rows.map((row) => row.length).filter((n, i) => n > 1 || rows[i]![0]);
      return first > 1 && rest.every((n) => n === first) ? rows : undefined;
    } catch {
      return undefined;
    }
  };
  const semicolons = even(",") ? undefined : even(";");
  return semicolons
    ? semicolons.map((row) => row.map((field) => (field.includes(",") && typeof literal(asInput(field)) === "number" ? `'${field}` : asInput(field))))
    : parseRows(csv, ",").map((row) => row.map(asInput));
}
