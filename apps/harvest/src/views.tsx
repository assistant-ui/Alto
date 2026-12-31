import { AppName } from "alto-ui/app-name";
import { cn, SEGMENT, SEGMENT_ON, SEGMENTS } from "alto-ui";
import type { ReactNode } from "react";
import type { Dashboard, Item, Source, State } from "../backend/src/model";

/** `agent`: a state only an agent sets, shown while it has items (or is the one showing). */
export const FILTERS: { state: State; label: string; empty: string; agent?: true }[] = [
  { state: "new", label: "New", empty: "Nothing new." },
  { state: "needs-owner", label: "Needs you", empty: "Nothing needs you.", agent: true },
  { state: "in-progress", label: "In progress", empty: "Nothing in progress.", agent: true },
  { state: "snoozed", label: "Snoozed", empty: "Nothing snoozed.", agent: true },
  { state: "park", label: "Parked", empty: "Nothing parked." },
  { state: "kill", label: "Killed", empty: "Nothing killed." },
  { state: "fixed", label: "Fixed", empty: "Nothing fixed.", agent: true },
  { state: "invalid", label: "Invalid", empty: "Nothing invalid.", agent: true },
];

const SOURCE_TABS: { source: Source; label: string }[] = [
  { source: "review", label: "Review" },
  { source: "error", label: "Errors" },
  { source: "perf", label: "Perf" },
];

/** What a tab shows: a state's items, or (errors and perf) the source's dashboard. */
export type View = State | "overview";

/** Where the page last was, so a reload opens there. */
const SAVED = "harvest:view";

export function savedView(): { source: Source; view: View } {
  try {
    const v = JSON.parse(localStorage.getItem(SAVED) ?? "null") as { source?: unknown; view?: unknown } | null;
    if (v && SOURCE_TABS.some((t) => t.source === v.source) && (v.view === "overview" || FILTERS.some((f) => f.state === v.view))) return { source: v.source as Source, view: v.view as View };
  } catch {
    // Storage is off: start on Review.
  }
  return { source: "review", view: "new" };
}

export function saveView(source: Source, view: View) {
  try {
    localStorage.setItem(SAVED, JSON.stringify({ source, view }));
  } catch {
    // Storage is off: the page opens on Review next time.
  }
}

export function ViewHeader({
  source,
  view,
  counts,
  sources,
  onShow,
  children,
}: {
  source: Source;
  view: View;
  counts?: Record<State, number>;
  sources?: Record<Source, number>;
  onShow: (source: Source, view: View) => void;
  children?: ReactNode;
}) {
  const cases = source !== "review";
  return (
    <header className="sticky top-0 z-10 border-b bg-background">
      <div className="flex h-bar items-center gap-4 px-gutter">
        <h1 className="text-title"><AppName /></h1>
        <nav aria-label="Source" className={cn(SEGMENTS, "min-w-0 overflow-x-auto")}>
          {SOURCE_TABS.map((t) => (
            <button key={t.source} type="button" aria-pressed={t.source === source} className={cn(SEGMENT, "whitespace-nowrap", t.source === source && SEGMENT_ON)} onClick={() => onShow(t.source, t.source === "review" ? "new" : "overview")}>
              {t.label}
              {sources?.[t.source] ? <span className="ml-1.5 text-muted-foreground tabular-nums">{sources[t.source]}</span> : null}
            </button>
          ))}
        </nav>
      </div>
      <nav aria-label="Show" className="flex h-subbar items-center gap-1 overflow-x-auto px-gutter">
        <div className={SEGMENTS}>
          {cases && (
            <button type="button" aria-pressed={view === "overview"} className={cn(SEGMENT, "whitespace-nowrap", view === "overview" && SEGMENT_ON)} onClick={() => onShow(source, "overview")}>
              Overview
            </button>
          )}
          {FILTERS.filter((f) => !f.agent || counts?.[f.state] || f.state === view).map((f) => (
            <button key={f.state} type="button" aria-pressed={f.state === view} className={cn(SEGMENT, "whitespace-nowrap", f.state === view && SEGMENT_ON)} onClick={() => onShow(source, f.state)}>
              {f.label}
              {counts?.[f.state] ? <span className="ml-1.5 text-muted-foreground tabular-nums">{counts[f.state]}</span> : null}
            </button>
          ))}
        </div>
      </nav>
      {children}
    </header>
  );
}

/** A source's dashboard: a count for each status (each opens its list), then what's open, what came back, what's parked. */
export function Overview({ dashboard, onShow, renderItem }: { dashboard: Dashboard; onShow: (source: Source, view: View) => void; renderItem: (item: Item) => ReactNode }) {
  const open = dashboard.counts.new + dashboard.counts["in-progress"] + dashboard.counts["needs-owner"];
  const section = (title: string, items: Item[], empty: string, total: number) => (
    <section aria-label={title} className="mt-5">
      <h2 className="flex items-baseline gap-2 border-b pb-1.5 text-meta font-medium">
        {title}
        <span className="text-muted-foreground tabular-nums">{total}</span>
      </h2>
      {items.length ? items.map(renderItem) : <p className="py-3 text-meta text-muted-foreground">{empty}</p>}
      {items.length > 0 && total > items.length && <p className="py-3 text-meta text-muted-foreground">These are the first {items.length} of {total}. Each status above opens its whole list.</p>}
    </section>
  );
  return (
    <>
      <dl aria-label="By status" className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8">
        {FILTERS.map((f) => (
          <button key={f.state} type="button" onClick={() => onShow(dashboard.source, f.state)} className="rounded-control border px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50">
            <dt className="truncate text-caption text-muted-foreground">{f.label}</dt>
            <dd className="text-body font-medium tabular-nums">{dashboard.counts[f.state]}</dd>
          </button>
        ))}
      </dl>
      {section("Open", dashboard.open, dashboard.source === "error" ? "No open error cases." : "No open slow-frame groups.", open)}
      {section("Came back", dashboard.back, "Nothing came back.", dashboard.backCount)}
      {section("Parked", dashboard.parked, "Nothing parked.", dashboard.counts.park)}
    </>
  );
}
