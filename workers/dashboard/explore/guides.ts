// One set of pages for the reader, the static HTML (including when JavaScript is off) and the Markdown in /llms.txt.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizePath, type Plugin, type ViteDevServer } from "vite";
import { apiPagePath, publicMarkdown } from "../../../apps/examples/gallery/doc-names.ts";
import { docPages, guides, iconName, readme, render, type DocAssets } from "../../../apps/examples/gallery/doc-pages.ts";
import { chapterOf, docPath, markdownPath, PAGES_FILE, sections, type Doc, type Category } from "./doc-list.ts";
import { portableMarkdown } from "../../../apps/examples/gallery/portable.ts";
import { archive, exampleProject, type Project } from "./projects.ts";
import { projectUrl, timetable as TIMETABLE } from "../../../apps/examples/gallery/published.ts";
import { docTerms } from "./doc-terms.ts";
import { makeAppKit } from "../../../scripts/apps/app-kit.ts";
import { starterProjects } from "./starters.ts";

const gallery = join(import.meta.dirname, "../../../apps/examples/gallery");
const examples = join(gallery, "../examples");
const CONTRACT = join(import.meta.dirname, "../../../packages/cli/docs/contract.md");
const SITE = "https://alto-os.com";
const INDEX = "virtual:docs";
const ARTICLES = "virtual:doc-articles";
const CHAPTER = ARTICLES + "/";
const isDocs = (id: string) => id === "\0" + INDEX || id === "\0" + ARTICLES || id.startsWith("\0" + CHAPTER);
const NUMBERED = /^\d+-([\w-]+)$/;
const ROUTE = /^#\/([\w-]+)(?:\/([\w-]+))?$/;

type Source = { slug: string; category: Category; group: string; title: string; html: string; file: string; text: string; project?: Project };
type Content = { index: Doc[]; articles: Record<string, string>; assets: Map<string, string | Uint8Array> };

const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const numbered = (folder: string) => readdirSync(folder).filter((name) => NUMBERED.test(name)).sort();

/** The gallery routes to another page with #/slug/heading. On the site we use normal links, including without JS. */
function onSite(source: Source, pages: Map<string, Source>) {
  return source.html.replace(/^<h1>[\s\S]*?<\/h1>\n?/, "").replace(/<a href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (_, href: string, rest: string, text: string) => {
    const route = ROUTE.exec(href);
    if (route) {
      const [, slug, heading] = route;
      const target = pages.get(slug);
      if (!target || (heading && !target.html.includes(` id="${heading}"`))) throw new Error(`docs: ${source.file} links to missing ${href}`);
      return `<a href="/docs/${slug}${heading ? `#${heading}` : ""}" data-doc${rest}>${text}</a>`;
    }
    if (href === SITE + TIMETABLE) return `<a href="${TIMETABLE}" download>${text}</a>`;
    if (href.startsWith("mailto:")) return `<a href="${href}"${rest}>${text}</a>`;
    if (href.startsWith("https://")) return `<a href="${href}"${rest} target="_blank" rel="noopener noreferrer">${text}</a>`;
    // Paths into the example's source tree only open inside the gallery.
    return text;
  });
}

async function pages(watch: (path: string) => void): Promise<Content> {
  const files = new Map<string, string | Uint8Array>();
  const read = (path: string) => {
    watch(path);
    return readFileSync(path, "utf8");
  };
  const assets: DocAssets = {
    screen(name) {
      const path = join(gallery, "docs/screens", name);
      watch(path);
      const bytes = readFileSync(path);
      const src = `/explore/docs/screens/${name}`;
      files.set(src, bytes);
      // The intrinsic dimensions in the PNG header reserve space before the image loads, also for deep links.
      return { src, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    },
    diagram(name) {
      return read(join(gallery, "docs", `${name}.svg`));
    },
    icon(name) {
      for (const ext of ["svg", "png", "webp"] as const) {
        const path = join(gallery, "icons/apps", `${iconName(name)}.${ext}`);
        if (existsSync(path)) {
          watch(path);
          return `data:image/${ext === "svg" ? "svg+xml" : ext};base64,${readFileSync(path).toString("base64")}`;
        }
      }
    },
  };

  const root = join(gallery, "docs");
  const sources = Object.fromEntries(readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".md") && !file.startsWith("02-essays/"))
    .map((file) => [file, read(join(root, file))]));
  const all: Source[] = guides(docPages(sources, assets)).map((p) => ({ ...p, text: sources[p.file] }));
  for (const area of numbered(examples)) {
    const group = readme(read(join(examples, area, "README.md"))).title;
    const path = join(examples, area);
    for (const name of numbered(path)) {
      if (!existsSync(join(path, name, "README.md"))) continue;
      const source = read(join(path, name, "README.md"));
      const { title, body } = readme(source);
      const slug = NUMBERED.exec(name)![1];
      const file = `${area}/${name}/README.md`;
      const project = exampleProject(slug, join(path, name), read, source);
      const text = `# ${title}\n\n${body}\n\n${project.body}\n`;
      all.push({ slug, category: "examples", group, title, file, html: render(text, new Map([[file, slug]]), file, assets), text, project: project.files });
    }
  }

  const api = join(gallery, "api");
  const readApi = (file: string) => publicMarkdown(read(join(api, file)), file);
  const reference = Object.fromEntries(readdirSync(api, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".md") && file !== "web-sandbox.md")
    .map((file) => [apiPagePath(file), readApi(file)]));
  for (const page of docPages(reference, assets).grouped) {
    all.push({ ...page, category: "api", group: page.group!, text: reference[page.file] });
  }

  const file = "web-sandbox.md";
  const text = `# Web sandbox\n\n${readApi(file)}`;
  all.push({ slug: "spec", category: "api", group: "Platform", title: "Web sandbox", file, text, html: render(text, new Map([[file, "spec"]]), file, assets) });

  const bySlug = new Map(all.map((p) => [p.slug, p]));
  const { kit, from } = await makeAppKit();
  for (const path of from) watch(path);
  for (const [slug, project] of Object.entries(starterProjects(bySlug, kit))) {
    const page = bySlug.get(slug);
    if (!page || page.project) throw new Error(`docs: no matching tutorial for ${slug}`);
    page.project = project;
  }
  const articles: Record<string, string> = {};
  const index = all.map((p): Doc => {
    const { slug, category, group, title } = p;
    if (bySlug.get(slug) !== p) throw new Error(`docs: duplicate page ${slug}`);
    const html = onSite(p, bySlug);
    const headings = Array.from(html.matchAll(/<h([23]) id="([^"]+)">(.+?)<\/h[23]>/g), ([, depth, id, text]) => ({ id, level: Number(depth), title: plain(text) }));
    if (new Set(headings.map((h) => h.id)).size !== headings.length) throw new Error(`docs: duplicate heading on ${slug}`);
    const summary = plain(/<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").replace(/\s+/g, " ");
    articles[slug] = html;
    const download = p.project ? projectUrl(slug) : undefined;
    const body = portableMarkdown(p.text, (slug) => SITE + markdownPath({ slug }));
    if (p.project && download) {
      const readme = portableMarkdown(p.text, (slug) => SITE + "/docs/" + slug);
      files.set(download, archive(slug, slug === "build-in-alto" ? p.project : { ...p.project, "README.md": readme }));
      files.set(markdownPath(p), body.replace(/^# .+\n/, (heading) => `${heading}\n[Download project](${SITE}${download})\n`));
    } else {
      files.set(markdownPath(p), body);
    }
    return { slug, category, group, title, summary, headings, download, minutes: Math.max(1, Math.round(plain(html).split(/\s+/).length / 220)) };
  });
  for (const key of Object.keys(docTerms)) {
    const [slug, id] = key.split("#");
    const doc = index.find((page) => page.slug === slug);
    if (!doc || (id && !doc.headings.some((h) => h.id === id))) throw new Error(`docs: search destination ${key} is missing`);
  }
  // The file readers use for the Library walkthrough. Keep it downloadable without an account.
  const sample = join(gallery, "docs/timetable.pdf");
  watch(sample);
  files.set(TIMETABLE, readFileSync(sample));
  files.set("/explore/llms.txt", llms(index));
  // What the worker answers agents from (../worker/docs.ts).
  files.set(
    PAGES_FILE,
    JSON.stringify(
      Object.fromEntries(
        index.map((doc) => {
          const path = markdownPath(doc);
          return [docPath(doc), { metadata: { title: doc.title, description: doc.summary }, markdown: { path, content: files.get(path) } }];
        }),
      ),
    ),
  );
  files.set("/explore/docs/board-contract.md", read(CONTRACT).replace(/^<!--[\s\S]*?-->\n/, ""));
  return { index, articles, assets: files };
}

function llms(pages: Doc[]) {
  return [
    "# Alto",
    "",
    "> Alto is a desktop in the browser. Apps are web bundles. A hosted file can run its own backend and offer tools to agents.",
    "",
    "Open https://alto-os.com/ or read the guides at https://alto-os.com/docs. Alto is a developer preview (https://alto-os.com/docs/developer-preview). Some features require an account and access to hosts that run agents is limited.",
    "",
    "## Start here",
    "",
    "- [Build an app](https://alto-os.com/explore/docs/build-an-app.md)",
    "- [Use a coding agent](https://alto-os.com/explore/docs/build-with-agents.md)",
    "- [Search these docs over MCP](https://alto-os.com/mcp). It needs no sign-in. Or add ?outline to a page's address below to list its sections, and ?section=<id> to read one.",
    "- [Connect to a file](https://alto-os.com/explore/docs/connect-an-agent.md). For a file with MCP tools, append /mcp to the file address and sign in with OAuth.",
    "- [Open or update a file](https://alto-os.com/explore/docs/sdk-files.md)",
    "- [App SDK](https://alto-os.com/explore/docs/app-sdk.md)",
    "- [LiveWorker runtime](https://alto-os.com/explore/docs/liveworker-runtime.md)",
    "- [Statewire](https://alto-os.com/explore/docs/statewire-api.md)",
    "- [Embed an app](https://alto-os.com/explore/docs/shell-api.md)",
    "- [Use the CLI](https://alto-os.com/explore/docs/cli.md)",
    "- [Inbox HTTP routes](https://alto-os.com/explore/docs/board-contract.md)",
    "",
    ...sections(pages).flatMap(({ title, items }) => [`## ${title}`, "", ...items.map((p) => `- [${p.title}](${SITE}${markdownPath(p)}) ${p.summary}`), ""]),
  ].join("\n");
}

/** The site serves the reader’s static files. The examples app carries the same project ZIPs and sample file offline. */
export function docs(files: boolean | "downloads" = true): Plugin {
  const watched = new Set<string>();
  let watcher: ViteDevServer["watcher"] | undefined;
  let pending: Promise<Content> | undefined;
  // Each file once: on macOS Vite's watcher keeps another listener each time it is given a file it already watches.
  const read = () => pending ??= pages((file) => {
    if (watched.has(file)) return;
    watched.add(file);
    watcher?.add(file);
  });
  let out = "";
  const reader = normalizePath(join(import.meta.dirname, "docs.tsx"));
  const stylesheet = normalizePath(join(import.meta.dirname, "docs.css?scoped"));
  return {
    name: "alto-explore-docs",
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    // Only a visit to the docs needs this stylesheet before Explore loads.
    transformIndexHtml(_, { bundle, path }) {
      if (files !== false || !bundle || path !== "/index.html") return;
      const styles = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk" || !file.moduleIds.includes(stylesheet)) continue;
        for (const css of file.viteMetadata?.importedCss ?? []) styles.add(css);
      }
      if (!styles.size) throw new Error("docs: missing Explore stylesheet in the shell build");
      return [...styles].map((name) => ({ tag: "meta", injectTo: "head" as const, attrs: { name: "alto-doc-style", content: "/" + name } }));
    },
    configureServer(server) {
      watcher = server.watcher;
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split("?")[0];
        if (!path || (path !== "/llms.txt" && !path.startsWith("/explore/docs/"))) return next();
        const library = await read().catch((error) => { next(error); });
        if (!library) return;
        const data = library.assets.get(path === "/llms.txt" ? "/explore/llms.txt" : path);
        if (!data) return next();
        res.setHeader("Content-Type", path.endsWith(".pdf") ? "application/pdf" : path.endsWith(".png") ? "image/png" : path.endsWith(".zip") ? "application/zip" : path.endsWith(".json") ? "application/json" : path.endsWith(".md") ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8");
        res.end(data);
      });
    },
    resolveId: (id) => (id === INDEX || id === ARTICLES || id.startsWith(CHAPTER) ? "\0" + id : undefined),
    watchChange(id, { event }) {
      if (!watched.has(id)) return;
      pending = undefined;
      // Without fsevents (on Linux) the watcher lets go of a deleted file. Given it again, it waits for the file to be made again.
      if (event === "delete") watcher?.add(id);
    },
    // Any of the files may change any of the modules. Not addWatchFile in load, which gives the watcher every file again.
    hotUpdate({ file, modules }) {
      if (watched.has(file)) return [...modules, ...[...this.environment.moduleGraph.idToModuleMap].filter(([id]) => isDocs(id)).map(([, module]) => module)];
    },
    async load(id) {
      if (!isDocs(id)) return;
      const { index, articles } = await read();
      if (id === "\0" + INDEX) return `export default ${JSON.stringify(index)};`;
      if (id === "\0" + ARTICLES) {
        // Literal imports let Vite version and retry each chapter like any other lazy module.
        const chapters = [...new Set(index.map(chapterOf))];
        return `export default {${chapters.map((name) => `"${name}": () => import("${CHAPTER}${name}")`).join(",")}};`;
      }
      const name = id.slice(1 + CHAPTER.length);
      const pages = index.filter((d) => chapterOf(d) === name).map(({ slug }) => [slug, articles[slug]]);
      return `export default ${JSON.stringify(Object.fromEntries(pages))};`;
    },
    async generateBundle() {
      if (!files || (!pending && files !== "downloads")) return;
      const library = await read();
      for (const [path, source] of library.assets) {
        if (files === "downloads" && !path.endsWith(".zip") && path !== TIMETABLE) continue;
        this.emitFile({ type: "asset", fileName: path.slice(1), source });
      }
    },
    async writeBundle(_, bundle) {
      if (files !== true || !pending || !bundle["explore/index.html"]) return;
      const { index, articles, assets } = await pending;
      const output = Object.values(bundle);
      const entry = output.find((file) => file.type === "chunk" && file.isEntry && file.name === "index");
      if (entry?.type !== "chunk") throw new Error("docs: missing Explore entry script");
      const chunk = output.find((file) => file.type === "chunk" && file.facadeModuleId === reader);
      // The entry already requests its own dependencies. Start the reader and its other imports alongside it.
      const modules = chunk?.type === "chunk" ? [chunk.fileName, ...chunk.imports.filter((name) => name !== entry.fileName && !entry.imports.includes(name))] : [];
      const { prerenderDocs } = await import("./prerender-docs.tsx");
      await prerenderDocs({ out, site: SITE, index, articles, markdown: (path) => String(assets.get(path)), modules });
    },
  };
}
