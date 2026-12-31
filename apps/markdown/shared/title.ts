import { Lexer, type Tokens } from "marked";
import { isQuick } from "alto-ui/markdown-limits";
import { withoutPictures } from "alto-ui/markdown-pictures";
import { withoutBom } from "../../shared/bom";
import { cjkReading } from "../../shared/cjk-bold";
import { factsAsCode } from "../../shared/front-matter";
import { cutHeading, headingWords } from "../../shared/heading-words";

/** The document's title: the first H1 it begins with or soon has, as plain text, if it has one. Only that heading's text is read inline. */
export function titleOf(source: string): string | undefined {
  // Read as the document is typed, on the page: only as much of it as is quick to read.
  const { text } = withoutPictures(factsAsCode(withoutBom(source)));
  let read = text;
  for (const length of [10_000, 4000, 1000]) {
    if (isQuick(read)) break;
    // To a line's end, or a title would be cut.
    const end = text.lastIndexOf("\n", length) + 1;
    read = end ? text.slice(0, end) : cutHeading(text, length);
  }
  try {
    const lexer = new Lexer(cjkReading);
    const h1 = lexer.blockTokens(read.replace(/\r\n?/g, "\n")).find((t): t is Tokens.Heading => t.type === "heading" && t.depth === 1);
    const title = h1 && headingWords(lexer, h1.text);
    return title || undefined;
  } catch {
    return undefined;
  }
}
