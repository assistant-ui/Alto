// Rows of text in and out of CSV (import and export) and tab-separated text (copy and paste, as Google Sheets and
// Excel put a range on the clipboard). A field with the separator, a quote or a line break in it is in quotes, its
// quotes doubled.

/** The rows of `text`, separated by `separator`: "," for CSV, "\t" for what Google Sheets and Excel copy. */
export function parseRows(text: string, separator: "," | "\t"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  // Remember the opening row until the field closes, even across line breaks.
  let quoted: number | undefined;
  let i = 0;
  // A byte order mark (Excel's UTF-8 CSV starts with one) isn't text.
  if (text.startsWith("﻿")) i = 1;
  for (; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = undefined;
      continue;
    }
    if (ch === '"' && field === "") quoted = rows.length + 1;
    else if (ch === separator) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  // A closing quote can end an empty field. A final line break doesn't start another row.
  if (field !== "" || row.length || (!quoted && text.endsWith('"'))) {
    row.push(field);
    rows.push(row);
  }
  if (separator === "," && quoted) throw new Error(`CSV row ${quoted} is missing a closing quote.`);
  return rows;
}

/**
 * Text as a CSV field that a spreadsheet opening the file keeps as text: one that starts with =, +, - or @ (or a tab or
 * a return) would be read as a formula there, so it gets a ' in front, which Excel, Google Sheets and Sheets read as
 * "this is text". For a cell's text only: a number such as -5 stays as it is.
 */
export const asText = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

/** `rows` as text, separated by `separator`, a line each, CSV's way: "\r\n" between lines. */
export function formatRows(rows: string[][], separator: "," | "\t"): string {
  const quote = (field: string) =>
    field.includes(separator) || /["\r\n]/.test(field) || (separator === "," && /^\s|\s$/.test(field)) ? `"${field.replaceAll('"', '""')}"` : field;
  return rows.map((row) => (row.length === 1 && row[0] === "" ? '""' : row.map(quote).join(separator))).join(separator === "," ? "\r\n" : "\n");
}
