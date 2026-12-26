// The docs, at /docs (pages.ts): a carousel a category, a card a page (its title, what it covers, where it belongs and how
// long it takes), then the demos; and each page in full at /docs/<slug>.
import { useEffect, type MouseEvent } from "react";
import docs from "virtual:docs";
import { Carousel } from "./Carousel";
import { Demos } from "./Demos";
import { Icon } from "./ds";
import type { Strings } from "./strings";

export type Doc = (typeof docs)[number];

/** The sections, in order, each with its icon. */
const CATEGORIES = [
  { key: "concepts", icon: "book-open-01" },
  { key: "api", icon: "computer-terminal-01" },
  { key: "examples", icon: "browser" },
] as const;
export const docIcon = (doc: Doc) => CATEGORIES.find((c) => c.key === doc.category)!.icon;

/** A page's name where its section isn't said: an api page's folder or an example's area, then its title. */
export const docName = (doc: Doc) => (doc.group ? `${doc.group}: ${doc.title}` : doc.title);

/** Whether a press on a link is the page's to take: one that asks for a new tab is the browser's. */
export const plainPress = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** To what an address's #part names, where the page has it drawn: a heading, or a demo's card in its carousel. One that isn't well formed ("#%") names nothing. */
export function toHeading(hash: string) {
  let id: string;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return;
  }
  document.getElementById(id)?.scrollIntoView({ inline: "start" });
}

/** Where a page of the docs is. */
export const docPath = (doc: Doc) => `/docs/${doc.slug}`;

/** The docs' list. `go`: to another of the page's paths, without a page load. */
export function Docs({ t, go }: { t: Strings; go: (path: string) => void }) {
  useEffect(() => toHeading(location.hash), []);
  const labels = { concepts: t.docConcepts, api: t.docApi, examples: t.docExamples };
  return (
    <div className="ex-explore" data-deploy-check="docs">
      <header className="ex-explore-intro">
        <h1>{t.docs}</h1>
        <p>{t.docsText}</p>
      </header>
      <div className="ex-explore-shelves">
      {CATEGORIES.map(({ key, icon }) => {
        const pages = docs.filter((doc) => doc.category === key);
        return pages.length ? (
          <Carousel key={key} id={`ex-docs-${key}`} label={labels[key]} t={t} className="ex-doc-cards">
            {pages.map((doc) => (
              <li key={doc.slug}>
                <a className="ex-doc-card" href={docPath(doc)} onClick={(e) => plainPress(e) && (e.preventDefault(), go(docPath(doc)))}>
                  <span className="ex-doc-icon">
                    <Icon name={icon} size={20} />
                  </span>
                  <span className="ex-doc-card-title">{doc.title}</span>
                  <span className="ex-doc-card-text">{doc.summary}</span>
                  <span className="ex-doc-card-foot">
                    <span>{doc.group}</span>
                    <span>
                      {doc.minutes} {t.min}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </Carousel>
        ) : null;
      })}
        <Demos t={t} />
      </div>
    </div>
  );
}

/** One page of the docs, in full, under the way back to the list. A link in it to another page (guides.ts data-doc) goes there without a page load. */
export function DocPage({ doc, t, go }: { doc: Doc; t: Strings; go: (path: string) => void }) {
  // At the heading its link named, once it is drawn.
  useEffect(() => toHeading(location.hash), [doc]);
  return (
    <article
      className="ex-prose ex-doc"
      data-deploy-check="docs"
      lang="en"
      onClick={(e) => {
        const href = plainPress(e) && (e.target as Element).closest("a[data-doc]")?.getAttribute("href");
        if (!href) return;
        e.preventDefault();
        go(href);
      }}
    >
      <a className="ex-doc-back" href="/docs" data-doc>
        {t.docs}
      </a>
      <h1>{doc.title}</h1>
      <div dangerouslySetInnerHTML={{ __html: doc.html }} />
    </article>
  );
}
