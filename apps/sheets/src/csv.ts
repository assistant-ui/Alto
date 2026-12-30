// A leading quote on the clipboard is literal unless the first unescaped quote after it ends the field.
function isQuotedTsvField(text: string, start: number): boolean {
  let end = text.indexOf('"', start + 1);
  while (end !== -1 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
  if (end === -1) return false;
  const next = text[end + 1];
  return next === undefined || next === "\t" || next === "\r" || next === "\n";
}

/** The rows of `text`, separated by `separator`: "," for CSV, "\t" for what Google Sheets and Excel copy. */
export function parseRows(text: string, separator: "," | "\t"): string[][] {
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
      if (separator === ",") {
        while (text[i + 1] === " " || text[i + 1] === "\t") i++;
        const next = text[i + 1];
        if (next !== undefined && next !== "," && next !== "\r" && next !== "\n") {
          throw new Error(`CSV row ${quoted} has text after a closing quote. Add a comma or line break, or end the file at the quote.`);
        }
      }
      quoted = undefined;
      continue;
    }
    if (ch === '"' && field === "" && (separator === "," || isQuotedTsvField(text, i))) {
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
  if (separator === "," && quoted) throw new Error(`CSV row ${quoted} is missing a closing quote.`);
  return rows;
}

/** OWASP's list (community.owasp.org/attacks/CSV_Injection). The last four are the full-width = + - and @. */
const FORMULA_LIKE = /^'*[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/;

/** What got an apostrophe while CSV exports had no byte order mark. In such a file, one before any other sign is the text's own. */
const UNMARKED_FORMULA_LIKE = /^'*[=+\-@\t\r]/;

/** Protect formula-like text on copy and export. Numbers such as -5 bypass this helper. */
export const asText = (text: string) => (FORMULA_LIKE.test(text) ? `'${text}` : text);

/** A cell consumes one leading apostrophe, so double a literal one on paste and import. `unmarked`: from a CSV without a byte order mark. */
export const asInput = (field: string, unmarked = false) =>
  field.startsWith("'") && !(unmarked ? UNMARKED_FORMULA_LIKE : FORMULA_LIKE).test(field) ? `'${field}` : field;
