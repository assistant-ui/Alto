// The lines of a Markdown table as cells and back: Pages writes and reads them (its clip.ts), Sheets reads them as they are pasted (its csv.ts).

export const BREAK_TAG = /<br[^\S\r\n]*\/?>/i;
const CELL_REFERENCE = String.raw`${BREAK_TAG.source}|&#(\d{1,5});`;
const CELL_WRITE = new RegExp(String.raw`[\\|]|${CELL_REFERENCE}`, "gi");
const CELL_READ = new RegExp(String.raw`\\[\\|]|\\?(?:${CELL_REFERENCE})`, "gi");
export const CELL_BREAK = /\n/g;
/** Read escapes in one pass so literal break tags and whitespace references stay text. */
const cellEscape = (direction: "read" | "write") => (part: string, code: string | undefined, at: number, cell: string) => {
  const value = code ? String.fromCodePoint(Number(code)) : "\n";
  if (code && (!/\s/.test(value) || (at > 0 && at + part.length < cell.length))) return part;
  if (direction === "write") return "\\" + part;
  return part.startsWith("\\") ? part.slice(1) : value;
};
/** Protect just the outermost whitespace on each side from trim(). */
export const toCell = (words: string) =>
  words
    .replace(CELL_WRITE, cellEscape("write"))
    .replace(CELL_BREAK, "<br>")
    .replace(/^\s|\s$/g, (space) => "&#" + space.charCodeAt(0) + ";");
const fromCell = (cell: string) => cell.trim().replace(CELL_READ, cellEscape("read"));
export function nextBar(line: string, start = 0): number {
  for (let i = start; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "|") return i;
  }
  return -1;
}
/** A line of a Markdown table as its cells: split at the bars that aren't escaped, without the bars at its ends. */
export function cellsOf(line: string): string[] {
  const row = line.trim();
  const cells: string[] = [];
  let start = row.startsWith("|") ? 1 : 0;
  for (let i; (i = nextBar(row, start)) !== -1; ) {
    cells.push(fromCell(row.slice(start, i)));
    start = i + 1;
  }
  if (start < row.length || !cells.length) cells.push(fromCell(row.slice(start)));
  return cells;
}
