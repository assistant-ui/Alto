// The docs as pages with their words in them, each the article the reader shows, for whoever comes before its script, or runs
// none. Farm.js Mini writes them into the landing page's own page, with their structured data. Served as ./words.ts says.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { renderFiles } from "@farm.js/mini/node";
import { EXPLORE_THEME } from "../startup.ts";
import { docPath, markdownPath, sections, type Doc } from "./doc-list.ts";
import { DocIndex } from "./doc-index.tsx";
import { escape } from "./words.ts";

const summary = "Get started with Alto, share a file or build an app.";

interface DocsBuild {
  out: string;
  site: string;
  index: Doc[];
  articles: Record<string, string>;
  /** A page's Markdown, by its path. */
  markdown: (path: string) => string;
  modules: string[];
}

/** The landing page's page with a place for each page's words. */
function shell(out: string, modules: string[]) {
  let page = readFileSync(join(out, "explore/index.html"), "utf8");
  const put = (at: string | RegExp, words: string) => {
    const next = page.replace(at, () => words);
    if (next === page) throw new Error(`explore/index.html has no ${at} to put the docs' words in`);
    page = next;
  };
  put("<head>", `<head><script>${EXPLORE_THEME}</script>`);
  put("<title>Alto</title>", "<title>{{farm:title}} · Alto</title>");
  for (const name of ['name="description"', 'property="og:description"']) put(new RegExp(`<meta ${name}[^>]*>`), `<meta ${name} content="{{farm:description}}" />`);
  put(/<meta property="og:title"[^>]*>/, '<meta property="og:title" content="{{farm:title}}" />');
  put("</head>", modules.map((src) => `<link rel="modulepreload" crossorigin href="/${escape(src)}">`).join("") + "{{farm:headHtml}}</head>");
  put('<div id="root"></div>', '<div id="root"><main>{{farm:bodyHtml}}</main></div>');
  return page;
}

export async function prerenderDocs({ out, site, index, articles, markdown, modules }: DocsBuild) {
  function page(doc: Doc) {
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
              <h1>{doc.title}</h1>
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

  const files = await renderFiles({
    metadata: { url: site, openGraph: { siteName: "Alto" } },
    shell: shell(out, modules),
    renderer: { createElement, renderToString },
    pages: {
      "/docs": {
        metadata: { title: "Docs", description: summary },
        default: () => (
          <article className="ex-docs ex-static" lang="en">
            <DocIndex sections={sections(index)} />
          </article>
        ),
      },
      ...Object.fromEntries(
        index.map((doc) => [
          docPath(doc),
          {
            metadata: { title: doc.title, description: doc.summary },
            markdown: { path: markdownPath(doc), content: markdown(markdownPath(doc)) },
            default: () => page(doc),
          },
        ]),
      ),
    },
  });
  // Its other files are the build's own (./guides.ts) or the worker's (../worker/docs.ts).
  for (const [name, body] of files) {
    if (!name.endsWith(".html")) continue;
    const file = join(out, "explore", name);
    mkdirSync(dirname(file), { recursive: true });
    // The worker says a page's address and where its Markdown is in a header (docLinks). Said in the page they would stay
    // there when the reader goes on without a page load, and a phone's Share sends the address the page says.
    writeFileSync(file, body.toString().replace(/<link rel="(?:canonical|alternate)"[^>]*>/g, ""));
  }
}
