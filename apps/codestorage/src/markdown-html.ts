// A Markdown file as HTML, nothing in it cleaned: only markdown.ts may put it on the page. No page is needed here: a worker
// reads the long ones (markdown-worker.ts).
import { Marked } from "marked";
import { htmlTooMuch, plainTags } from "alto-ui/markdown-limits";
import { cjkBold } from "../../shared/cjk-bold";
import { factsAsCode } from "../../shared/front-matter";
import { headingIds } from "../../shared/heading-id";

/** The document is more than a page draws. */
export class TooMuch extends Error {}
/** How long its links' addresses may be together. */
const ADDRESSES_MAX = 2 * 1024 * 1024;

/** Throws where it can't be read: TooMuch, or marked's own as it runs out of stack. */
export function htmlOf(source: string): string {
  const nextId = headingIds();
  /** How long its links' addresses are together: one written once may be used any number of times ([a]: …). */
  let hrefs = 0;
  let tooLong = false;
  const linked = (href: string) => {
    hrefs += href.length;
    if (hrefs > ADDRESSES_MAX) tooLong = true;
    if (tooLong) throw new TooMuch();
    return false as const;
  };
  const md = new Marked(cjkBold, {
    gfm: true,
    renderer: {
      html: ({ text }) => plainTags(text),
      link: ({ href }) => linked(href),
      image: ({ href }) => linked(href),
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        return `<h${depth} id="${nextId(inner)}">${inner}</h${depth}>\n`;
      },
    },
  });
  let html = "";
  try {
    html = md.parse(factsAsCode(source), { async: false });
  } catch (e) {
    // marked adds words of its own to what is thrown in it.
    if (!tooLong) throw e;
  }
  if (tooLong || htmlTooMuch(html)) throw new TooMuch();
  return html;
}
