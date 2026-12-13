// A README (or any Markdown file) as a page, the way code hosts show one:
// GitHub-flavored Markdown with the HTML people put in READMEs (centered
// logos, <details>, tables). A repository can come from anyone, so the HTML
// goes through an allowlist: no scripts, styles, forms, frames or event
// handlers, and links only to http(s), mailto, anchors and the repository's
// own files. Images in the repository show from it; fenced code is
// highlighted.
import { Marked } from "marked";
import { highlightFence } from "appos-ui/highlight";

interface MarkdownHooks {
  /** The folder the document is in: relative links and images resolve against it. */
  dir: string;
  /** A link to a path in the repository was clicked ("" is its root). */
  open(path: string): void;
  /** An image in the repository, as a URL to show it; undefined when there's none. */
  image(path: string): Promise<string | undefined>;
}

/** Tags kept as they are. Anything else unknown keeps its text and loses the tag. */
const KEEP = new Set(
  "a abbr b bdi bdo blockquote br caption cite code dd del details dfn div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre q rp rt ruby s samp small span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var wbr".split(
    " ",
  ),
);
/** Tags dropped with everything in them. */
const DROP = new Set(
  "script style iframe frame frameset object embed applet form input button textarea select option link meta base svg math template noscript audio video canvas source track portal dialog".split(" "),
);
const ATTRS: Record<string, string[]> = {
  "*": ["align", "title", "id", "dir", "lang"],
  a: ["href", "name"],
  img: ["src", "alt", "width", "height"],
  td: ["colspan", "rowspan", "valign"],
  th: ["colspan", "rowspan", "valign", "scope"],
  ol: ["start", "type", "reversed"],
  li: ["value"],
  details: ["open"],
  code: ["class"],
};
const ID_PREFIX = "md-";

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z#0-9]+;/g, "")
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .trim()
    .replace(/\s/g, "-") || "section";

/** `href` against `dir`, as a path in the repository ("" is its root); undefined when it leaves the repository. */
export function resolvePath(dir: string, href: string): string | undefined {
  const bare = href.split(/[?#]/)[0];
  let text = bare;
  try {
    text = decodeURIComponent(bare);
  } catch {
    /* as written */
  }
  const segs = text.startsWith("/") || !dir ? [] : dir.split("/");
  for (const s of text.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") {
      if (!segs.length) return undefined;
      segs.pop();
    } else segs.push(s);
  }
  return segs.join("/");
}

const EXTERNAL = /^(https?:|mailto:)/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const DATA_IMAGE = /^data:image\/(png|gif|jpeg|webp);/i;

function sanitize(root: ParentNode, hooks: MarkdownHooks) {
  for (const node of [...root.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE) continue;
    if (node.nodeType !== Node.ELEMENT_NODE) {
      node.remove();
      continue;
    }
    const e = node as Element;
    const tag = e.tagName.toLowerCase();
    // A task list's box, as Markdown makes it.
    if (tag === "input" && e.getAttribute("type") === "checkbox") {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.disabled = true;
      box.checked = e.hasAttribute("checked");
      box.className = "task";
      e.replaceWith(box);
      continue;
    }
    if (DROP.has(tag)) {
      e.remove();
      continue;
    }
    if (!KEEP.has(tag)) {
      sanitize(e, hooks);
      e.replaceWith(...e.childNodes);
      continue;
    }
    const allowed = new Set([...ATTRS["*"], ...(ATTRS[tag] ?? [])]);
    for (const a of [...e.attributes]) if (!allowed.has(a.name.toLowerCase())) e.removeAttribute(a.name);
    if (e.id) e.id = ID_PREFIX + e.id;
    if (e.getAttribute("name")) e.setAttribute("name", ID_PREFIX + e.getAttribute("name"));
    if (tag === "code" && e.getAttribute("class") && !/^language-[\w+#.-]+$/.test(e.getAttribute("class")!)) e.removeAttribute("class");
    if (tag === "a") link(e as HTMLAnchorElement, hooks);
    if (tag === "img") image(e as HTMLImageElement, hooks);
    sanitize(e, hooks);
  }
}

function link(a: HTMLAnchorElement, hooks: MarkdownHooks) {
  const href = a.getAttribute("href")?.trim() ?? "";
  if (!href) return a.removeAttribute("href");
  if (href.startsWith("#")) {
    a.setAttribute("href", `#${ID_PREFIX}${href.slice(1)}`);
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const id = ID_PREFIX + decodeURIComponent(href.slice(1));
      a.closest(".markdown")?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start" });
    });
    return;
  }
  if (EXTERNAL.test(href)) {
    a.target = "_blank";
    a.rel = "noreferrer noopener";
    return;
  }
  const path = SCHEME.test(href) || href.startsWith("//") ? undefined : resolvePath(hooks.dir, href);
  if (path === undefined) return a.removeAttribute("href");
  a.setAttribute("href", "#");
  a.title ||= path || "/";
  a.addEventListener("click", (e) => {
    e.preventDefault();
    hooks.open(path);
  });
}

function image(img: HTMLImageElement, hooks: MarkdownHooks) {
  const src = img.getAttribute("src")?.trim() ?? "";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  if (/^https:/i.test(src) || DATA_IMAGE.test(src)) return;
  img.removeAttribute("src");
  const path = !src || SCHEME.test(src) || src.startsWith("//") ? undefined : resolvePath(hooks.dir, src);
  if (!path) return void img.replaceWith(img.alt);
  void hooks.image(path).then((url) => {
    if (!url) return img.replaceWith(img.alt);
    if (url.startsWith("blob:")) img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
    img.src = url;
  });
}

/** Markdown as a sanitized fragment, ready to put in a `.markdown` element. */
export function renderMarkdown(source: string, hooks: MarkdownHooks): DocumentFragment {
  const ids = new Map<string, number>();
  const md = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const base = slug(inner);
        const n = ids.get(base) ?? 0;
        ids.set(base, n + 1);
        return `<h${depth} id="${n ? `${base}-${n}` : base}">${inner}</h${depth}>\n`;
      },
    },
  });
  const template = document.createElement("template");
  // Parsed inert: nothing in a template runs or loads.
  template.innerHTML = md.parse(source, { async: false });
  sanitize(template.content, hooks);
  // Tables scroll sideways on narrow screens.
  for (const t of template.content.querySelectorAll("table")) {
    const wrap = document.createElement("div");
    wrap.className = "table";
    t.replaceWith(wrap);
    wrap.append(t);
  }
  for (const code of template.content.querySelectorAll<HTMLElement>("pre > code[class^='language-']")) {
    const lang = code.className.slice("language-".length);
    const text = code.textContent ?? "";
    void highlightFence(text, lang)
      .then((html) => {
        if (html !== undefined) {
          code.innerHTML = html;
          code.classList.add("hljs");
        }
      })
      .catch(() => {});
  }
  // Into this document: the same nodes, with their click handlers.
  const out = document.createDocumentFragment();
  out.append(...template.content.childNodes);
  return out;
}
