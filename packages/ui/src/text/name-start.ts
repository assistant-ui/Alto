// Where an "@" may start a name, for Chat's box, Pages and Community's messages.

/**
 * What an "@" may follow without a space, for a character class of a regular expression with the flag u: the letters of a
 * language written without spaces (Chinese, Japanese, Thai, Lao, Khmer, Burmese) and the punctuation those keyboards type
 * ("，", "：", "（", "“").
 */
export const UNSPACED = "\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}\\p{scx=Thai}\\p{scx=Laoo}\\p{scx=Khmr}\\p{scx=Mymr}\\u3001-\\u303f\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65\\u2014\\u2018\\u2019\\u201c\\u201d\\u2026";

const START = new RegExp(`(?:^|[\\s${UNSPACED}]\\p{M}*)$`, "u");

/** Whether an "@" after `before` starts a name: at the start, after a space, and after UNSPACED, never within a word as in an email address. */
export const mayStart = (before: string) => START.test(before);
