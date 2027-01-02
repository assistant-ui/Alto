// GitHub-flavored Markdown to HTML. Documents can come from links, so raw
// HTML shows as text and only http(s), mailto and #anchor links stay links.
// A remote image would tell its host who read the document and when, so it
// shows as a link unless already inside one. Only data: images show inline.
import { Marked, type Token } from "marked";
import { htmlTooMuch } from "alto-ui/markdown-limits";
import { withoutBom } from "../../shared/bom";
import { cjkAddresses, cjkBold } from "../../shared/cjk-bold";
import { factsAsCode } from "../../shared/front-matter";
import { headingIds } from "../../shared/heading-id";
import { inlineWords } from "../../shared/heading-words";
import { named } from "../../shared/named";

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const titleAttr = (title?: string | null) => (title ? ` title="${escape(named(title))}"` : "");
const imageLabel = (title: string | null, fallback: string) => escape(named(title ?? "").trim() || fallback);

const SAFE_LINK = /^(https?:|mailto:|#)/i;
const DATA_IMAGE = /^data:image\/(png|gif|jpeg|webp);/i;

/** A heading's inline tokens without raw HTML tags or images, which GitHub leaves out of its id. */
const withoutHtmlAndImages = (tokens: Token[]): Token[] =>
  tokens.flatMap((t) =>
    t.type === "html" || t.type === "image"
      ? []
      : "tokens" in t && Array.isArray(t.tokens)
        ? [{ ...t, tokens: withoutHtmlAndImages(t.tokens) }]
        : [t],
  );

/** Undefined for a document that is too much to draw: the page shows its text. A long one is read in a worker. */
export function render(source: string): string | undefined {
  const nextId = headingIds();
  /** An image inside a link can't be a link of its own. */
  let link: { href: string; tokens: Token[]; checked: boolean } | undefined;
  const md = new Marked(cjkBold, cjkAddresses, {
    gfm: true,
    renderer: {
      html({ text }) {
        return escape(text);
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const id = nextId(this.parser.parseInline(withoutHtmlAndImages(tokens)));
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
      link({ href: source, title, tokens, autolink }) {
        const href = autolink ? source : named(source);
        const keep = SAFE_LINK.test(href);
        link = { href: keep ? href : "", tokens, checked: false };
        const inner = this.parser.parseInline(tokens);
        link = undefined;
        if (!keep) return inner;
        const external = !href.startsWith("#");
        return `<a href="${escape(href)}"${titleAttr(title)}${external ? ' target="_blank" rel="noreferrer"' : ""}>${inner}</a>`;
      },
      image({ href: source, title, tokens }) {
        const href = named(source);
        const text = inlineWords(tokens);
        if (DATA_IMAGE.test(href)) {
          return `<img src="${escape(href)}" alt="${escape(text)}"${titleAttr(title)} loading="lazy">`;
        }
        const remote = /^https?:/i.test(href);
        // Supply one label only when the link has no other text, ignoring formatting.
        if (link && (remote || link.href) && !link.checked && !text.trim()) {
          link.checked = true;
          if (!inlineWords(link.tokens).trim()) return imageLabel(title, link.href || "Image");
        }
        if (remote && !link) {
          const label = text.trim() ? escape(text) : imageLabel(title, "Image");
          return `<a href="${escape(href)}"${titleAttr(title)} target="_blank" rel="noreferrer">${label}</a>`;
        }
        return escape(text);
      },
      table(token) {
        // The default table, in a box that scrolls sideways on narrow screens.
        const header = token.header.map((c) => this.tablecell(c)).join("");
        const rows = token.rows.map((r) => `<tr>${r.map((c) => this.tablecell(c)).join("")}</tr>`).join("");
        return `<div class="table"><table><thead><tr>${header}</tr></thead>${rows ? `<tbody>${rows}</tbody>` : ""}</table></div>\n`;
      },
    },
  });
  try {
    const html = md.parse(factsAsCode(withoutBom(source)), { async: false });
    return htmlTooMuch(html) ? undefined : html;
  } catch {
    // marked ran out of stack.
    return undefined;
  }
}
