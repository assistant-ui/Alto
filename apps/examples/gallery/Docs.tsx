// The Docs pages, the sidebar's Docs folder after the examples: the Markdown in gallery/docs/, then File format, then
// each subfolder of gallery/docs/ as a folder of its own (docs/01-spec/ is "Spec"). A page is <nn>-<slug>.md: the number
// orders it, the slug is its route (#/what-is-appos), and its first "# " line is its title. A link to another page is to
// its file, relative to this one ([Signing](02-signing.md#keys), [What is appOS](../01-what-is-appos.md)), and a link to
// a heading of this page is #<its id>; a link to a file that is no page fails the build. `<!-- diagram:<name> -->` puts
// gallery/docs/<name>.svg there. A ```dock block is a row of app icons, like the macOS Dock: the words after `dock` are
// its label, each line an app, its icon gallery/icons/apps/<name in kebab case>.svg (or .png, .webp), or a lettermark
// when there's none. A heading's route is #/<slug>/<its id>.
import { Marked } from "marked";
import { useEffect, type ComponentType } from "react";
import { examples } from "./examples.ts";
import FileFormat, { FILE_FORMAT } from "./FileFormat.tsx";

export interface DocPage {
  slug: string;
  title: string;
  /** Its folder under Docs in the sidebar ("Spec"), or none for a page directly in Docs. */
  group?: string;
  /** `section`: the id of the heading the route names, scrolled to. */
  Page: ComponentType<{ section?: string }>;
}

/** The sidebar's folder for the Docs pages, and the picker's group. */
export const DOCS_AREA = "Docs";

const sources = import.meta.glob<string>("./docs/**/*.md", { query: "?raw", import: "default", eager: true });
const diagrams = import.meta.glob<string>("./docs/*.svg", { query: "?raw", import: "default", eager: true });
const icons = import.meta.glob<string>("./icons/apps/*", { query: "?url", import: "default", eager: true });

const PAGE_FILE = /^(?:([\w-]+)\/)?\d+-([\w-]+)\.md$/;
const LINK = /^((?:\.\.\/)?(?:[\w-]+\/)?\d+-[\w-]+\.md)(?:#([\w-]+))?$/;

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A heading's id: its text, lowercased, with runs of anything else as one hyphen. */
const headingId = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z#0-9]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** An app's icon: `VS Code` is icons/apps/vs-code.svg (or .png, .webp). */
function appIcon(name: string): string | undefined {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return ["svg", "png", "webp"].map((ext) => icons[`./icons/apps/${base}.${ext}`]).find(Boolean);
}

/** A ```dock block. On a phone it wraps into even rows of at most 5: 6 apps are 3 + 3, 9 are 5 + 4. */
function dock(label: string, text: string): string {
  const apps = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const cols = Math.ceil(apps.length / Math.ceil(apps.length / 5));
  const items = apps.map((name) => {
    const src = appIcon(name);
    const tile = src
      ? `<img src="${escape(src)}" alt="" draggable="false">`
      : `<span class="dock-letter" aria-hidden="true">${escape(name.charAt(0).toUpperCase())}</span>`;
    return `<li>${tile}<span>${escape(name)}</span></li>`;
  });
  return (
    `<figure class="dock">` +
    (label ? `<figcaption>${escape(label)}</figcaption>` : "") +
    `<ul style="--cols:${cols}">${items.join("")}</ul></figure>\n`
  );
}

/** A path in docs/ ("01-spec/02-signing.md") from a link in the page at `file`. */
function resolvePath(file: string, href: string): string {
  const parts = [...file.split("/").slice(0, -1), ...href.split("/")];
  const out: string[] = [];
  for (const p of parts) p === ".." ? out.pop() : out.push(p);
  return out.join("/");
}

/** One Markdown page's HTML. `slugs`: each page's docs/ path to its slug. Code blocks are plain, but for ```dock. */
export function render(source: string, slugs: ReadonlyMap<string, string>, file: string): string {
  const self = slugs.get(file)!;
  const md = new Marked({
    gfm: true,
    walkTokens(token) {
      if (token.type !== "link" || /^[a-z]+:/.test(token.href)) return;
      if (token.href.startsWith("#") && !token.href.startsWith("#/")) {
        token.href = `#/${self}/${token.href.slice(1)}`;
        return;
      }
      if (!token.href.includes(".md")) return;
      const m = LINK.exec(token.href);
      const slug = m && slugs.get(resolvePath(file, m[1]));
      if (!slug) throw new Error(`docs: ${file} links to ${token.href}, which is no page`);
      token.href = `#/${slug}${m[2] ? `/${m[2]}` : ""}`;
    },
    renderer: {
      code({ text, lang }) {
        const m = /^dock(?:\s+(.*))?$/.exec(lang?.trim() ?? "");
        if (m) return dock(m[1]?.trim() ?? "", text);
        return `<pre class="doc-code"><code>${escape(text)}</code></pre>\n`;
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        return depth === 1 ? `<h1>${inner}</h1>\n` : `<h${depth} id="${headingId(inner)}">${inner}</h${depth}>\n`;
      },
    },
  });
  return (md.parse(source) as string)
    .replace(/<table>/g, '<div class="doc-table"><table>')
    .replace(/<\/table>/g, "</table></div>")
    .replace(/<!-- diagram:([\w-]+) -->/g, (_, name: string) => {
    const svg = diagrams[`./docs/${name}.svg`];
    if (!svg) throw new Error(`docs: ${file} has no diagram ${name}`);
    return `<figure class="diagram">${svg}</figure>`;
  });
}

/** Scrolls to the heading the route names, once the page is drawn. */
function useSection(section?: string) {
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView();
  }, [section]);
}

/** A folder's title: "01-spec" → "Spec". The number orders the folders. */
const groupTitle = (folder: string) => {
  const name = folder.replace(/^\d+-/, "").replace(/-/g, " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
};

function markdownPages(): { top: DocPage[]; grouped: DocPage[] } {
  const files = Object.keys(sources)
    .map((path) => path.slice("./docs/".length))
    .sort((a, b) => Number(a.includes("/")) - Number(b.includes("/")) || a.localeCompare(b));
  const slugs = new Map(
    files.map((f) => {
      const m = PAGE_FILE.exec(f);
      if (!m) throw new Error(`docs: ${f} is not named [<folder>/]<nn>-<slug>.md`);
      return [f, m[2]] as const;
    }),
  );
  const pages = files.map((f): DocPage => {
    const source = sources[`./docs/${f}`];
    const title = /^# (.+)$/m.exec(source)?.[1];
    if (!title) throw new Error(`docs: ${f} has no "# " title`);
    const html = render(source, slugs, f);
    const folder = PAGE_FILE.exec(f)![1];
    return {
      slug: slugs.get(f)!,
      title,
      group: folder && groupTitle(folder),
      Page: ({ section }) => {
        useSection(section);
        return <article className="doc" dangerouslySetInnerHTML={{ __html: html }} />;
      },
    };
  });
  return { top: pages.filter((p) => !p.group), grouped: pages.filter((p) => p.group) };
}

const { top, grouped } = markdownPages();
export const DOCS: DocPage[] = [...top, { ...FILE_FORMAT, Page: FileFormat }, ...grouped];

// A route names one page: no two Docs pages, or a page and an example, share a slug.
const taken = new Set<string>(examples.map((e) => e.slug));
for (const d of DOCS) {
  if (taken.has(d.slug)) throw new Error(`docs: two pages have the slug ${d.slug}`);
  taken.add(d.slug);
}
