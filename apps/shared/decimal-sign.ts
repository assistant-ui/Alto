import { typedNumber } from "alto-ui/typed-number";

type Read = (cell: string) => unknown;

/**
 * The decimal sign of a CSV's column, by the cells that only one sign makes numbers: "," for 4,50 and 1.234,56, "." for
 * 4.50. "both" where it has some of each, and undefined where it has none, as with 1,500 and 1.500. `point` and `comma`
 * read a cell with either sign, and give undefined for what isn't a number so.
 */
export function decimalSignOf(cells: string[], point: Read, comma: Read): "," | "." | "both" | undefined {
  const commas = cells.some((cell) => cell.includes(",") && comma(cell) !== undefined && typedNumber(cell).includes("."));
  const points = cells.some((cell) => point(cell) !== undefined && comma(cell) === undefined);
  return commas && points ? "both" : commas ? "," : points ? "." : undefined;
}
