// The Docs section of the explore page, after the design system's ExploreDoc: a row a guide (its title, what it covers,
// how long it takes), and a dialog that shows the guide in full.
import { useEffect, useRef } from "react";
import docs from "virtual:docs";
import { Icon } from "./ds";
import type { Strings } from "./strings";

export type Doc = (typeof docs)[number];

export function Docs({ t, onOpen }: { t: Strings; onOpen: (doc: Doc) => void }) {
  return (
    <section className="ex-explore-section" aria-labelledby="ex-docs">
      <div className="ex-explore-sechead">
        <h2 id="ex-docs">{t.docs}</h2>
      </div>
      <ul className="ex-docs">
        {docs.map((doc) => (
          <li key={doc.slug}>
            <button type="button" className="ex-doc" aria-haspopup="dialog" onClick={() => onOpen(doc)}>
              <span className="ex-doc-icon">
                <Icon name="file-01" size={20} />
              </span>
              <span className="ex-doc-text">
                <span className="ex-catalog-name">{doc.title}</span>
                <span className="ex-doc-desc">{doc.summary}</span>
              </span>
              <span className="ex-doc-meta">
                {doc.minutes} {t.min}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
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
        if (e.target === e.currentTarget) return onClose();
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
