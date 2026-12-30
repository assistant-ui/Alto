// Farm renders the public pages. Alto supplies the same article blocks as the installed gallery
// and keeps its own entry script, styles and CSP in both the landing page and the shell.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createFarmDocsAdapterHandler, listFarmDocsPagePaths, resolveConfig } from "@farm.js/core";
import { defineDocs } from "@farming-labs/docs";
import { withDocs } from "@farming-labs/farmjs/config";
import type { FarmDocsPageProps } from "@farming-labs/farmjs";
import { docPath, markdownPath, sections, type Doc } from "./doc-list.ts";
import { writeWords } from "./words.ts";

const UI = "alto:docs";
const summary = "Get started with Alto, share a file or build an app.";

interface DocsBuild {
  out: string;
  site: string;
  index: Doc[];
  articles: Record<string, string>;
  clientEntry: string;
  modules: string[];
}

export async function prerenderDocs({ out, site, index, articles, clientEntry, modules }: DocsBuild) {
  const byPath = new Map<string, Doc>(index.map((doc) => [docPath(doc), doc]));

  const sidebar = sections(index).map(({ title, items }) => ({
    title,
    children: items.map(({ slug, title }) => ({ slug, title })),
  }));

  function FarmDocsPage({ data }: FarmDocsPageProps) {
    if (data.url === "/docs")
      return (
        <article className="ex-prose ex-static">
          <h1>{data.title}</h1>
          {data.tree.children.map(
            (group) =>
              group.type === "folder" && (
                <section key={group.name}>
                  <h2>{group.name}</h2>
                  <ul>
                    {group.children.map(
                      (item) =>
                        item.type === "page" && (
                          <li key={item.url}>
                            <a href={item.url}>{item.name}</a>
                          </li>
                        ),
                    )}
                  </ul>
                </section>
              ),
          )}
        </article>
      );
    const doc = byPath.get(data.url);
    if (!doc) throw new Error(`docs: unexpected Farm page ${data.url}`);
    const outline = (
      <nav className="ex-outline" aria-label="On this page">
        <span>On this page</span>
        {doc.headings.map(({ id, level, title }) => (
          <a key={id} href={`#${id}`} data-level={level}>
            {title}
          </a>
        ))}
      </nav>
    );
    return (
      <article className="ex-docs ex-static">
        <div className="ex-reader">
          <div className="ex-chapters">
            <a className="ex-docs-back" href="/docs">
              All docs
            </a>
          </div>
          <div className="ex-doc ex-prose">
            <header>
              <div className="ex-doc-meta">
                {doc.group} <span>·</span> {doc.minutes} min read
              </div>
              <h1>{data.title}</h1>
              {doc.download && (
                <a className="ex-download" href={doc.download} download>
                  Download project
                </a>
              )}
              {doc.headings.length > 0 && (
                <details className="ex-outline-small">
                  <summary>On this page</summary>
                  {outline}
                </details>
              )}
            </header>
            <div data-doc-body={doc.slug} dangerouslySetInnerHTML={{ __html: articles[doc.slug] }} />
            <a href={markdownPath(doc)}>View Markdown</a>
          </div>
          <aside className="ex-guide-side">{doc.headings.length > 0 && outline}</aside>
        </div>
      </article>
    );
  }

  // Source names order the gallery. Farm routes by filename, including the READMEs assembled
  // from example projects. Give this build a private tree keyed by the permanent public slugs.
  const root = process.cwd();
  const stage = mkdtempSync(join(tmpdir(), "alto-docs-"));
  try {
    function source(slug: string, title: string, description: string, markdown: string) {
      const frontmatter = `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\n---\n`;
      writeFileSync(join(stage, slug + ".md"), frontmatter + markdown);
    }
    source("index", "Alto docs", summary, "# Alto docs\n");
    for (const doc of index) source(doc.slug, doc.title, doc.summary, readFileSync(join(out, markdownPath(doc)), "utf8"));

    const config = withDocs(
      {},
      {
        config: defineDocs({ entry: "docs" }),
        ui: { module: UI, renderer: "react" },
      },
    );
    const { docs } = await resolveConfig(
      {
        root,
        docs: { ...config.docs, contentDir: relative(root, stage), navigation: { sidebar }, prerender: true },
      },
      "production",
    );
    if (!docs?.enabled) throw new Error("docs: enable the Farm docs adapter before building Explore");
    const handle = await createFarmDocsAdapterHandler(docs, {
      root,
      clientEntry,
      loadModule: async (id) => (id === UI ? { FarmDocsPage } : import(id)),
    });
    const paths = await listFarmDocsPagePaths(docs, { root, adapter: true });
    const found = new Set(paths);
    for (const path of ["/docs", ...byPath.keys()]) {
      if (!found.has(path)) throw new Error(`docs: Farm did not discover ${path}`);
    }
    for (const path of paths) {
      const response = await handle(new Request(new URL(path, site)));
      const article = response?.ok && /<article[\s\S]*<\/article>/.exec(await response.text())?.[0];
      if (!article) throw new Error(`docs: Farm did not render ${path} (${response?.status ?? "no route"})`);
      const doc = byPath.get(path);
      writeWords(out, path.slice(1), { title: doc?.title ?? "Docs", description: doc?.summary ?? summary, article, modules });
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
