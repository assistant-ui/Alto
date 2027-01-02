const GROUPED = /^[^\d.,]*[1-9]\d{0,2}(,\d{3})+(\.\d*)?,?(?![\d.,])/;

/**
 * A number as a person types it, in the text Number and parseFloat read: 1,200 is twelve hundred, and 1,5 one and a half. The
 * commas go where the whole number is grouped as thousands, and doesn't start with 0. Any other comma is the decimal point.
 */
export const typedNumber = (text: string): string => text.replaceAll(",", GROUPED.test(text) ? "" : ".");

/** The number a number field takes from `text`: what is around it may be a unit. NaN where that isn't one number, such as 100+20. A minus or dash stays, so it is never read as a plus. */
export const fieldNumber = (text: string): number => Number(typedNumber(text).replace(/^[^\d.−–－-]+|[^\d.]+$/g, "") || NaN);

/** Dollars and cents, as 1,200 or 1200, and 1.5 or 1,5. */
const AMOUNT = /^\$?\s*(\d*(,\d{0,2})?|(\d*|[1-9]\d{0,2}(,\d{3})+)(\.\d{0,2}0*)?)$/;

/** Dollars as a person types them, also in the wide digits of a Japanese keyboard. Anything else is NaN, and never another amount than the one that shows. */
export function typedDollars(typed: string): number {
  const text = typed.trim().replace(/[０-９．，]/g, (wide) => wide.normalize("NFKC"));
  return AMOUNT.test(text) ? Number(typedNumber(text).replace(/[$\s]/g, "")) : NaN;
}
