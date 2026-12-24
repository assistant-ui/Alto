// The Docs tab of the explore page (Apps.tsx names it): a carousel a category, as the apps have shelves, a card a page
// (its title, what it covers, where it belongs and how long it takes), and a dialog that shows the page in full.
import { useEffect, useRef } from "react";
import docs from "virtual:docs";
import { Carousel } from "./Carousel";
import { Icon } from "./ds";
import type { Strings } from "./strings";
import { besideDialog } from "../src/lib/beside-dialog";

export type Doc = (typeof docs)[number];

/** The sections, in order, each with its icon. */
const CATEGORIES = [
  { key: "concepts", icon: "book-open-01" },
  { key: "api", icon: "computer-terminal-01" },
  { key: "examples", icon: "browser" },
] as const;
/** How many pages the Docs tab shows, for the number on its tab (Apps.tsx). */
export const docCount = docs.filter((doc) => CATEGORIES.some((c) => c.key === doc.category)).length;
export const docIcon = (doc: Doc) => CATEGORIES.find((c) => c.key === doc.category)!.icon;

/** A page's name where its section isn't said: an api page's folder or an example's area, then its title. */
export const docName = (doc: Doc) => (doc.group ? `${doc.group}: ${doc.title}` : doc.title);

export function Docs({ t, onOpen }: { t: Strings; onOpen: (doc: Doc) => void }) {
  const labels = { concepts: t.docConcepts, api: t.docApi, examples: t.docExamples };
  return (
    <div className="ex-explore-shelves">
      {CATEGORIES.map(({ key, icon }) => {
        const pages = docs.filter((doc) => doc.category === key);
        return pages.length ? (
          <Carousel key={key} id={`ex-docs-${key}`} label={labels[key]} t={t} className="ex-doc-cards">
            {pages.map((doc) => (
              <li key={doc.slug}>
                <button type="button" className="ex-doc-card" aria-haspopup="dialog" onClick={() => onOpen(doc)}>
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
                </button>
              </li>
            ))}
          </Carousel>
        ) : null;
      })}
    </div>
  );
}

/** The guide, in a dialog. A link in it to another guide (data-doc) shows that one instead. */
export function DocReader({ doc, onOpen, onClose }: { doc: Doc | undefined; onOpen: (doc: Doc) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The last guide stays drawn while the dialog closes.
  const last = useRef(doc);
  if (doc) last.current = doc;
  const shown = last.current;
  useEffect(() => {
    const el = dialog.current;
    if (doc) {
      if (!el?.open) el?.showModal();
      el?.focus();
      el?.scrollTo(0, 0);
    } else if (el?.open) el.close();
  }, [doc]);
  return (
    <dialog
      ref={dialog}
      className="ex-details ex-reader"
      tabIndex={-1}
      aria-labelledby="ex-reader-title"
      onClose={onClose}
      onClick={(e) => {
        if (besideDialog(e)) return onClose();
        const slug = (e.target as Element).closest("a[data-doc]")?.getAttribute("data-doc");
        const next = docs.find((d) => d.slug === slug);
        if (!next) return;
        e.preventDefault();
        onOpen(next);
      }}
    >
      {shown ? (
        <article className="ex-prose">
          <h1 id="ex-reader-title">{shown.title}</h1>
          <div dangerouslySetInnerHTML={{ __html: shown.html }} />
        </article>
      ) : null}
    </dialog>
  );
}
