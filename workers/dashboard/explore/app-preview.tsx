// An app as the search dialog's second side shows it (search-preview.tsx, and the Explore app's own search, apps/explore): its
// picture, icon, name and what it is for.
import type { App } from "./app-details";
import { picture } from "./picture";
import { AppIcon } from "./app-icon";
import type { Strings } from "./strings";

export function AppPreview({ app, t }: { app: App; t: Strings }) {
  const shot = picture(app.name);
  return (
    <div className="ex-found">
      {shot ? <img className="ex-details-preview" src={shot} alt="" width={800} height={500} /> : null}
      <div className="ex-found-head">
        <AppIcon name={app.name} {...(app.icon && { icon: app.icon })} size={48} />
        <div className="ex-found-id">
          <h3 translate="no">{app.name}</h3>
          <span className="ex-found-meta">
            {t.by} {app.publisher}
          </span>
        </div>
      </div>
      <p>{app.description}</p>
    </div>
  );
}
