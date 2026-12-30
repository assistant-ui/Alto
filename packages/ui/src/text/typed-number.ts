const GROUPED = /^[^\d.,]*[1-9]\d{0,2}(,\d{3})+(\.\d*)?,?(?![\d.,])/;

/**
 * A number as a person types it, in the text Number and parseFloat read: 1,200 is twelve hundred, and 1,5 one and a half. The
 * commas go where the whole number is grouped as thousands, and doesn't start with 0. Any other comma is the decimal point.
 */
export const typedNumber = (text: string): string => text.replaceAll(",", GROUPED.test(text) ? "" : ".");
