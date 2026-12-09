// appOS's public docs site: plain static HTML, no docs framework, no client JavaScript.
// Pages are the Markdown files in site/content/, by the Docs app's rules (apps/docs/vite.config.ts):
// a numbered folder is a sidebar section, the numbers only order it, and the first `# ` heading is
// the page's title. content/01-philosophy/02-web-apps-as-files.md is /philosophy/web-apps-as-files/.
// Link pages relative to the file, as [Embed](../02-build/01-embed-an-app.md); a link to a missing
// page fails the build. `<!-- diagram:<name> -->` inlines site/diagrams/<name>.svg.
//
//   pnpm site:build   writes site/dist/
//   pnpm site:dev     serves it on http://127.0.0.1:10073, built again on every request
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import hljs from "highlight.js";
import { Marked } from "marked";
import { groupTitle, slugOf } from "../apps/docs/vite.config.ts";

const root = import.meta.dirname;
const contentDir = resolve(root, "content");

interface Page {
  file: string;
  slug: string;
  section: string;
  title: string;
  html: string;
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const headingId = (html: string) =>
  html
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function diagram(name: string): string {
  return `<figure class="diagram">${readFileSync(resolve(root, "diagrams", `${name}.svg`), "utf8")}</figure>`;
}

function renderPage(file: string, source: string, slugs: Set<string>): Page {
  const dir = posix.dirname(file);
  let title = "";
  const md = new Marked({
    gfm: true,
    walkTokens(token) {
      if (token.type !== "link") return;
      const m = /^((?:\.{1,2}\/)*(?:[\w-]+\/)*[\w-]+\.md)(#[\w-]+)?$/.exec(token.href);
      if (!m) return;
      const slug = slugOf(posix.normalize(posix.join(dir, m[1])));
      if (!slugs.has(slug)) throw new Error(`site: ${file} links to ${token.href}, which is no page`);
      token.href = `/${slug}/${m[2] ?? ""}`;
    },
    renderer: {
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        if (depth === 1) {
          title = text;
          return `<h1>${inner}</h1>`;
        }
        const id = headingId(inner);
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${depth}>`;
      },
      code({ text, lang }) {
        const language = lang && hljs.getLanguage(lang) ? lang : undefined;
        const body = language ? hljs.highlight(text, { language }).value : escape(text);
        return `<pre><code class="hljs${language ? ` language-${language}` : ""}">${body}</code></pre>`;
      },
      link({ href, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const external = /^https?:/.test(href);
        return `<a href="${escape(href)}"${external ? ' rel="noreferrer"' : ""}>${inner}</a>`;
      },
    },
  });
  const html = (md.parse(source) as string).replace(/<!-- diagram:([\w-]+) -->/g, (_, name: string) => diagram(name));
  if (!title) throw new Error(`site: ${file} has no # title`);
  return { file, slug: slugOf(file), section: groupTitle(dir), title, html };
}

/** Every page in sidebar order: each numbered folder of content/ is a section, its Markdown files its pages. */
export function loadPages(): Page[] {
  const files: string[] = [];
  for (const folder of readdirSync(contentDir).sort()) {
    for (const f of readdirSync(resolve(contentDir, folder)).sort()) if (f.endsWith(".md")) files.push(`${folder}/${f}`);
  }
  const slugs = new Set(files.map(slugOf));
  return files.map((f) => renderPage(f, readFileSync(resolve(contentDir, f), "utf8"), slugs));
}

function layout(page: Page, pages: Page[]): string {
  const sections = [...new Set(pages.map((p) => p.section))];
  const nav = sections
    .map((s) => {
      const links = pages
        .filter((p) => p.section === s)
        .map((p) => `<li><a href="/${p.slug}/"${p === page ? ' aria-current="page"' : ""}>${escape(p.title)}</a></li>`)
        .join("");
      return `<h2>${escape(s)}</h2><ul>${links}</ul>`;
    })
    .join("");
  const i = pages.indexOf(page);
  const prev = pages[i - 1];
  const next = pages[i + 1];
  const pager =
    (prev ? `<a class="prev" href="/${prev.slug}/">${escape(prev.title)}</a>` : "<span></span>") +
    (next ? `<a class="next" href="/${next.slug}/">${escape(next.title)}</a>` : "<span></span>");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(page.title)} · appOS</title>
<link rel="canonical" href="/${page.slug}/">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header><a class="home" href="/">appOS</a></header>
<div class="layout">
<nav>${nav}</nav>
<main><article>${page.html}</article><footer class="pager">${pager}</footer></main>
</div>
</body>
</html>
`;
}

/** The whole site: path → file. `/` is the first page. */
export function buildSite(): Map<string, string> {
  const pages = loadPages();
  const out = new Map<string, string>();
  for (const page of pages) out.set(`/${page.slug}/index.html`, layout(page, pages));
  out.set("/index.html", layout(pages[0], pages));
  out.set("/style.css", readFileSync(resolve(root, "style.css"), "utf8"));
  return out;
}

if (import.meta.main) {
  const started = performance.now();
  const dist = resolve(root, "dist");
  rmSync(dist, { recursive: true, force: true });
  const site = buildSite();
  for (const [path, body] of site) {
    const target = resolve(dist, `.${path}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
  console.log(`site: ${site.size} files in site/dist (${Math.round(performance.now() - started)} ms)`);
}
