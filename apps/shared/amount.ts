// Under one CSV heading, a currency symbol with optional country letters, a currency name Sheets knows or an ISO code
// may touch the number or precede it with a space, while a spaced word or an attached symbol, code or short unit may follow it.
// A number with both thousands and decimal marks stands alone, but a comma heading and matching column counts take precedence.
import { normalizeMinus } from "./minus";

/** The currency signs, and the letters some have instead, which a space may keep from the number. */
const SYMBOL = "[$₩€£¥]";
export const LETTERS = String.raw`(?:R\$|CHF|kr\.?|zł|Kč)`;
export const SPACES = " \u00a0\u2009\u202f";
/** A currency before a number, and behind it. */
export const BEFORE = `(?:${SYMBOL}|${LETTERS}[${SPACES}]?)`;
export const BEHIND = `(?:${SYMBOL}|${LETTERS})`;

/** Trim spaces and normalize the minus sign and full-width characters (−１２％ as -12% and ￥（800） as ¥(800)). */
export const narrow = (input: string) => normalizeMinus(input.trim()).replace(/[０-９．，％＋－＄￡￥￦（）]/g, (wide) => wide.normalize("NFKC"));

const PREFIX = new RegExp(`^${BEFORE}`);
const SUFFIX = new RegExp(`${BEHIND}$`);
export const DECIMAL_COMMA = /^\d+,\d+$/;
export const PLAIN = /^(?:\d{1,3}(?:,\d{3})+(?:\.\d*)?|\d+(?:\.\d*)?|\.\d+)$/;
/** An amount in the other ways to write one: 1.200,50 and 1 200,50 and 1'200.50. */
export const GROUPED = new RegExp(String.raw`^[1-9]\d{0,2}([.'’${SPACES}])\d{3}(?:\1\d{3})*(?:([.,])\d+)?$`);

const codes = Intl.supportedValuesOf("currency").join("|");
// Q1,100 starts with a label, and in EUR,50 the comma separates a code from a value.
const UNIT_BEFORE = new RegExp(String.raw`^(?:\p{L}{0,2}\p{Sc}|(?:${BEFORE}|${codes})(?!,))`, "u");
const UNIT_AFTER = /(?:(?<=\s)[\p{L}\p{M}]+|[^\d\s,;|"]{1,3}\)?)$/u;
const bracketed = (text: string) => text.startsWith("(") && text.endsWith(")");

/** Read a narrowed CSV row or field. Peel off each sign and currency once, so spaces
 * inside brackets or between parts never have to be split between two matches. */
export function amountOf(text: string, allowUnits = false): string | undefined {
  if (text === "-") return text;
  const outer = bracketed(text);
  if (outer) text = text.slice(1, -1).trim();
  let sign = outer ? "-" : "";
  // A lone dash is the value in an accounting zero such as "- EUR".
  const dash = allowUnits && /^-[^-\d]*$/.test(text);
  if (!outer && !dash && /^[+-]/.test(text)) {
    sign = text[0]!;
    text = text.slice(1);
  }

  const start = text.trimStart();
  const before = (allowUnits ? UNIT_BEFORE : PREFIX).exec(start)?.[0] ?? "";
  if (sign === "-" && start !== text && before === start) return `0 ${before}`;
  const rest = start.slice(before.length).trimStart();
  // Leave at least the first digit or dash in the body.
  let behind = "";
  if (allowUnits) {
    if (!bracketed(rest)) behind = UNIT_AFTER.exec(rest.slice(Math.max(1, rest.lastIndexOf(" "))))?.[0] ?? "";
  } else if (!before) behind = SUFFIX.exec(start)?.[0] ?? "";
  const currency = before || behind;
  if (!allowUnits && !currency && start !== text) return undefined;
  const body = rest.slice(0, rest.length - behind.length);
  text = body.trim();
  if (!sign && before && text === "-") return `${before}0`;
  if (!sign && bracketed(text)) {
    sign = "-";
    text = text.slice(1, -1).trim();
  } else if (!sign && before && text.startsWith("-")) {
    sign = "-";
    text = text.slice(1).trimStart();
  }

  if (allowUnits && text === "-") return text;
  // Only a known currency or brackets can disambiguate a leading comma from an empty field.
  const marked = outer || before || (behind && (!allowUnits || SUFFIX.exec(behind)?.index === 0));
  if (marked && /^,\d+$/.test(text)) text = `0${text}`;
  const digits = text.replace(/(?:[eE][+-]?\d+)?%?$/, "");
  const plain = (marked || !digits.includes(",") || digits.includes(".")) && PLAIN.test(digits);
  if (!plain && !GROUPED.test(digits) && !DECIMAL_COMMA.test(digits)) return undefined;
  if (behind && body.trimEnd() === text && body.length <= text.length + 1) return sign + body + behind;
  return sign + before + text + (behind && ` ${behind}`);
}
