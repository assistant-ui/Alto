// Farm renders the public pages. Alto supplies the same article blocks as the installed gallery
// and keeps its own entry script, styles and CSP in both the landing page and the shell.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToString } from "@farm.js/core/renderer/react/server";
import { defineDocs } from "@farming-labs/docs/config";
import { loadDocsContent, type ContentPage } from "@farming-labs/farmjs/content";
import { docPath, markdownPath, sections, type Doc } from "./doc-list.ts";
import { DocIndex } from "./doc-index.tsx";
import { writeWords } from "./words.ts";

const config = defineDocs({ entry: "docs" });
const summary = "Get started with Alto, share a file or build an app.";

interface DocsBuild {
  out: string;
  index: Doc[];
  articles: Record<string, string>;
  assets: ReadonlyMap<string, string | Uint8Array>;
  modules: string[];
}

export function prerenderDocs({ out, index, articles, assets, modules }: DocsBuild) {
  const byPath = new Map<string, Doc>(index.map((doc) => [docPath(doc), doc]));
  const ordered = sections(index);

  function FarmDocsPage({ data }: { data: ContentPage }) {
    if (data.url === "/docs")
      return (
        <article className="ex-docs ex-static" lang="en">
          <DocIndex sections={ordered} />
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
  const stage = mkdtempSync(join(tmpdir(), "alto-docs-"));
  try {
    function source(slug: string, title: string, description: string, markdown: string) {
      const frontmatter = `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\n---\n`;
      writeFileSync(join(stage, slug + ".md"), frontmatter + markdown);
    }
    source("index", "Alto docs", summary, "# Alto docs\n");
    for (const doc of index) {
      const markdown = assets.get(markdownPath(doc));
      if (typeof markdown !== "string") throw new Error(`docs: missing Markdown for ${doc.slug}`);
      source(doc.slug, doc.title, doc.summary, markdown);
    }

    // Alto supplies the HTML shell. Render only the article, once per public page.
    const pages = loadDocsContent(stage, config.entry).filter((page) => page.audience !== "agent");
    const found = new Set(pages.map((page) => page.url));
    for (const path of ["/docs", ...byPath.keys()]) {
      if (!found.has(path)) throw new Error(`docs: Farm did not discover ${path}`);
    }
    for (const page of pages) {
      const article = renderToString(<FarmDocsPage data={page} />);
      const doc = byPath.get(page.url);
      writeWords(out, page.url.slice(1), { title: doc?.title ?? "Docs", description: doc?.summary ?? summary, article, modules });
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
