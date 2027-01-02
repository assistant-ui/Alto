// GitHub-flavored Markdown to HTML. Documents can come from links, so raw
// HTML shows as text and only http(s), mailto and #anchor links stay links.
// A remote image would tell its host who read the document and when, so it
// shows as a link to it; only data: images show inline.
import { Marked, type Token, type Tokens } from "marked";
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
  /** A link's text is being rendered: an image in it can't be a link of its own. */
  let inLink = false;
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
        inLink = true;
        let inner = this.parser.parseInline(tokens);
        inLink = false;
        if (!SAFE_LINK.test(href)) return inner;
        if (!inner.trim()) {
          const image = tokens.find((t): t is Tokens.Image => t.type === "image");
          if (image) inner = imageLabel(image.title, href);
        }
        const external = !href.startsWith("#");
        return `<a href="${escape(href)}"${titleAttr(title)}${external ? ' target="_blank" rel="noreferrer"' : ""}>${inner}</a>`;
      },
      image({ href: source, title, tokens }) {
        const href = named(source);
        const text = inlineWords(tokens);
        if (/^https?:/i.test(href) && !inLink) {
          const label = text.trim() ? escape(text) : imageLabel(title, "Image");
          return `<a href="${escape(href)}"${titleAttr(title)} target="_blank" rel="noreferrer">${label}</a>`;
        }
        if (!DATA_IMAGE.test(href)) return escape(text);
        return `<img src="${escape(href)}" alt="${escape(text)}"${titleAttr(title)} loading="lazy">`;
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
