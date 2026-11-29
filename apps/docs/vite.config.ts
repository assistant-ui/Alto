// The appOS Docs app: a static, signed appOS app (did:web:simonfarshid.com:apps:docs).
// Pages are the Markdown files in content/ (a folder there is a sidebar
// section: content/01-spec/02-signing.md is #/spec/signing), rendered to HTML at build time,
// so the bundle carries no Markdown parser. Edit them, then publish with
// `pnpm docs:publish` (scripts/docs-publish.mjs).
import { readdirSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { Marked } from "marked";
import { defineConfig, type Plugin } from "vite";
import { DOCUMENT_TOOL_DEFS, TOOL_DEFS } from "../../src/lib/tool-defs.ts";

const root = import.meta.dirname;
const contentDir = resolve(root, "content");
const PAGES_ID = "virtual:docs-pages";

/**
 * `01-app-files.md` → `app-files`, `01-spec/01-app-files.md` → `spec/app-files`.
 * The numbers only order the sidebar.
 */
export function slugOf(file: string): string {
  return file
    .replace(/\.md$/, "")
    .split("/")
    .map((part) => part.replace(/^\d+-/, ""))
    .join("/");
}

/** A folder's sidebar heading: `02-essays` → `Essays`. */
export function groupTitle(folder: string): string {
  const name = slugOf(folder).replace(/-/g, " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function toolsHtml(): string {
  return (
    `<ul class="tools">` +
    [...TOOL_DEFS, ...DOCUMENT_TOOL_DEFS].map((t) => `<li><code>${escape(t.name)}</code> ${escape(t.description)}</li>`).join("") +
    `</ul>`
  );
}

export interface DocPage {
  slug: string;
  title: string;
  /** The sidebar section (the folder's title), or null for a top-level page. */
  group: string | null;
  html: string;
  sections: { id: string; title: string }[];
}

/**
 * Renders one Markdown page. `file` is its path in content/. Links to other
 * pages are relative to the file, like `03-updates.md` or
 * `../01-spec/02-signing.md#keys`, and become `#/spec/updates`.
 */
export function renderPage(file: string, source: string): DocPage {
  const sections: DocPage["sections"] = [];
  const dir = posix.dirname(file);
  let title = slugOf(posix.basename(file));
  const md = new Marked({
    gfm: true,
    walkTokens(token) {
      if (token.type === "link") {
        const m = /^((?:\.{1,2}\/)*(?:[\w-]+\/)*[\w-]+\.md)(#[\w-]+)?$/.exec(token.href);
        if (m) {
          const target = posix.normalize(posix.join(dir, m[1]));
          if (!target.startsWith("../")) token.href = `#/${slugOf(target)}${m[2] ? `/${m[2].slice(1)}` : ""}`;
        }
      }
    },
    renderer: {
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        if (depth === 1) {
          title = text;
          return `<h1>${inner}</h1>`;
        }
        const id = headingId(inner);
        if (depth === 2) sections.push({ id, title: text.replace(/`/g, "") });
        return `<h${depth} id="${id}"><a class="anchor" href="#" data-section="${id}">${inner}</a></h${depth}>`;
      },
      link({ href, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const external = /^https?:/.test(href);
        return `<a href="${escape(href)}"${external ? ' target="_blank" rel="noreferrer"' : ""}>${inner}</a>`;
      },
    },
  });
  const html = (md.parse(source) as string).replace("<!-- appos:tools -->", toolsHtml());
  return { slug: slugOf(file), title, group: dir === "." ? null : groupTitle(dir), html, sections };
}

/**
 * Every page, in sidebar order: content/ sorted by name, where a folder is a
 * sidebar section and its Markdown files are its pages (one level deep).
 */
export function loadPages(dir = contentDir): DocPage[] {
  const pages: DocPage[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      pages.push(renderPage(entry.name, readFileSync(resolve(dir, entry.name), "utf8")));
    } else if (entry.isDirectory()) {
      // A *-notes folder is private scratch: only the dev server with DOCS_NOTES=1 shows it, never a build.
      if (entry.name.endsWith("notes") && process.env.DOCS_NOTES !== "1") continue;
      for (const f of readdirSync(resolve(dir, entry.name)).filter((f) => f.endsWith(".md")).sort()) {
        pages.push(renderPage(`${entry.name}/${f}`, readFileSync(resolve(dir, entry.name, f), "utf8")));
      }
    }
  }
  const slugs = new Set(pages.map((p) => p.slug));
  for (const p of pages) {
    for (const [, href] of p.html.matchAll(/href="#\/([^"]*)"/g)) {
      const target = href.split("/");
      if (!slugs.has(target.slice(0, 2).join("/")) && !slugs.has(target[0])) {
        throw new Error(`docs: ${p.slug} links to #/${href}, which is no page`);
      }
    }
  }
  return pages;
}

/**
 * Old links keep working: a page's slug from before it moved into a folder
 * (`signing`) → its slug now (`spec/signing`). Names that are ambiguous, or
 * that are a page or section of their own, get none.
 */
export function redirectsFor(pages: DocPage[]): Record<string, string> {
  const taken = new Set(pages.flatMap((p) => [p.slug, p.slug.split("/")[0]]));
  const counts = new Map<string, number>();
  const nested = pages.filter((p) => p.slug.includes("/"));
  for (const p of nested) {
    const name = p.slug.split("/").pop()!;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const out: Record<string, string> = {};
  for (const p of nested) {
    const name = p.slug.split("/").pop()!;
    if (counts.get(name) === 1 && !taken.has(name)) out[name] = p.slug;
  }
  return out;
}

/**
 * virtual:docs-pages (the rendered pages) and manifest.webmanifest, made
 * from manifest.json here. scripts/docs-publish.mjs sets the version
 * (APPOS_DOCS_VERSION) and, for the local feed or tests, the update URL and
 * DID (APPOS_DOCS_UPDATE, APPOS_DOCS_DID).
 */
function docs(): Plugin {
  const manifest = () => {
    const m = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
    // Version and build live in the feeds (public/apps/docs/updates.json, the
    // dev feed); `pnpm docs:dev` serves "0" with no build.
    m.version = process.env.APPOS_DOCS_VERSION || "0";
    if (process.env.APPOS_DOCS_BUILD) m.appos.build = Number(process.env.APPOS_DOCS_BUILD);
    if (process.env.APPOS_DOCS_UPDATE) m.appos.update = process.env.APPOS_DOCS_UPDATE;
    if (process.env.APPOS_DOCS_DEV_FEED) m.appos.channels = { ...m.appos.channels, dev: process.env.APPOS_DOCS_DEV_FEED };
    if (process.env.APPOS_DOCS_DID) m.appos.did = process.env.APPOS_DOCS_DID;
    return m as {
      version: string;
      appos: { did: string; update: string; build?: number; channels?: Record<string, string> };
    };
  };
  return {
    name: "appos-docs",
    resolveId: (id) => (id === PAGES_ID ? `\0${PAGES_ID}` : undefined),
    load(id) {
      if (id !== `\0${PAGES_ID}`) return;
      for (const f of readdirSync(contentDir, { recursive: true, encoding: "utf8" })) {
        if (f.endsWith(".md")) this.addWatchFile(resolve(contentDir, f));
      }
      this.addWatchFile(resolve(root, "manifest.json"));
      const m = manifest();
      const pages = loadPages();
      return (
        `export const pages = ${JSON.stringify(pages)};\n` +
        `export const redirects = ${JSON.stringify(redirectsFor(pages))};\n` +
        `export const version = ${JSON.stringify(m.version)};\n` +
        `export const build = ${JSON.stringify(m.appos.build ?? null)};`
      );
    },
    configureServer(server) {
      server.watcher.add(contentDir);
      const reload = (file: string) => {
        if (!file.startsWith(contentDir)) return;
        const mod = server.moduleGraph.getModuleById(`\0${PAGES_ID}`);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", reload).on("change", reload).on("unlink", reload);
      server.middlewares.use("/manifest.webmanifest", (_req, res) => {
        res.setHeader("content-type", "application/manifest+json");
        res.end(JSON.stringify(manifest(), null, 2));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: `${JSON.stringify(manifest(), null, 2)}\n` });
    },
  };
}

export default defineConfig({
  root,
  base: "/",
  // React and Tailwind v4, as the store apps build (apps/static-app.vite.ts): the page draws with appos-ui.
  plugins: [react(), tailwindcss(), docs()],
  server: { port: 10062, strictPort: true, host: "127.0.0.1" },
  build: { outDir: resolve(root, "dist"), emptyOutDir: true },
});
