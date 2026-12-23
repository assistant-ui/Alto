// The explore page's directory, after the design system's Explore and Catalog: a title, then a tab per kind of thing
// (apps, docs, demos), its items as catalog rows. Search is in the bar above (Explore.tsx).
// Apps come first: every app the App Store lists (./store-apps.ts), a shelf a category.
import type { CSSProperties, ReactNode } from "react";
import apps from "virtual:store-apps";
import type { App } from "./AppDetails";
import { AppIcon } from "./AppIcon";
import { Carousel } from "./Carousel";
import { IconButton, Tabs } from "./ds";
import type { Strings } from "./strings";

/** The shelves, in order: an app's `category` in the catalog, and the shelf's name. An app with another category is on the last. */
const CATEGORIES = ["create", "voice", "accounts", "agents", "developer", "system"] as const;

/** `open`: where an app's add button goes (Home, or sign-in first: the store is in Home; Explore.tsx open). `onDetails`: its row was pressed. `added`: whether an app is the person's already, where that is known (the shell): its button is a tick, and opens it. */
type Shows = { t: Strings; open: (app: App) => void; onDetails: (app: App) => void; added?: (app: App) => boolean };

export type Tab = "apps" | "docs" | "demos";

/** `tab`, `onTab`: which of the three is shown. `docs`, `demos`: what the tabs after Apps show. `end`: a button at the end of the tabs' row (the shell's page has its search there). */
export function Apps({ tab, onTab, docs, demos, end, ...shows }: Shows & { tab: Tab; onTab: (tab: Tab) => void; docs: ReactNode; demos: ReactNode; end?: ReactNode }) {
  const { t } = shows;
  const labels: Record<string, string> = { create: t.catCreate, voice: t.catVoice, accounts: t.catAccounts, agents: t.catAgents, developer: t.catDeveloper, system: t.catSystem };
  const known = new Set<string>(CATEGORIES);
  const shelves = [...CATEGORIES.map((key) => ({ key, label: labels[key]!, apps: apps.filter((app) => app.category === key) })), { key: "other", label: t.catOther, apps: apps.filter((app) => !known.has(app.category)) }].filter((shelf) => shelf.apps.length);
  const tabs = (
    <Tabs
      label={t.explore}
      items={[
        { value: "apps", label: t.apps },
        { value: "docs", label: t.docs },
        { value: "demos", label: t.demos },
      ]}
      value={tab}
      onChange={(value) => onTab(value as Tab)}
    />
  );
  return (
    <div className="ex-explore">
      <header className="ex-explore-head">
        <div className="ex-explore-intro">
          <h1>{t.explore}</h1>
          <p>{t.exploreText}</p>
        </div>
        {end ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            {tabs}
            {end}
          </div>
        ) : (
          tabs
        )}
      </header>
      {tab === "docs" ? (
        docs
      ) : tab === "demos" ? (
        demos
      ) : (
        <div className="ex-explore-shelves">
          {shelves.map((shelf) => (
            <Shelf key={shelf.key} id={`ex-apps-${shelf.key}`} label={shelf.label} apps={shelf.apps} {...shows} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One category's apps: a carousel of rows, three rows by two columns a view (one column on a phone). */
function Shelf({ id, label, apps, t, open, onDetails, added }: Shows & { id: string; label: string; apps: App[] }) {
  return (
    // Up to three rows: a shelf that fits one view fills its rows evenly across both columns.
    <Carousel id={id} label={label} t={t} className="ex-catalog-rows" style={{ "--rows": Math.min(3, Math.ceil(apps.length / 2)), "--rows-narrow": Math.min(3, apps.length) } as CSSProperties}>
      {apps.map((app) => (
        <li key={app.name} className="ex-catalog-row">
          <AppIcon name={app.name} {...(app.icon && { icon: app.icon })} />
          <button type="button" className="ex-catalog-text" aria-haspopup="dialog" onClick={() => onDetails(app)}>
            <span className="ex-catalog-name">{app.name}</span>
            <span className="ex-catalog-desc">{app.description}</span>
          </button>
          {app.soon ? null : added?.(app) ? <IconButton icon="tick-02" label={`${t.added}: ${app.name}`} onClick={() => open(app)} /> : <IconButton icon="add-01" label={`${t.add} ${app.name}`} onClick={() => open(app)} />}
        </li>
      ))}
    </Carousel>
  );
}
