// Markdown and Slides read headings as plain words on the page and in their LiveWorkers, which have no document to ask.
import { Parser, TextRenderer, type Lexer, type Token } from "marked";
import { cutUntrimmed } from "../../packages/protocol/src/cut";
import { named } from "./named";

/** Plain words without their marks. In code a character's name stays as it is written. */
class Words extends TextRenderer {
  text({ text }: { text: string }) {
    return named(text);
  }
  br() {
    return " ";
  }
}
const parser = new Parser();
const words = new Words();
export const inlineWords = (tokens: Token[]) => parser.parseInline(tokens, words);

/** How much of a heading is read: far more than a title shows, and little enough for marked, which reads marks inside marks by calling itself. */
const SOURCE_MAX = 2000;
/** Shorten picture addresses only when the heading needs cutting. In code the address itself can be the example. */
const PICTURE = /([(<])data:image\/[\w.+;=-]*,[^\s)>]*/gi;

/** The first `length` characters of a heading's `text`. A link's address that the cut leaves open is ended there: open, it would be read as words. */
export function cutHeading(text: string, length: number): string {
  if (text.length <= length) return text;
  const cut = cutUntrimmed(text, length);
  let start = 0;
  let depth = 0;
  for (let i = 0; i < cut.length; i++) {
    const c = cut[i];
    if (c === "\\" && /\S/.test(cut[i + 1])) i++;
    else if (depth === 0) {
      if (cut.startsWith("](", i)) {
        start = i;
        depth = 1;
        i++;
      }
    } else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (/\s/.test(c)) {
      // The cut can fall before, inside or after a quoted title, even halfway through an escape.
      if (/^\s+(?:(["'])(?:\\.|(?!\1)[^\\])*(?:\1\s*|\\)?)?$/s.test(cut.slice(i))) break;
      depth = 0;
    }
  }
  return depth ? cut.slice(0, start) + "](#)" : cut;
}

/** The words of a heading's `text`, on one line, read by the `lexer` that found it; "" when it has none. */
export function headingWords(lexer: Lexer, text: string): string {
  const source = text.length <= SOURCE_MAX ? text : cutHeading(text.replace(PICTURE, "$1data:"), SOURCE_MAX);
  let title: string;
  try {
    title = inlineWords(lexer.inlineTokens(source));
  } catch {
    // It can't be read: as it is written, without its marks and addresses.
    title = source.replace(/!?\[|\]\([^)]*\)?|[\]*_~`]/g, "");
  }
  return title.replace(/\s+/g, " ").trim();
}
