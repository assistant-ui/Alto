import { Lexer } from "marked";
import { isQuick } from "alto-ui/markdown-limits";
import { withoutPictures } from "alto-ui/markdown-pictures";
import { withoutBom } from "../../shared/bom";
import { cjkReading } from "../../shared/cjk-bold";
import { factsAsCode } from "../../shared/front-matter";
import { cutHeading, headingWords } from "../../shared/heading-words";

/** The first nonempty H1 near the start of the document, as plain text. Only H1s are read inline. */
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
    for (const block of lexer.blockTokens(read.replace(/\r\n?/g, "\n"))) {
      if (block.type !== "heading" || block.depth !== 1) continue;
      const title = headingWords(lexer, block.text);
      if (title) return title;
    }
  } catch {
    return undefined;
  }
}
