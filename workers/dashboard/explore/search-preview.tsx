// The search dialog shows the selected app or the outline of a guide before opening it.
// This panel is inert so the search field can keep focus.
import type { App } from "./app-details";
import { AppPreview } from "./app-preview";
import { docIcon, type Doc } from "./doc-list";
import { Icon } from "./ds";
import type { Strings } from "./strings";

export type Found = { app: App } | { doc: Doc };

export function SearchPreview({ found, t }: { found: Found; t: Strings }) {
  if ("app" in found) return <AppPreview app={found.app} t={t} />;
  const { doc } = found;
  return (
    <div className="ex-found">
      <div className="ex-found-head">
        <span className="ex-doc-icon">
          <Icon name={docIcon(doc)} size={20} />
        </span>
        <div className="ex-found-id">
          <h3>{doc.title}</h3>
          <span className="ex-found-meta">{doc.group && `${doc.group} · `}{doc.minutes} {t.min}</span>
        </div>
      </div>
      <div className="ex-found-body ex-prose" lang="en">
        <p>{doc.summary}</p>
        <ul>{doc.headings.filter((h) => h.level === 2).map((h) => <li key={h.id}>{h.title}</li>)}</ul>
      </div>
    </div>
  );
}
