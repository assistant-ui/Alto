// GitHub-flavored Markdown to HTML. Documents can come from links, so raw
// HTML shows as text and only http(s), mailto and #anchor links stay links.
// A remote image would tell its host who read the document and when, so it
// shows as a link to it; only data: images show inline.
import { Lexer, Marked, type Token, type Tokens } from "marked";
import { htmlTooMuch, isQuick } from "alto-ui/markdown-limits";
import { withoutPictures } from "alto-ui/markdown-pictures";
import { headingIds } from "../../shared/heading-id";
import { cutHeading, headingWords } from "../../shared/heading-words";

const withoutBom = (source: string) => source.replace(/^\uFEFF/, "");

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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
  const md = new Marked({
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
      link({ href, title, tokens }) {
        inLink = true;
        const inner = this.parser.parseInline(tokens);
        inLink = false;
        if (!SAFE_LINK.test(href)) return inner;
        const external = !href.startsWith("#");
        return `<a href="${escape(href)}"${title ? ` title="${escape(title)}"` : ""}${external ? ' target="_blank" rel="noreferrer"' : ""}>${inner}</a>`;
      },
      image({ href, title, text }) {
        if (/^https?:/i.test(href) && !inLink) return `<a href="${escape(href)}" target="_blank" rel="noreferrer">${escape(text || "Image")}</a>`;
        if (!DATA_IMAGE.test(href)) return escape(text);
        return `<img src="${escape(href)}" alt="${escape(text)}"${title ? ` title="${escape(title)}"` : ""} loading="lazy">`;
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
    const html = md.parse(withoutBom(source), { async: false });
    return htmlTooMuch(html) ? undefined : html;
  } catch {
    // marked ran out of stack.
    return undefined;
  }
}

/** The document's title: the first H1 it begins with or soon has, as plain text, if it has one. Only that heading's text is read inline. */
export function titleOf(source: string): string | undefined {
  // Read as the document is typed, on the page: only as much of it as is quick to read.
  const { text } = withoutPictures(withoutBom(source));
  let read = text;
  for (const length of [10_000, 4000, 1000]) {
    if (isQuick(read)) break;
    // To a line's end, or a title would be cut.
    const end = text.lastIndexOf("\n", length) + 1;
    read = end ? text.slice(0, end) : cutHeading(text, length);
  }
  try {
    const lexer = new Lexer({ gfm: true });
    const h1 = lexer.blockTokens(read.replace(/\r\n?/g, "\n")).find((t): t is Tokens.Heading => t.type === "heading" && t.depth === 1);
    const title = h1 && headingWords(lexer, h1.text);
    return title || undefined;
  } catch {
    return undefined;
  }
}
