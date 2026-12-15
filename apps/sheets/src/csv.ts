// Rows of text in and out of CSV (import and export) and tab-separated text (copy and paste, as Google Sheets and
// Excel put a range on the clipboard). A field with the separator, a quote or a line break in it is in quotes, its
// quotes doubled.

/** The rows of `text`, separated by `separator`: "," for CSV, "\t" for what Google Sheets and Excel copy. */
export function parseRows(text: string, separator: "," | "\t"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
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
      } else quoted = false;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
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
  // The last line break ends the last row; it doesn't start an empty one.
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** `rows` as text, separated by `separator`, a line each, CSV's way: "\r\n" between lines. */
export function formatRows(rows: string[][], separator: "," | "\t"): string {
  const quote = (field: string) => (field.includes(separator) || /["\r\n]/.test(field) || (separator === "," && /^\s|\s$/.test(field)) ? `"${field.replaceAll('"', '""')}"` : field);
  return rows.map((row) => row.map(quote).join(separator)).join(separator === "," ? "\r\n" : "\n");
}
