// A Markdown file as HTML, nothing in it cleaned: only markdown.ts may put it on the page. No page is needed here: a worker
// reads the long ones (markdown-worker.ts).
import { Marked } from "marked";
import { htmlTooMuch, plainTags } from "alto-ui/markdown-limits";

/** The document is more than a page draws. */
export class TooMuch extends Error {}
/** How long its links' addresses may be together. */
const ADDRESSES_MAX = 2 * 1024 * 1024;

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z#0-9]+;/g, "")
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .trim()
    .replace(/\s/g, "-") || "section";

/** Throws where it can't be read: TooMuch, or marked's own as it runs out of stack. */
export function htmlOf(source: string): string {
  /** The ids given so far, and the next suffix to try for each base. */
  const used = new Set<string>();
  const ids = new Map<string, number>();
  /** How long its links' addresses are together: one written once may be used any number of times ([a]: …). */
  let hrefs = 0;
  let tooLong = false;
  const linked = (href: string) => {
    hrefs += href.length;
    if (hrefs > ADDRESSES_MAX) tooLong = true;
    if (tooLong) throw new TooMuch();
    return false as const;
  };
  const md = new Marked({
    gfm: true,
    renderer: {
      html: ({ text }) => plainTags(text),
      link: ({ href }) => linked(href),
      image: ({ href }) => linked(href),
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const base = slug(inner);
        // Every id is taken once: "Plan", "Plan 1", "Plan" are plan, plan-1, plan-2.
        let id = base;
        for (let n = ids.get(base) ?? 1; used.has(id); n++) {
          id = `${base}-${n}`;
          ids.set(base, n + 1);
        }
        used.add(id);
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
    },
  });
  let html = "";
  try {
    html = md.parse(source, { async: false });
  } catch (e) {
    // marked adds words of its own to what is thrown in it.
    if (!tooLong) throw e;
  }
  if (tooLong || htmlTooMuch(html)) throw new TooMuch();
  return html;
}
