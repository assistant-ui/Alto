// The explore page's directory, after the design system's Explore and Catalog: "Today" and the date, three cards (./today.tsx),
// then every app the store lists by name, as catalog rows under their categories, and what Alto is beside its video at the end. A press on
// an app's row opens its details in a sheet. Search is in the bar above.
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import type { App } from "./app-details";
import { AppIcon } from "./app-icon";
import { IdeaCard } from "./idea-card";
import { IconButton, ListRow, Tooltip } from "./ds";
import type { Strings } from "./strings";
import { Today } from "./today";
import { VideoCard } from "./video-card";
import { newDid } from "../app-moves";

export type Catalog = { href: string; icon: ReactNode };

/** A link to one of Alto's pages by its path: a page of the shell's or the landing page's own, or, in the Explore app, a tab of the browser. */
export type LinkTo = (path: string) => { href: string; onClick?: (e: MouseEvent) => void; target?: "_blank" };

/** An app's menu, where there is one: `open` is whose is up, by its DID, and `show` opens it under the row's button. */
export interface AppMenu {
  open?: string;
  show: (app: App, button: HTMLElement) => void;
}

/** `open`: where an app's add button goes (Home, or sign-in first: the store is in Home). `onDetails`: its row was pressed. `added`: whether an app is the person's already: its button has its menu, or with no `menu` is a tick, and opens it. */
type Shows = { t: Strings; open: (app: App) => void; onDetails: (app: App) => void; added: (app: App) => boolean; /** An app is being added: its button waits. */ adding: (app: App) => boolean; /** Whether an app's row says that it works without an account: for somebody who has none. */ noAccount?: (app: App) => boolean; /** An app's details open beside the page, and not over it: whose are, by its DID. */ beside?: { open?: string }; menu?: AppMenu };

/**
 * `apps`: what is listed. `end`: a button at the end of the title's row (the Explore app has its search there).
 * `catalog`: where the list itself is, as data, for whoever may read it.
 * `link`: a link to one of Alto's pages: the docs and catalog go under Coding, or Other if there's no Coding. `lang`: the language `t` is in, for the date.
 */
export function Apps({ apps, lang, end, catalog, link, ...shows }: Shows & { apps: App[]; lang: string; end?: ReactNode; catalog?: Catalog; link: LinkTo }) {
  const { t } = shows;
  const day = useDay();
  const sorted = [...apps].sort((a, b) => a.name.localeCompare(b.name));
  const docsShelf = Object.hasOwn(t.categories, "coding") ? "coding" : "other";
  const shelves = [
    ...Object.entries(t.categories).map(([key, label]) => ({ key, label, apps: sorted.filter((app) => app.category === key) })),
    { key: "other", label: t.catOther, apps: sorted.filter((app) => !Object.hasOwn(t.categories, app.category)) },
  ].filter((shelf) => shelf.apps.length > 0 || shelf.key === docsShelf);
  return (
    <div className="ex-explore">
      <header className="ex-explore-head">
        <h1>{t.today}</h1>
        <p>{dateIn(lang, day)}</p>
        {end}
      </header>
      <Today day={day} apps={apps} open={shows.open} added={shows.added} adding={shows.adding} link={link} />
      {shelves.map(({ key, ...shelf }) => (
        <Rows key={key} id={`ex-apps-${key}`} {...shelf} {...shows} {...(key === docsShelf && { docs: link("/docs"), catalog })} />
      ))}
      <VideoCard site={link("/explore").href} beside={<IdeaCard />} />
    </div>
  );
}

/** Today, as it began here. It turns with the day while the page is open. */
function useDay(): Date {
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    const timer = setInterval(() => setDay(new Date().toDateString()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return new Date(day);
}

/** A day in `lang`, as the browser's own region writes it. */
function dateIn(lang: string, day: Date): string {
  const locale = navigator.languages.find((l) => l.toLowerCase().split("-")[0] === lang) ?? lang;
  return day.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" });
}

/** Apps under a heading. */
function Rows({ id, label, apps, docs, catalog, ...shows }: Shows & { id: string; label: string; apps: App[]; docs?: ReturnType<LinkTo>; catalog?: Catalog }) {
  return (
    <section className="ex-explore-section" aria-labelledby={id}>
      <h2 id={id}>{label}</h2>
      <ul className="ex-rows">
        {docs && (
          <li className="ex-row">
            <a className="ex-row-open" aria-label={shows.t.docs} {...docs} />
            <ListRow title={shows.t.docs} description={about(shows.t.docsText)} media={<AppIcon did={newDid("docs")} name={shows.t.docs} icon={new URL("/apps/docs/icon.svg", new URL(docs.href, location.href)).href} size={36} />} />
          </li>
        )}
        {apps.map((app) => (
          <Row key={app.did} app={app} {...shows} />
        ))}
        {/* The list itself, as the file Alto reads it from. */}
        {catalog && (
          <li className="ex-row">
            <a className="ex-row-open" aria-label="catalog.json" href={catalog.href} target="_blank" rel="noreferrer" />
            <ListRow title={<span translate="no">catalog.json</span>} description={shows.t.catalogText} media={<span className="ex-fileicon">{catalog.icon}</span>} />
          </li>
        )}
      </ul>
    </section>
  );
}

/** What an app does, in a row's one line: its description up to the first full stop or colon. Its details have the rest. */
const about = (description: string) => description.replace(/^(.+?)[.:](\s.*)?$/s, "$1");

/** One app: the kit's list row, but for a frame around its icon. The whole row opens its details, but for its button. */
function Row({ app, t, open, onDetails, beside, added, adding, noAccount, menu }: Shows & { app: App }) {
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
      <ListRow title={app.team ? <Dev name={app.name} onPress={() => onDetails(app)} /> : <span translate="no">{app.name}</span>} description={noAccount?.(app) ? <span className="ex-whole">{about(app.description)} · {t.noAccount}</span> : about(app.description)} media={<AppIcon did={app.did} name={app.name} {...(app.icon && { icon: app.icon })} size={36} />} action={action} />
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
