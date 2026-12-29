// The gallery's docs: how its pages are found among their files and made into HTML. Concepts are gallery/docs/ and API
// Reference gallery/api/, each page [<nn>-<folder>/]<nn>-<slug>.md: the numbers order folders and pages, the slug is
// its route (#/<slug>), its folder its group in the sidebar, and its first "# " line its title. Relative links between
// pages ([Boot](02-frame-protocol-boot.md#ready)) and heading links (#<id>) become routes (#/<slug>[/<id>]); a broken
// .md link fails the build. Headings get ids (doc-names.ts headingId). `<!-- diagram:<name> -->` puts gallery/docs/
// <name>.svg there, and a ```dock block is a row of app icons from gallery/icons/apps/.
//
// The gallery owns this: its page (docs.tsx) and Explore's docs (workers/dashboard/explore/guides.ts) both call it,
// with the files' text and their diagrams and icons. Plain: no import.meta.glob, so Node runs it too.
import { Marked } from "marked";
import { PAGE_FILE, breakableCode, docTitle, headingId } from "./doc-names.ts";

/** Assets come from the build that displays the page, either the gallery or the website. */
export interface DocAssets {
  diagram: (name: string) => string | undefined;
  icon: (name: string) => string | undefined;
  screen: (name: string) => { src: string; width?: number; height?: number } | undefined;
}

/** A page of one section, as HTML: `file` is its path under the section's folder. */
export interface DocHtml {
  slug: string;
  title: string;
  group?: string;
  file: string;
  html: string;
}

const LINK = /^((?:\.\.\/)?(?:[\w-]+\/)?\d+-[\w-]+\.md)(?:#([\w-]+))?$/;
const ACRONYMS: Record<string, string> = { ai: "AI", api: "API", sdk: "SDK", cli: "CLI" };

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An app's icon file name: `VS Code` is vs-code (.svg, .png or .webp in icons/apps/). */
export const iconName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** A ```dock block. On a phone it wraps into even rows of at most 5: 6 apps are 3 + 3, 9 are 5 + 4. */
function dock(label: string, text: string, assets: DocAssets): string {
  const apps = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const cols = Math.ceil(apps.length / Math.ceil(apps.length / 5));
  const items = apps.map((name) => {
    const src = assets.icon(name);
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

/** A path relative to `file` inside its docs root. */
function resolvePath(file: string, href: string): string {
  const parts = [...file.split("/").slice(0, -1), ...href.split("/")];
  const out: string[] = [];
  for (const p of parts) p === ".." ? out.pop() : out.push(p);
  return out.join("/");
}

/** Resolve the same links for the gallery, the website and its Markdown downloads. */
export function docLink(href: string, slugs: ReadonlyMap<string, string>, file: string): string {
  if (/^[a-z]+:/.test(href) || href.startsWith("#/")) return href;
  if (href.startsWith("#")) return `#/${slugs.get(file)}/${href.slice(1)}`;
  if (!href.includes(".md")) return href;
  const m = LINK.exec(href);
  const slug = m && slugs.get(resolvePath(file, m[1]));
  if (!slug) throw new Error(`docs: ${file} links to ${href}, which is no page`);
  return `#/${slug}${m[2] ? `/${m[2]}` : ""}`;
}

/** One Markdown page's HTML. `slugs`: each page's path to its slug. */
export function render(source: string, slugs: ReadonlyMap<string, string>, file: string, assets: DocAssets): string {
  const md = new Marked({
    gfm: true,
    walkTokens(token) {
      if (token.type === "link") token.href = docLink(token.href, slugs, file);
    },
    renderer: {
      image({ href, text }) {
        const path = resolvePath(file, href);
        const name = /^screens\/([\w-]+\.png)$/.exec(path)?.[1];
        if (!name) return false;
        const screen = assets.screen(name);
        if (!screen) throw new Error(`docs: ${file} has no screenshot ${name}`);
        const size = screen.width && screen.height ? ` width="${screen.width}" height="${screen.height}"` : "";
        const tour = /^(home|library|route|chat|desk|walk|skill)\.png$/.exec(name)?.[1];
        let guide = "";
        if (tour) {
          // Resolve at build time. The same pictures have different URLs in the bundled gallery.
          const extra: Record<string, string[]> = {
            route: ["new-file", "rename", "library"],
            library: ["location"],
            skill: ["skill-save"],
            walk: ["walk-folder", "walk-files", "walk-invite"],
          };
          const views = [tour, ...(extra[tour] ?? [])];
          guide = ` data-tour="${tour}"`;
          for (const view of views) {
            const desktop = view === tour ? screen : assets.screen(`${view}.png`);
            const phone = assets.screen(`${view}-phone.png`);
            if (!desktop || !phone) throw new Error(`docs: missing screenshot for ${view}`);
            guide += ` data-${view}="${escape(desktop.src)}" data-${view}-phone="${escape(phone.src)}"`;
          }
        }
        return `<img class="doc-screen" src="${escape(screen.src)}" alt="${escape(text)}"${size}${guide} loading="lazy" decoding="async">`;
      },
      code({ text, lang }) {
        const m = /^dock(?:\s+(.*))?$/.exec(lang?.trim() ?? "");
        if (m) return dock(m[1]?.trim() ?? "", text, assets);
        return `<pre class="doc-code" data-language="${escape(lang ?? "")}"><code>${escape(text)}</code></pre>\n`;
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        return depth === 1 ? `<h1>${inner}</h1>\n` : `<h${depth} id="${headingId(inner)}">${inner}</h${depth}>\n`;
      },
    },
  });
  return breakableCode(md.parse(source) as string)
    .replace(/<!-- bundle -->/g, '<div data-bundle-example><p>With JavaScript on, you can inspect the counter’s files and byte ranges here. You can also <a href="#/pack">pack the example yourself</a>.</p></div>')
    // Keep the example as an ordinary table in the static page and the Markdown download.
    .replace(/(?:<!-- (update|arrivals|report)-example -->\s*)?<table>/g, (_, example) =>
      example ? `<div class="doc-table" data-example="${example}"><table>` : '<div class="doc-table"><table>',
    )
    .replace(/<\/table>/g, "</table></div>")
    .replace(/<!-- diagram:([\w-]+) -->/g, (_, name: string) => {
      const svg = assets.diagram(name);
      if (!svg) throw new Error(`docs: ${file} has no diagram ${name}`);
      return `<figure class="diagram">${svg}</figure>`;
    });
}

export { apiPagePath } from "./doc-names.ts";

/** A folder's title: "02-essays" → "Essays", "01-frame-protocol" → "Frame Protocol". */
export const groupTitle = (folder: string) =>
  folder
    .replace(/^\d+-/, "")
    .split("-")
    .map((w) => ACRONYMS[w] ?? w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

export function docPages(sources: Record<string, string>, assets: DocAssets): { top: DocHtml[]; grouped: DocHtml[] } {
  return mapPages(sources, (text, slugs, file) => ({ title: docTitle(text, file), html: render(text, slugs, file, assets) }));
}

/** Index all routes first. Explore builds every page at once. The gallery loads one article at a time. */
export function mapPages<S, T extends { title: string }>(
  sources: Record<string, S>,
  content: (source: S, slugs: ReadonlyMap<string, string>, file: string) => T,
) {
  const files = Object.keys(sources).sort((a, b) => Number(a.includes("/")) - Number(b.includes("/")) || a.localeCompare(b));
  const slugs = new Map(
    files.map((f) => {
      const m = PAGE_FILE.exec(f);
      if (!m) throw new Error(`docs: ${f} is not named [<folder>/]<nn>-<slug>.md`);
      return [f, m[2]] as const;
    }),
  );
  const pages = files.map((file) => {
    const folder = PAGE_FILE.exec(file)![1];
    return { file, slug: slugs.get(file)!, group: folder && groupTitle(folder), ...content(sources[file], slugs, file) };
  });
  return { top: pages.filter((p) => !p.group), grouped: pages.filter((p) => p.group) };
}

/** The reading order is independent of file paths so a page can move without breaking inbound links. */
const SECTIONS = [
  ["use", "Start here", "what-is-alto", "first-board", "sign-in", "home"],
  ["use", "Files and sharing", "files-and-drafts", "project-folder", "sharing", "open-a-link", "upload", "copies-and-trash"],
  ["use", "App guides", "apps", "send-an-app", "stickies", "canvas-board", "pages-comments", "frame-export", "slides-deck", "sheets-budget", "community"],
  ["use", "AI and agents", "ask-alto", "make-an-app", "ai-and-voice", "connect-an-agent", "agents"],
  ["use", "Accounts and devices", "accounts", "devices", "app-permissions"],
  ["use", "Help and privacy", "developer-preview", "troubleshooting", "your-data"],
  ["build", "Start building", "build-an-app", "web-apps-as-files", "build-in-alto", "local-development", "build-with-agents"],
  ["build", "App development", "manifest", "sdk", "nextjs-app", "fork-an-app"],
  ["build", "Files and collaboration", "backends", "live-files", "statewire", "move-a-file", "mcp"],
  ["build", "AI and integrations", "ai-and-permissions", "agent-integration", "agent-results", "connections"],
  ["build", "Tools and releases", "cli", "debug-an-app", "publish-an-app", "distribute", "release-channels"],
  ["build", "Embed in a website", "embed-an-app", "embed-options", "provide-ai"],
] as const;

export function guides<T extends Omit<DocHtml, "html">>(pages: { top: T[]; grouped: T[] }) {
  const remaining = new Map<string, T>();
  for (const page of [...pages.top, ...pages.grouped]) {
    if (page.file.startsWith("02-essays/")) continue; // Gallery-only working notes
    if (remaining.has(page.slug)) throw new Error(`docs: duplicate guide ${page.slug}`);
    remaining.set(page.slug, page);
  }
  const sections = SECTIONS.flatMap(([category, group, ...slugs]) =>
    slugs.map((slug) => {
      const page = remaining.get(slug);
      if (!page) throw new Error(`docs: missing or repeated guide ${slug} in ${group}`);
      remaining.delete(slug);
      return { ...page, group, category };
    }),
  );
  if (remaining.size) throw new Error(`docs: add ${[...remaining.keys()].join(", ")} to a section`);
  return sections;
}

/** An example's README: its title (its first line, a "# " heading) and the rest up to its first "## " section (Notes, for its readers). */
export function readme(text: string): { title: string; body: string } {
  const [first, ...rest] = text.split("\n");
  const end = rest.findIndex((l) => l.startsWith("## "));
  return { title: first.replace(/^#\s*/, ""), body: (end < 0 ? rest : rest.slice(0, end)).join("\n").trim() };
}
