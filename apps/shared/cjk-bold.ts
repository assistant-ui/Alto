// Bold and italic next to Chinese, Japanese and Korean in marked, as alto-ui/markdown reads them (remark-cjk-friendly): in
// **회의록(초안)**은 the marks close, though punctuation comes before them and a letter after. Only ~~ strikes.
import { addressEnd } from "alto-ui/bare-address";
import { Marked, Tokenizer, type MarkedExtension } from "marked";

/** The wide, fullwidth and halfwidth characters of East Asian text, its punctuation included. */
const CJK = "[\\u1100-\\u11ff\\u20a9\\u2e80-\\u2fff\\u3001-\\u303e\\u3041-\\ua4cf\\ua960-\\ua97f\\uac00-\\ud7ff\\uf900-\\ufaff\\ufe30-\\ufe6f\\uff01-\\uffee\\u{16fe0}-\\u{18dff}\\u{1aff0}-\\u{1b2ff}\\u{20000}-\\u{3fffd}]";
const MARK = "(?![*_~])[\\p{P}\\p{S}]";
const re = (source: string) => new RegExp(source, "gu");
const own = re(`(?<!~)(?=${CJK})${MARK}(?=\\*)|(?=${CJK})${MARK}(?<=\\*.)(?!~)`);
const beside = re(`(?<![*~])${MARK}(?=\\*+${CJK})|${MARK}(?<=${CJK}\\*+.)(?![*~])`);
const underscore = re(`${CJK}(?<=_\\*+.)(?!~)|(?<!~)${CJK}(?=\\*+_)`);
/** One mark alone in them, as in **%**로: it is on the inside of both. A backslash there escapes the next. */
const alone = new RegExp(`^(\\*+)(?!\\\\)${MARK}\\1(?=${CJK})`, "u");
const letters = (c: string) => "a".repeat(c.length);
const opens = new RegExp(`^\\*+${CJK}`, "u");
const cjk = new RegExp(CJK, "u");

/** For marked's own options. */
export const cjkBold: MarkedExtension = {
  hooks: {
    // What closes is looked up here, where only the kind of character on each side of the marks counts. Their own punctuation,
    // and other punctuation with them on the other side, count as letters; beside an underscore, they count as punctuation.
    emStrongMask: (src) => src.replace(own, (c) => "\uac00".repeat(c.length)).replace(beside, letters).replace(underscore, (c) => ".".repeat(c.length)),
  },
  tokenizer: {
    // Beside them the marks open before punctuation too, as at the start of a line. Marks around one mark are read on their own.
    emStrong(src, masked, prev = "") {
      const starts = src[0] === "*" && prev !== "*";
      const [one, marks = ""] = (starts && alone.exec(src)) || [];
      const at = masked.length - src.length;
      // Marked hides what is in a link or code, the marks after a [ or ` that begins one too: then they close nothing.
      const whole = one && masked.startsWith(marks, at + one.length - marks.length) ? one : undefined;
      // With the few characters before, as marks that touch these count.
      return Tokenizer.prototype.emStrong.call(this as Tokenizer, whole ?? src, whole ? masked.slice(Math.max(0, at - 8), at + whole.length) : masked, starts && (cjk.test(prev) || opens.test(src)) ? "" : prev);
    },
    // A single ~ is a range's (9~10시). Only ~~ strikes, as in alto-ui/markdown.
    del: (src) => (src[1] === "~" ? false : undefined),
  },
};

/** A bare address ends as in alto-ui/markdown; Forge reads one as GitHub does. As an extension: with a tokenizer's `url`, marked reads e-mail addresses another way. */
export const cjkAddresses: MarkedExtension = {
  extensions: [
    {
      name: "bareAddress",
      level: "inline",
      tokenizer(src) {
        if (this.lexer.state.inLink || !/^(?:https?:|www\.)/i.test(src)) return;
        const url = (text: string) => this.lexer["tokenizer"].url(text);
        const raw = url(src)?.raw ?? "";
        const end = addressEnd(raw);
        return end < raw.length ? url(src.slice(0, end)) : undefined;
      },
    },
  ],
};

/** What a Lexer of marked's takes, to read a heading's words the same way. */
export const cjkReading = new Marked(cjkBold, cjkAddresses, { gfm: true }).defaults;
