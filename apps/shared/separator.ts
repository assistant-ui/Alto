import { isQuotedTsvField } from "./tsv-quote";

/** What can part the cells of a CSV. */
export type Separator = "," | ";" | "\t" | "|";
const MARKS: Separator[] = [",", ";", "\t", "|"];

/** The rows that decide, at most. */
const READ = 1000;
/** An amount with no more than a decimal comma: 5,00 and 1.200,50 € and 12. And the accounting zero: - €. */
const AMOUNT = /^[-+(]?\s*[^\d\s,;|"]{0,3}\s*(\d[\d.'’ \u00a0\u202f]*(,\d+)?|-)\s*[^\d\s,;|"]{0,3}\)?$/;

/** A row as `by` parts it: its text, its columns, and whether its quotes are around whole cells: none ends inside one, or begins after another mark. */
type Row = { text: string; columns: number; sound: boolean };

/** The first rows of `text` parted by `by`, without the empty ones. Quoted cells may hold marks and line breaks. */
function rowsBy(text: string, by: Separator): Row[] {
  const rows: Row[] = [];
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
      for (; !ends(i); i++) if (text[i] === '"' && (MARKS as string[]).includes(text[i - 1]!)) sound = false;
      if (text[i] !== by) break;
    }
    if (i > start) rows.push({ text: text.slice(start, i), columns, sound });
  }
  return rows;
}

/** Whether they are a heading over amounts written with a decimal comma. */
function isAmounts([heading, ...rows]: Row[]): boolean {
  const amount = ({ text }: Row) => text.length < 50 && AMOUNT.test(text.trim());
  return !!heading && !amount(heading) && rows.every(amount) && rows.some(({ text }) => text.includes(","));
}

/**
 * Which mark parts the cells of a CSV: the one that gives most of its rows the columns of the first, two or more. Of several
 * the one that gives the most columns, and the comma before others. One column of amounts such as 5,00 is parted by ";", as
 * the program that wrote it would have.
 */
export function separatorOf(text: string): Separator {
  const tries = MARKS.map((by) => {
    const rows = rowsBy(text, by);
    const columns = rows[0]?.columns ?? 1;
    const like = columns > 1 && rows[0]!.sound ? rows.filter((row) => row.sound && row.columns === columns).length / rows.length : 0;
    return { by, rows, columns, like };
  });
  const best = tries.reduce((a, b) => (b.like > a.like || (b.like === a.like && b.columns > a.columns) ? b : a));
  return best.columns === 1 && isAmounts(best.rows) ? ";" : best.by;
}
