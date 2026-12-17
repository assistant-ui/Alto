// The explore page's directory, after the design system's Explore and Catalog: a title, then a section per kind of
// thing, its items as catalog rows. Search is in the bar above (Explore.tsx).
// Apps come first: every app the App Store lists (./store-apps.ts), a shelf a category. The sections after are its children.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import apps from "virtual:store-apps";
import type { App } from "./AppDetails";
import { AppIcon } from "./AppIcon";
import { IconButton } from "./ds";
import type { Strings } from "./strings";

/** The shelves, in order: an app's `category` in the catalog, and the shelf's name. An app with another category is on the last. */
const CATEGORIES = ["create", "voice", "accounts", "agents", "developer", "system"] as const;

/** `open`: where an app's add button goes (Home, or sign-in first: the store is in Home). `onDetails`: its row was pressed. */
type Shows = { t: Strings; open: () => void; onDetails: (app: App) => void };

/** `children`: the sections after the apps. */
export function Apps({ children, ...shows }: Shows & { children?: ReactNode }) {
  const { t } = shows;
  const labels: Record<string, string> = { create: t.catCreate, voice: t.catVoice, accounts: t.catAccounts, agents: t.catAgents, developer: t.catDeveloper, system: t.catSystem };
  const known = new Set<string>(CATEGORIES);
  const shelves = [...CATEGORIES.map((key) => ({ key, label: labels[key]!, apps: apps.filter((app) => app.category === key) })), { key: "other", label: t.catOther, apps: apps.filter((app) => !known.has(app.category)) }].filter((shelf) => shelf.apps.length);
  return (
    <div className="ex-explore">
      <header className="ex-explore-head">
        <div className="ex-explore-intro">
          <h1>{t.explore}</h1>
          <p>{t.exploreText}</p>
        </div>
      </header>
      <div id="ex-apps" className="ex-explore-shelves">
        {shelves.map((shelf) => (
          <Shelf key={shelf.key} id={`ex-apps-${shelf.key}`} label={shelf.label} apps={shelf.apps} {...shows} />
        ))}
      </div>
      {children}
    </div>
  );
}

/** One category's apps. */
function Shelf({ id, label, apps, t, open, onDetails }: Shows & { id: string; label: string; apps: App[] }) {
  // The rows are a carousel: three rows by two columns a view (one column on a phone), paged by a swipe or the arrows.
  const track = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const read = () => setEdge({ start: el.scrollLeft < 2, end: el.scrollLeft > el.scrollWidth - el.clientWidth - 2 });
    read();
    el.addEventListener("scroll", read, { passive: true });
    const sized = new ResizeObserver(read);
    sized.observe(el);
    // A mouse drags it too, as a finger does: follow the pointer, then settle on a view.
    let from: { x: number; left: number } | undefined;
    let dragged = false;
    const down = (e: MouseEvent) => {
      if (e.button === 0) from = { x: e.clientX, left: el.scrollLeft };
      dragged = false;
    };
    const up = () => {
      if (from && dragged) {
        const moved = el.scrollLeft - from.left;
        const view = el.clientWidth + parseFloat(getComputedStyle(el).columnGap);
        delete el.dataset.dragging;
        el.scrollTo({ left: (Math.round(from.left / view) + (Math.abs(moved) > 40 ? Math.sign(moved) : 0)) * view, behavior: "smooth" });
      }
      from = undefined;
    };
    const move = (e: MouseEvent) => {
      if (from && e.buttons === 0) return up();
      if (!from || (!dragged && Math.abs(e.clientX - from.x) < 4)) return;
      dragged = true;
      el.dataset.dragging = "";
      el.scrollLeft = from.left - (e.clientX - from.x);
    };
    // A drag is not a press of the button it ended on.
    const click = (e: MouseEvent) => {
      if (dragged) e.stopPropagation();
      dragged = false;
    };
    // An icon would start the browser's own image drag, which ends without a mouseup.
    const still = (e: DragEvent) => e.preventDefault();
    el.addEventListener("dragstart", still);
    el.addEventListener("mousedown", down);
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("scroll", read);
      el.removeEventListener("dragstart", still);
      el.removeEventListener("mousedown", down);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      el.removeEventListener("click", click, true);
      sized.disconnect();
    };
  }, []);
  // A view is the track's width plus the gap after it, so paging lands on a view's first column.
  function page(by: 1 | -1) {
    const el = track.current;
    if (!el) return;
    const view = el.clientWidth + parseFloat(getComputedStyle(el).columnGap);
    el.scrollTo({ left: (Math.round(el.scrollLeft / view) + by) * view, behavior: "smooth" });
  }
  return (
    <section className="ex-explore-section" aria-labelledby={id}>
      <div className="ex-explore-sechead">
        <h2 id={id}>{label}</h2>
        {edge.start && edge.end ? null : (
          <div className="ex-explore-arrows">
            <IconButton icon="arrow-left-02" label={t.previous} disabled={edge.start} onClick={() => page(-1)} />
            <IconButton icon="arrow-right-02" label={t.next} disabled={edge.end} onClick={() => page(1)} />
          </div>
        )}
      </div>
      {/* Up to three rows: a shelf that fits one view fills its rows evenly across both columns. */}
      <ul className="ex-catalog-rows" ref={track} style={{ "--rows": Math.min(3, Math.ceil(apps.length / 2)), "--rows-narrow": Math.min(3, apps.length) } as CSSProperties}>
        {apps.map((app) => (
          <li key={app.name} className="ex-catalog-row">
            <AppIcon name={app.name} {...(app.icon && { icon: app.icon })} />
            <button type="button" className="ex-catalog-text" aria-haspopup="dialog" onClick={() => onDetails(app)}>
              <span className="ex-catalog-name">{app.name}</span>
              <span className="ex-catalog-desc">{app.description}</span>
            </button>
            {app.soon ? null : <IconButton icon="add-01" label={`${t.add} ${app.name}`} onClick={open} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
