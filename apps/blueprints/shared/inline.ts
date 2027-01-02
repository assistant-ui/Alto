// A line's inline Markdown: the page draws each match (src/markdown.tsx), and the list keeps its words (summaryOf).

// Code, bold, italics and links. The marks of a name (`read_blueprint`), a path (`src/**/*.ts`) or an address aren't any:
// no star closes after a space, or opens after a slash where a path goes on or ends (before `.`, `/`, `{`, `-`, a space,
// a comma, a closing bracket or quote), and `**/*.ts` opens no bold. Bold can hold italics, and italics bold. Each part
// stops at the next mark of its kind, so a long line of marks that never close stays quick.
const OPENS = String.raw`(?<!\*|\/(?=\*+(?:[\s.\/{},;?!)\]|>-]|["':](?![\p{L}\p{N}])|$)))`;
export const INLINE = new RegExp(
  [
    "(?<!`)(?<ticks>`+)(?!`)(?<code>.+?)(?<!`)\\k<ticks>(?!`)",
    String.raw`${OPENS}\*\*(?!\s|\*\*|\/[^*\s]*\*(?!\*))(?<strong>(?:[^*\n]|\*(?!\*)|(?<!\s)\*(?=\*\*(?!\*)))+)(?<!\s)\*\*(?!\*)`,
    String.raw`${OPENS}\*(?![\s*])(?<em>(?:[^*\n]|(?<!\*)\*\*(?!\*\*))+)(?<!\s)\*(?!\*)`,
    String.raw`\b_(?<slanted>[^_\s][^_\n]*)_\b`,
    String.raw`\[(?<label>[^[\]\n]+)\]\((?<href>https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)`,
    String.raw`(?<url>https?:\/\/(?:[^()\s<>]|\([^()\s<>]*\))+)`,
  ].join("|"),
  "gu",
);
