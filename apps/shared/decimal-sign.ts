import { typedNumber } from "alto-ui/typed-number";

type Read = (cell: string) => unknown;

/** Without the point of a currency's letters, as in 1,200 kr. and kr. 1,200: it is no decimal one. */
export const pointless = (cell: string) => cell.replace(/(?<=\p{L})\./gu, "");
/** A cell that only a decimal comma makes a number, as 4,50 and 1.234,56, and one that only a decimal point does, as 4.50. */
const byComma = (cell: string, comma: Read) => cell.includes(",") && comma(cell) !== undefined && typedNumber(pointless(cell)).includes(".");
const byPoint = (cell: string, point: Read, comma: Read) => /[.,]/.test(cell) && point(cell) !== undefined && comma(cell) === undefined;
const signOf = (commas: boolean, points: boolean) => (commas && points ? "both" : commas ? "," : points ? "." : undefined);

/**
 * The decimal sign of a CSV's column, by the cells that only one sign makes numbers. "both" where it has some of each, and
 * undefined where it has none, as with 1,500 and 1.500. `point` and `comma` read a cell with either sign, and give undefined
 * for what isn't a number so.
 */
export const decimalSignOf = (cells: string[], point: Read, comma: Read) =>
  signOf(
    cells.some((cell) => byComma(cell, comma)),
    cells.some((cell) => byPoint(cell, point, comma)),
  );

/** Each column's, by every row. One that doesn't show it goes by the others: by the comma if any has it, then by "both". */
export function decimalSignsOf(rows: string[][], point: Read, comma: Read) {
  const commas: boolean[] = [];
  const points: boolean[] = [];
  // Only the cells there are: one long row among many short ones costs no more than its own.
  for (const row of rows)
    for (let i = 0; i < row.length; i++) {
      const cell = row[i]!;
      commas[i] ||= byComma(cell, comma);
      points[i] ||= byPoint(cell, point, comma);
    }
  const signs = commas.map((has, i) => signOf(has, points[i]!));
  const settled = ([",", "both", "."] as const).find((sign) => signs.includes(sign));
  return signs.map((sign) => sign ?? settled);
}
