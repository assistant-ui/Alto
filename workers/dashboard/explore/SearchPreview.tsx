// The search dialog's second side (Explore.tsx): what the result under the pointer or the arrow keys is, before it is
// opened. An app is AppPreview.tsx's; a guide its opening; a demo its first file.
// It is looked at, not used: the dialog keeps it inert.
import type { App } from "./AppDetails";
import { AppPreview } from "./AppPreview";
import type { Demo } from "./Demos";
import { docIcon, type Doc } from "./Docs";
import { CodeBlock, Icon } from "./ds";
import type { Strings } from "./strings";

export type Found = { app: App } | { doc: Doc } | { demo: Demo };

export function SearchPreview({ found, t }: { found: Found; t: Strings }) {
  if ("app" in found) return <AppPreview app={found.app} t={t} />;
  const { icon, title, meta } = "doc" in found ? { icon: docIcon(found.doc), title: found.doc.title, meta: `${found.doc.group ? `${found.doc.group} · ` : ""}${found.doc.minutes} ${t.min}` } : { icon: found.demo.icon, title: found.demo.title, meta: found.demo.files[0]?.path };
  return (
    <div className="ex-found">
      <div className="ex-found-head">
        <span className="ex-doc-icon">
          <Icon name={icon} size={20} />
        </span>
        <div className="ex-found-id">
          <h3>{title}</h3>
          <span className="ex-found-meta">{meta}</span>
        </div>
      </div>
      {"doc" in found ? (
        <div className="ex-found-body ex-prose" dangerouslySetInnerHTML={{ __html: found.doc.html }} />
      ) : (
        <>
          <p>{found.demo.summary}</p>
          <div className="ex-found-body">{found.demo.files[0] ? <CodeBlock code={found.demo.files[0].code} copy={false} /> : null}</div>
        </>
      )}
    </div>
  );
}
