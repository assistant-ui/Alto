// A summary's Markdown as its parts, nothing in them cleaned: only markdown.tsx may put them on the page. No page is needed
// here: a worker reads the long ones (markdown-worker.ts).
import { htmlTooMuch, plainTags } from "alto-ui/markdown-limits";
import { Marked, type Token, type TokensList } from "marked";
import { cjkBold } from "../../../../shared/cjk-bold";
import { isReviewBlockLang, type ReviewBlockLang } from "../../src/review-blocks";

export type Part = { kind: "md"; html: string } | { kind: "block"; lang: ReviewBlockLang; body: string };

const md = new Marked(cjkBold, { gfm: true });

/** How long the HTML of all a text's parts may be together: an address written once is copied for each link to it. */
const PAGE_MAX = 2 * 1024 * 1024;

/** Its HTML, and its ```nomos-api-diff blocks; throws where it is more than a page draws. */
export function partsOf(text: string): Part[] {
  const tokens = md.lexer(text);
  const out: ({ kind: "md"; tokens: Token[] } | Extract<Part, { kind: "block" }>)[] = [];
  for (const t of tokens) {
    if (t.type === "code" && isReviewBlockLang(t.lang ?? "")) out.push({ kind: "block", lang: t.lang as ReviewBlockLang, body: t.text });
    else {
      const last = out.at(-1);
      if (last?.kind === "md") last.tokens.push(t);
      else out.push({ kind: "md", tokens: [t] });
    }
  }
  let left = PAGE_MAX;
  return out.map((p) => {
    if (p.kind === "block") return p;
    const html = md.parser(Object.assign(p.tokens, { links: tokens.links }) as TokensList);
    if (htmlTooMuch(html) || (left -= html.length) < 0) throw new Error("Too much Markdown to draw.");
    return { kind: "md", html: plainTags(html) };
  });
}
