// The docs for the explore page, as the module "virtual:docs": the examples gallery's own three sections (apps/examples,
// gallery/Docs.tsx), made into HTML when the page is built.
//   concepts  the Markdown pages directly in gallery/docs (<nn>-<slug>.md, not its essays)
//   api       gallery/api: its pages and its folders' pages ([<nn>-<folder>/]<nn>-<slug>.md), without the Sources line
//             each opens with (the repository's files, for whoever checks the page against them)
//   examples  each example's README.md (examples/<nn>-<area>/<nn>-<slug>/), up to its Notes (how the example was made)
// Each is { slug, category, group (an api page's folder or an example's area, as a title), title, summary (its first
// paragraph), minutes (to read, at 220 words a minute), html (without its title) }. The gallery keeps slugs apart.
// How the gallery's pages are found and made into HTML is the gallery's (gallery/doc-pages.ts): this calls it with the
// files, and changes only the links this site follows (pages() below). Don't rebuild any of it here.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { Plugin } from "vite";
import { writeWords } from "./words.ts";
import { docPages, iconName, readme, render, type DocAssets, type DocHtml } from "../../../apps/examples/gallery/doc-pages.ts";

const gallery = join(import.meta.dirname, "../../../apps/examples/gallery");
const examples = join(gallery, "../examples");
const ID = "virtual:docs";
const NUMBERED = /^\d+-([\w-]+)$/;
const CONTRACT = join(import.meta.dirname, "../../../packages/cli/docs/contract.md");

const escape = (s: string) => s.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
/** The numbered names in a folder, in order. */
const numbered = (folder: string, name: RegExp) => readdirSync(folder).filter((f) => name.test(f)).sort();

/** Every Markdown file under `root`, by its path there, with its text. */
function markdownIn(root: string, read: (file: string) => string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".md")) out[relative(root, path)] = read(path);
    }
  };
  walk(root);
  return out;
}

/** The gallery's diagrams, and its app icons as data: URLs (this site doesn't serve the gallery's files). */
const assets: DocAssets = {
  diagram: (name) => {
    const file = join(gallery, "docs", `${name}.svg`);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  },
  icon: (name) => {
    const type = { svg: "image/svg+xml", png: "image/png", webp: "image/webp" } as const;
    for (const ext of ["svg", "png", "webp"] as const) {
      const file = join(gallery, "icons/apps", `${iconName(name)}.${ext}`);
      if (existsSync(file)) return `data:${type[ext]};base64,${readFileSync(file).toString("base64")}`;
    }
    return undefined;
  },
};

type Page = { slug: string; category: "concepts" | "api" | "examples"; group?: string; title: string; html: string; /** Its Markdown, for agents (llms.txt). */ text: string };

/**
 * The pages, as the gallery makes them (doc-pages.ts), and only the links this site follows changed: one to another of
 * these pages (the gallery's #/<slug>) opens it here (data-doc), one to a heading of the same page goes to it, one to
 * the web opens a new tab, and one to anything else (a file of an example's code) is left as its words.
 */
function pages(read: (file: string) => string): Page[] {
  const concepts = markdownIn(join(gallery, "docs"), read);
  const page = (category: Page["category"]) => (p: DocHtml): Page => ({ slug: p.slug, category, ...(p.group && { group: p.group }), title: p.title, html: p.html, text: concepts[p.file]! });
  const specSource = `# Web Sandbox\n\n${read(join(gallery, "api", "web-sandbox.md"))}`;
  const specPage: Page = {
    slug: "spec",
    category: "api",
    title: "Web Sandbox",
    html: render(specSource, new Map([["web-sandbox.md", "spec"]]), "web-sandbox.md", assets),
    text: specSource,
  };
  const all: Page[] = [
    ...docPages(concepts, assets).top.map(page("concepts")),
    specPage,
    ...numbered(examples, NUMBERED).flatMap((area) => {
      const group = readme(read(join(examples, area, "README.md"))).title;
      return numbered(join(examples, area), NUMBERED)
        .filter((example) => existsSync(join(examples, area, example, "README.md")))
        .map((example): Page => {
          const slug = NUMBERED.exec(example)![1]!;
          const { title, body } = readme(read(join(examples, area, example, "README.md")));
          return { slug, category: "examples", group, title, html: render(body, new Map([["README.md", slug]]), "README.md", assets), text: `# ${title}\n\n${body}\n` };
        });
    }),
  ];
  const here = new Set(all.map((p) => p.slug));
  return all.map((p) => ({
    ...p,
    html: p.html.replace(/^<h1>[\s\S]*?<\/h1>\n?/, "").replace(/<a href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (whole, href: string, rest: string, text: string) => {
      const route = /^#\/([\w-]+)(?:\/([\w-]+))?$/.exec(href);
      if (route) {
        if (route[1] === p.slug) return route[2] ? `<a href="#${route[2]}"${rest}>${text}</a>` : text;
        return here.has(route[1]) ? `<a href="/docs/${route[1]}${route[2] ? `#${route[2]}` : ""}" data-doc${rest}>${text}</a>` : text;
      }
      return /^https:\/\//.test(href) ? `<a href="${href}"${rest} target="_blank" rel="noopener">${text}</a>` : text;
    }),
  }));
}

/** Where the docs are for people and agents: the site's own address, as llms.txt names it. */
const SITE = "https://alto-os.com";

/**
 * A page's Markdown with the links pages() keeps for its HTML: one to another of these pages is the address of that
 * page's Markdown, one to a heading or the web stays, and any other (a file of an example's code) is left as its words.
 */
function markdown(p: Page, here: Set<string>): string {
  return p.text.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, image: string, text: string, href: string) => {
    if (image || /^(?:https:\/\/|#)/.test(href)) return whole;
    const page = /^(?:\.\.\/)?(?:[\w-]+\/)?\d+-([\w-]+)\.md(#[\w-]+)?$/.exec(href);
    return page && here.has(page[1]!) ? `[${text}](${SITE}/explore/docs/${page[1]}.md${page[2] ?? ""})` : text;
  });
}

/**
 * /llms.txt (served at the root by worker.ts): what Alto is, how an agent gets to a person's files, and every page of the
 * docs as Markdown at /explore/docs/<slug>.md. People read the same pages at /docs/<slug>.
 */
function llms(all: Page[]): string {
  const line = (p: Page) => `- [${p.group ? `${p.group}: ${p.title}` : p.title}](${SITE}/explore/docs/${p.slug}.md)`;
  const section = (name: string, category: Page["category"]) => [`## ${name}`, "", ...all.filter((p) => p.category === category).map(line), ""];
  return [
    "# Alto",
    "",
    "> Alto is an operating system on top of web app bundles: an app is a signed file, not a server, and people's data lives in files on hosts they choose. It runs at https://alto-os.com.",
    "",
    "## Start here",
    "",
    `An agent can use a file whose app serves MCP: connect an MCP client to the file's address plus \`/mcp\` and sign in with OAuth ([What is Alto](${SITE}/explore/docs/what-is-alto.md) says more).`,
    "",
    // True before it is out and after: the page offers it from then on by itself (src/lib/mac-app.ts).
    `Alto for Mac runs coding agents (Claude Code or Codex) on a person's Mac, with the Alto files they add as its tools. Once it is out, Alto's Agents page, ${SITE}/agents, has it and the steps (the download alone: ${SITE}/desktop/Alto-mac.zip, 404 until then).`,
    "",
    ...section("Docs", "concepts"),
    ...section("Reference", "api"),
    ...section("Examples", "examples"),
    "## Boards",
    "",
    `- [A board's HTTP routes](${SITE}/explore/docs/board-contract.md): for an agent without a shell`,
    "",
  ].join("\n");
}

/** A page as the module gives it: without its Markdown, and with its first paragraph and how long it takes. */
type Listed = Omit<Page, "text"> & { summary: string; minutes: number };

/** The docs' list, as words (words.ts): each section's pages, as links. */
const listed = (all: Listed[]) =>
  `<article class="ex-prose"><h1>Docs</h1>${[["Concepts", "concepts"], ["API reference", "api"], ["Examples", "examples"]].map(([name, category]) => `<h2>${name}</h2><ul>${all.filter((p) => p.category === category).map((p) => `<li><a href="/docs/${p.slug}">${p.group ? `${p.group}: ` : ""}${p.title}</a>${p.summary ? `: ${escape(p.summary)}` : ""}</li>`).join("")}</ul>`).join("")}</article>`;

/** `files`: also each page with its words in it (words.ts) and as Markdown, llms.txt and the Board's contract, beside the landing page (its own build; the shell's has the module alone). */
export function docs(files = true): Plugin {
  let built: Page[] = [];
  let shown: Listed[] = [];
  let out = "";
  return {
    name: "alto-explore-docs",
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    writeBundle(_, bundle) {
      if (!files || !bundle["explore/index.html"]) return;
      writeWords(out, "docs", { title: "Docs", description: "How Alto works, and how to make apps for it.", article: listed(shown) });
      for (const p of shown) writeWords(out, `docs/${p.slug}`, { title: p.title, description: p.summary, article: `<article class="ex-prose"><h1>${p.title}</h1>${p.html}</article>` });
    },
    generateBundle() {
      if (!files) return;
      const here = new Set(built.map((p) => p.slug));
      for (const p of built) this.emitFile({ type: "asset", fileName: `explore/docs/${p.slug}.md`, source: markdown(p, here) });
      this.emitFile({ type: "asset", fileName: "explore/llms.txt", source: llms(built) });
      // The Board's CLI contract (the Board's Connect an agent links it), from the CLI's copy, without its copy note.
      this.emitFile({ type: "asset", fileName: "explore/docs/board-contract.md", source: readFileSync(CONTRACT, "utf8").replace(/^<!--[\s\S]*?-->\n/, "") });
    },
    resolveId: (id) => (id === ID ? "\0" + ID : undefined),
    load(id) {
      if (id !== "\0" + ID) return;
      // Each page's file, not its folder: Vite takes a watched path for an import of the module.
      const read = (file: string) => {
        this.addWatchFile(file);
        return readFileSync(file, "utf8");
      };
      built = pages(read);
      shown = built.map(({ text: _, ...p }) => ({ ...p, summary: plain(/<p>([\s\S]*?)<\/p>/.exec(p.html)?.[1] ?? ""), minutes: Math.max(1, Math.round(plain(p.html).split(/\s+/).length / 220)) }));
      return `export default ${JSON.stringify(shown)};\n`;
    },
  };
}
