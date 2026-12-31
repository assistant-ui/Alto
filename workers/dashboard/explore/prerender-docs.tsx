// The docs as pages with their words in them (./words.ts), each the article the reader shows, for whoever comes before its
// script, or runs none.
import { renderToString } from "react-dom/server";
import { docPath, markdownPath, sections, type Doc } from "./doc-list.ts";
import { DocIndex } from "./doc-index.tsx";
import { writeWords } from "./words.ts";

const summary = "Get started with Alto, share a file or build an app.";

interface DocsBuild {
  out: string;
  index: Doc[];
  articles: Record<string, string>;
  modules: string[];
}

export function prerenderDocs({ out, index, articles, modules }: DocsBuild) {
  function page(doc?: Doc) {
    if (!doc)
      return (
        <article className="ex-docs ex-static" lang="en">
          <DocIndex sections={sections(index)} />
        </article>
      );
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

  for (const doc of [undefined, ...index]) {
    const path = doc ? docPath(doc) : "/docs";
    const article = renderToString(page(doc));
    writeWords(out, path.slice(1), { title: doc?.title ?? "Docs", description: doc?.summary ?? summary, article, modules });
  }
}
