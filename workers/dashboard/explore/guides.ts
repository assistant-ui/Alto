// The guides for the explore page, as the module "virtual:docs": the Markdown pages directly in the examples gallery's
// docs folder (apps/examples/gallery/docs/<nn>-<slug>.md, not its Spec or essays), made into HTML when the page is
// built. The gallery is an app, for members; these three are written for anyone. Each is { slug, title, summary (its
// first paragraph), minutes (to read, at 220 words a minute), html (without its title) }.
// `<!-- diagram:<name> -->` is that folder's <name>.svg, as in the gallery. A link to another of these guides opens it
// (data-doc), a link to the web opens a new tab, and a link to a page this site doesn't show is left as its words.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Marked } from "marked";
import type { Plugin } from "vite";

const folder = join(import.meta.dirname, "../../../apps/examples/gallery/docs");
const ID = "virtual:docs";
const PAGE = /^\d+-([\w-]+)\.md$/;

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function pages() {
  const files = readdirSync(folder).filter((f) => PAGE.test(f)).sort();
  const slugs = new Map(files.map((f) => [f, PAGE.exec(f)![1]!]));
  const marked = new Marked({
    renderer: {
      link({ href, tokens }) {
        const text = this.parser.parseInline(tokens);
        const slug = slugs.get(href);
        if (slug) return `<a href="#${slug}" data-doc="${slug}">${text}</a>`;
        return /^https:\/\//.test(href) ? `<a href="${escape(href)}" target="_blank" rel="noopener">${text}</a>` : text;
      },
    },
  });
  return files.map((file) => {
    const source = readFileSync(join(folder, file), "utf8");
    const title = /^# (.+)$/m.exec(source)?.[1];
    if (!title) throw new Error(`docs: ${file} has no title`);
    const body = source.replace(/^# .+$/m, "");
    const html = (marked.parse(body, { async: false }) as string).replace(/<!-- diagram:([\w-]+) -->/g, (_, name: string) => `<figure class="ex-prose-diagram">${readFileSync(join(folder, `${name}.svg`), "utf8")}</figure>`);
    const summary = plain(/<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "");
    return { slug: slugs.get(file)!, title, summary, minutes: Math.max(1, Math.round(plain(html).split(/\s+/).length / 220)), html };
  });
}

export function docs(): Plugin {
  return {
    name: "appos-explore-docs",
    resolveId: (id) => (id === ID ? "\0" + ID : undefined),
    load(id) {
      if (id !== "\0" + ID) return;
      this.addWatchFile(folder);
      return `export default ${JSON.stringify(pages())};\n`;
    },
  };
}
