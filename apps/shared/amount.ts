import { normalizeMinus } from "./minus";

/** The currency signs, and the letters some have instead, which a space may keep from the number. */
export const SYMBOL = "[$₩€£¥]";
const LETTERS = String.raw`(?:R\$|CHF|kr\.?|zł|Kč)`;
export const SPACE = String.raw`[ \u00a0\u202f]`;
/** A currency before a number, and behind it. */
export const BEFORE = `(?:${SYMBOL}|${LETTERS}${SPACE}?)`;
export const BEHIND = `(?:${SYMBOL}|${LETTERS})`;

/** Trim spaces and normalize the minus sign and full-width characters (−１２％ as -12% and ￥（800） as ¥(800)). */
export const narrow = (input: string) => normalizeMinus(input.trim()).replace(/[０-９．，％＋－＄￡￥￦（）]/g, (wide) => wide.normalize("NFKC"));

const PREFIX = new RegExp(`^${BEFORE}`);
const SUFFIX = new RegExp(`${BEHIND}$`);
export const DECIMAL_COMMA = /^\d+,\d+$/;
export const PLAIN = /^(?:\d{1,3}(?:,\d{3})+(?:\.\d*)?|\d+(?:\.\d*)?|\.\d+)$/;
/** An amount in the other ways to write one: 1.200,50 and 1 200,50 and 1'200.50. */
export const GROUPED = /^[1-9]\d{0,2}([.'’ \u00a0\u202f])\d{3}(?:\1\d{3})*(?:([.,])\d+)?$/;

const bracketed = (text: string) => text.startsWith("(") && text.endsWith(")");

/** Read a narrowed CSV row or field. Peel off each sign and currency once, so spaces
 * inside brackets or between parts never have to be split between two matches. */
export function amountOf(text: string): string | undefined {
  if (text === "-") return text;
  const outer = bracketed(text);
  if (outer) text = text.slice(1, -1).trim();
  let sign = outer ? "-" : "";
  if (!outer && /^[+-]/.test(text)) {
    sign = text[0]!;
    text = text.slice(1);
  }

  const start = text.trimStart();
  const before = PREFIX.exec(start)?.[0] ?? "";
  if (sign === "-" && start !== text && before === start) return `0 ${before}`;
  const behind = before ? "" : SUFFIX.exec(start)?.[0] ?? "";
  const currency = before || behind;
  if (!currency && start !== text) return undefined;
  const body = start.slice(before.length, start.length - behind.length);
  text = body.trim();
  if (!sign && before && text === "-") return `${before}0`;
  if (!sign && bracketed(text)) {
    sign = "-";
    text = text.slice(1, -1).trim();
  } else if (!sign && before && text.startsWith("-")) {
    sign = "-";
    text = text.slice(1).trimStart();
  }

  // Without a currency or brackets, a leading comma or several commas can separate cells.
  if ((currency || outer) && /^,\d+$/.test(text)) text = `0${text}`;
  const digits = text.replace(/(?:[eE][+-]?\d+)?%?$/, "");
  const plain = (currency || outer || !digits.includes(",")) && PLAIN.test(digits);
  if (!plain && !GROUPED.test(digits) && !DECIMAL_COMMA.test(digits)) return undefined;
  if (behind && body.trimEnd() === text && body.length <= text.length + 1) return sign + body + behind;
  return sign + before + text + (behind && ` ${behind}`);
}
