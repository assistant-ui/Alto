// The explore page's directory, after the design system's Explore and Catalog: a title, what Alto is for on wide cards (featured.tsx), then every app the store lists
// (./store-apps.ts) by name, as catalog rows under their categories. A press on one opens its details in a
// sheet (app-details.tsx). Search is in the bar above (explore.tsx).
import { useRef, type ReactNode } from "react";
import type { App } from "./app-details";
import { AppIcon } from "./app-icon";
import { IconButton, ListRow, Tooltip } from "./ds";
import { Featured, type LinkTo } from "./featured";
import type { Strings } from "./strings";
import { STORE_NAME } from "../src/name";

/** An app's menu, where there is one: `open` is whose is up, by its DID, and `show` opens it under the row's button. */
export interface AppMenu {
  open?: string;
  show: (app: App, button: HTMLElement) => void;
}

/** `open`: where an app's add button goes (Home, or sign-in first: the store is in Home; explore.tsx open). `onDetails`: its row was pressed. `added`: whether an app is the person's already: its button has its menu, or with no `menu` is a tick, and opens it. */
type Shows = { t: Strings; open: (app: App) => void; onDetails: (app: App) => void; added: (app: App) => boolean; /** An app is being added: its button waits. */ adding: (app: App) => boolean; /** An app's details open beside the page, and not over it: whose are, by its DID. */ beside?: { open?: string }; menu?: AppMenu };

/**
 * `apps`: what is listed. `end`: a button at the end of the title's row (the Explore app has its search there).
 * `catalog`: where the list itself is, as data, linked under the apps, for whoever may read it.
 * `link`: a link to one of Alto's pages: the cards', and the docs', a row under Help.
 */
export function Apps({ apps, end, catalog, link, ...shows }: Shows & { apps: App[]; end?: ReactNode; catalog?: string; link: LinkTo }) {
  const list = useRef<HTMLDivElement>(null);
  const { t } = shows;
  const sorted = [...apps].sort((a, b) => a.name.localeCompare(b.name));
  const shelves = [
    ...Object.entries(t.categories).map(([key, label]) => ({ key, label, apps: sorted.filter((app) => app.category === key) })),
    { key: "other", label: t.catOther, apps: sorted.filter((app) => !Object.hasOwn(t.categories, app.category)) },
  ].filter((shelf) => shelf.apps.length > 0 || shelf.key === "help");
  return (
    <div className="ex-explore" data-deploy-check="explore">
      <header className="ex-explore-head">
        <div className="ex-explore-intro">
          <h1>{STORE_NAME}</h1>
          <p>{t.exploreText}</p>
        </div>
        {end}
      </header>
      <Featured apps={apps} t={t} link={link} onDetails={shows.onDetails} shelves={() => list.current?.scrollIntoView({ block: "start" })} />
        <div ref={list} className="ex-explore-shelves">
          {shelves.map(({ key, ...shelf }) => (
            <Rows key={key} id={`ex-apps-${key}`} {...shelf} {...shows} docs={key === "help" ? link("/docs") : undefined} />
          ))}
          {/* The list itself, as the file Alto reads it from. */}
          {catalog && (
            <p className="ex-catalog">
              <a href={catalog} target="_blank" rel="noreferrer">
                catalog.json
              </a>
            </p>
          )}
        </div>
    </div>
  );
}

/** Apps under a heading. */
function Rows({ id, label, apps, docs, ...shows }: Shows & { id: string; label: string; apps: App[]; docs?: ReturnType<LinkTo> }) {
  return (
    <section className="ex-explore-section" aria-labelledby={id}>
      <h2 id={id}>{label}</h2>
      <ul className="ex-rows">
        {docs && (
          <li className="ex-row">
            <a className="ex-row-open" aria-label={shows.t.docs} {...docs} />
            <ListRow title={shows.t.docs} description={about(shows.t.docsText)} media={<AppIcon name={shows.t.docs} icon={new URL("/apps/docs/icon.svg", new URL(docs.href, location.href)).href} size={36} />} />
          </li>
        )}
        {apps.map((app) => (
          <Row key={app.did} app={app} {...shows} />
        ))}
      </ul>
    </section>
  );
}

/** What an app does, in a row's one line: its description up to the first full stop or colon. Its details have the rest. */
const about = (description: string) => description.replace(/^(.+?)[.:](\s.*)?$/s, "$1");

/** One app: the kit's list row (packages/ui/src/kit/list-row.tsx), but for a frame around its icon. The whole row opens its details, but for its button. */
function Row({ app, t, open, onDetails, beside, added, adding, menu }: Shows & { app: App }) {
  const button = app.soon ? null : added(app) && menu ? (
    <IconButton icon="more-horizontal" iconSize={18} label={`More for ${app.name}`} aria-haspopup="menu" aria-expanded={menu.open === app.did} onClick={(e) => menu.show(app, e.currentTarget)} />
  ) : added(app) ? (
    <IconButton icon="tick-02" iconSize={18} label={`${t.added}: ${app.name}`} onClick={() => open(app)} />
  ) : (
    <IconButton icon="add-01" iconSize={18} disabled={adding(app)} label={`${t.add} ${app.name}`} onClick={() => open(app)} />
  );
  const action = button && (
    <span className="ex-act">
      {button}
      <Tooltip>{!added(app) ? t.add : menu ? "More" : t.added}</Tooltip>
    </span>
  );
  return (
    <li className="ex-row">
      <button type="button" className="ex-row-open" aria-label={app.team ? `${app.name}, Dev` : app.name} {...(beside ? { "aria-expanded": beside.open === app.did } : { "aria-haspopup": "dialog" as const })} onClick={() => onDetails(app)} />
      <ListRow title={app.team ? <Dev name={app.name} onPress={() => onDetails(app)} /> : <span translate="no">{app.name}</span>} description={about(app.description)} media={<AppIcon name={app.name} {...(app.icon && { icon: app.icon })} size={36} />} action={action} />
    </li>
  );
}

/** The name of an app that isn't in everyone's list, with a dot: what it is shows as the pointer is on it. */
const Dev = ({ name, onPress }: { name: string; onPress: () => void }) => (
  <span className="ex-dev">
    <span translate="no">{name}</span>
    {/* Over the row's own button, so it does as that does. */}
    <i onClick={onPress}>
      <Tooltip>Dev</Tooltip>
    </i>
  </span>
);
