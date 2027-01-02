import { amountOf, narrow } from "./amount";
import { isQuotedTsvField } from "./tsv-quote";

/** What can part the cells of a CSV. */
export type Separator = "," | ";" | "\t" | "|";
export const MARKS: readonly Separator[] = [",", ";", "\t", "|"];

/** The rows that decide, at most. */
const READ = 1000;

/** A row as `by` parts it: its text, its columns, and whether its quotes are around whole cells: none ends inside one, or begins after another mark. */
type Row = { text: string; columns: number; sound: boolean };

/** The first rows of `text` parted by `by`, without the empty ones. Quoted cells may hold marks and line breaks. */
function rowsBy(text: string, by: Separator): Row[] {
  const rows: Row[] = [];
  const next = new RegExp(`[${by}\r\n"]`, "g");
  const ends = (at: number) => at >= text.length || text[at] === by || text[at] === "\r" || text[at] === "\n";
  for (let i = text.startsWith("\uFEFF") ? 1 : 0; i < text.length && rows.length < READ; i++) {
    const start = i;
    let columns = 1;
    let sound = true;
    for (; ; i++, columns++) {
      if (text[i] === '"' && (by !== "\t" || isQuotedTsvField(text, i))) {
        let end = text.indexOf('"', i + 1);
        while (end !== -1 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
        if (end !== -1) i = end + 1;
        while (!ends(i) && (text[i] === " " || text[i] === "\t")) i++;
        sound &&= end !== -1 && ends(i);
      }
      next.lastIndex = i;
      let mark = next.exec(text);
      while (mark?.[0] === '"') {
        if ((MARKS as readonly string[]).includes(text[mark.index - 1]!)) sound = false;
        mark = next.exec(text);
      }
      i = mark?.index ?? text.length;
      if (text[i] !== by) break;
    }
    if (i > start) rows.push({ text: text.slice(start, i), columns, sound });
  }
  return rows;
}

/** Whether they are a heading over amounts containing commas. */
function isAmounts([heading, ...rows]: Row[]): boolean {
  const amount = ({ text }: Row) => !!amountOf(narrow(text), true);
  return !!heading && !amount(heading) && rows.every(amount) && rows.some(({ text }) => text.includes(","));
}

/** How well `by` parts them: the share of the rows that have the same columns, the most of two or more, and how many that is. None where no more than half have any. */
function fit(rows: Row[]): { like: number; columns: number } {
  const counts = new Map<number, number>();
  for (const { columns, sound } of rows) if (sound && columns > 1) counts.set(columns, (counts.get(columns) ?? 0) + 1);
  const parted = [...counts.values()].reduce((a, b) => a + b, 0);
  const [columns, n] = [...counts].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] > a[0]) ? b : a), [1, 0]);
  return parted > rows.length / 2 ? { like: n / rows.length, columns } : { like: 0, columns: 1 };
}

/**
 * Which mark parts the cells of a CSV: the one that gives the most of its rows the same columns. Of several the one that
 * gives the most columns, and the comma before others, also where none does. So a title over the table decides nothing. One
 * column of amounts such as 5,00 or $1,200.50 is parted by ";", as the program that wrote it would have.
 */
export function separatorOf(text: string): Separator {
  const tries = MARKS.map((by) => {
    const rows = rowsBy(text, by);
    return { by, rows, ...fit(rows) };
  });
  // Only a single heading can suggest one column. Matching comma-separated names and rows already score a full fit.
  if (tries.every(({ rows }) => rows[0]?.columns === 1) && isAmounts(tries[0]!.rows)) return ";";
  return tries.reduce((a, b) => (b.like > a.like || (b.like === a.like && b.columns > a.columns) ? b : a)).by;
}
