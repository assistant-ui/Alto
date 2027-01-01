/** CSV rows use CRLF and tab-separated rows use LF. CSV fields with a tab or semicolon are quoted, as some spreadsheets split there too. Quoting a lone empty field preserves an empty final row. */
export function formatRows(rows: string[][], separator: "," | "\t"): string {
  const quote = (field: string) =>
    field.includes(separator) ||
    /[\r\n]/.test(field) ||
    // Between tabs, only a quote that starts a cell is read as one around it (tsv-quote.ts): others go as typed.
    (separator === "\t" ? field.startsWith('"') : /"|^\s|\s$|[\t;]/.test(field))
      ? `"${field.replaceAll('"', '""')}"`
      : field;
  return rows
    .map((row) => (row.length === 1 && row[0] === "" ? '""' : row.map(quote).join(separator)))
    .join(separator === "," ? "\r\n" : "\n");
}
