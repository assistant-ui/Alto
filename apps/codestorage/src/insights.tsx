// What a repository's history adds up to, drawn: commits over time as
// columns, the languages as one bar split into parts, and the people who
// made it. Every number a mark shows is also in text or a table.
import { cn } from "alto-ui";
import { useRef, useState } from "react";
import { showMarks } from "alto-ui/hidden-marks";
import { formatSize } from "alto-ui/files";
import type { Activity, Contributor, LanguageBytes } from "../shared/history";
import { languageColor } from "../shared/languages";
import { Avatar, NOTE, plural, When, whoOf } from "./ui";

const DAY = 86_400_000;

// --- Languages

/** The share each language has, with the small ones folded into Other. */
function shares(langs: LanguageBytes[], top: number) {
  const total = langs.reduce((n, l) => n + l.bytes, 0);
  if (!total) return [];
  const kept = langs.slice(0, top).filter((l) => l.bytes / total >= 0.001);
  const other = total - kept.reduce((n, l) => n + l.bytes, 0);
  const out = kept.map((l) => ({ name: l.name, bytes: l.bytes, share: l.bytes / total, color: languageColor(l.name) }));
  if (other > 0) out.push({ name: "Other", bytes: other, share: other / total, color: "var(--muted-foreground)" });
  return out;
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
/** One thin bar split by language, and its legend. */
export function LanguageBar({ langs, top = 6, bytes = false }: { langs: LanguageBytes[]; top?: number; bytes?: boolean }) {
  const parts = shares(langs, top);
  if (!parts.length) return <p className={NOTE}>No code to count yet.</p>;
  return (
    <div className="grid gap-3">
      <div role="img" aria-label={parts.map((p) => `${p.name} ${percent(p.share)}`).join(", ")} className="flex h-2 gap-0.5 overflow-hidden rounded-full">
        {parts.map((p) => (
          <span key={p.name} title={`${p.name} ${percent(p.share)}`} style={{ flexGrow: p.share, background: p.color }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-meta">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full" style={{ background: p.color }} />
            <span className="font-medium">{p.name}</span>
            <span className="text-muted-foreground">{percent(p.share)}</span>
            {bytes && <span className="text-muted-foreground">{formatSize(p.bytes)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- Commits over time

interface Bucket {
  start: number;
  commits: number;
  /** Under the column, when there's room. */
  short: string;
  /** In the tooltip and table. */
  long: string;
}

type Unit = "day" | "week" | "month" | "year";

const fmt = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleDateString("en", { timeZone: "UTC", ...o });

/** How far back the columns begin: a commit's author may have written any date, and one thousands of years ago would make as many columns. */
const FARTHEST = 100 * 365;

/** Commits per day, week, month or year, whichever gives a readable number of columns from the first commit to now. */
function bucketize(all: [number, number][]): { unit: Unit; buckets: Bucket[]; cut: boolean } {
  const now = new Date();
  let today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY;
  // Made where it is tomorrow already.
  if (all.some(([d]) => d === today + 1)) today++;
  const days = all.filter(([d]) => d >= today - FARTHEST);
  const first = Math.min(days[0]?.[0] ?? today, today);
  const span = today - first + 1;
  const unit: Unit = span <= 31 ? "day" : span <= 7 * 53 ? "week" : span <= 31 * 120 ? "month" : "year";
  const keyOf = (d: number): number => {
    if (unit === "day") return d;
    if (unit === "week") return d - ((d + 4) % 7); // the Sunday it starts on
    const date = new Date(d * DAY);
    return unit === "month" ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / DAY : Date.UTC(date.getUTCFullYear(), 0, 1) / DAY;
  };
  const next = (k: number): number => {
    if (unit === "day") return k + 1;
    if (unit === "week") return k + 7;
    const date = new Date(k * DAY);
    return unit === "month" ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY : Date.UTC(date.getUTCFullYear() + 1, 0, 1) / DAY;
  };
  const counts = new Map<number, number>();
  for (const [d, n] of days) counts.set(keyOf(d), (counts.get(keyOf(d)) ?? 0) + n);
  // At least two weeks of days, so a new repository's first day isn't one wide column.
  let k = keyOf(unit === "day" ? Math.min(first, today - 13) : first);
  const buckets: Bucket[] = [];
  for (; k <= today; k = next(k)) {
    const ms = k * DAY;
    const long =
      unit === "day"
        ? fmt(ms, { weekday: "short", month: "short", day: "numeric", year: "numeric" })
        : unit === "week"
          ? `Week of ${fmt(ms, { month: "short", day: "numeric", year: "numeric" })}`
          : unit === "month"
            ? fmt(ms, { month: "long", year: "numeric" })
            : fmt(ms, { year: "numeric" });
    const short = unit === "year" ? fmt(ms, { year: "numeric" }) : unit === "month" ? fmt(ms, { month: "short", year: "2-digit" }) : fmt(ms, { month: "short", day: "numeric" });
    buckets.push({ start: ms, commits: counts.get(k) ?? 0, short, long });
  }
  return { unit, buckets, cut: days.length < all.length };
}

/** Clean ticks from 0 past `max`: steps of 1, 2 or 5 times a power of ten. */
function ticks(max: number): number[] {
  const raw = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const out: number[] = [];
  for (let v = 0; v <= top; v += step) out.push(v);
  return out;
}

/** Columns of commits per period, with a tooltip on each and a table under it. */
export function CommitsChart({ activity }: { activity: Activity }) {
  const { unit, buckets, cut } = bucketize(activity.days);
  const max = Math.max(0, ...buckets.map((b) => b.commits));
  const ts = ticks(max);
  const top = ts[ts.length - 1]!;
  const every = Math.max(1, Math.ceil(buckets.length / 8));
  const chart = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ i: number; left: number; top: number }>();
  const cols = { gridTemplateColumns: `repeat(${buckets.length}, 1fr)` };
  const show = (i: number, bar: HTMLElement) => {
    // Above the column's bar, kept inside the chart.
    const box = chart.current!.getBoundingClientRect();
    const r = bar.getBoundingClientRect();
    const x = r.left + r.width / 2 - box.left;
    setTip({ i, left: Math.min(Math.max(x, 70), box.width - 70), top: r.top - box.top - 8 });
  };
  const shown = tip && buckets[tip.i];
  return (
    <div>
      <p className={cn(NOTE, "mb-3")}>{`Commits per ${unit}, ${cut ? "in the last 100 years" : "from the first commit to now"}`}</p>
      <div ref={chart} role="group" aria-label={`Commits per ${unit}`} className="relative">
        <div className="relative ml-8 h-44">
          <div aria-hidden className="absolute inset-0">
            {ts.map((v) => (
              <div key={v} className="absolute inset-x-0 border-t border-dashed border-foreground/[0.08]" style={{ bottom: `${(v / top) * 100}%` }}>
                <span className="absolute -left-8 w-6 -translate-y-1/2 text-right text-caption text-muted-foreground tabular-nums">{v.toLocaleString("en")}</span>
              </div>
            ))}
          </div>
          <div className="relative grid h-full items-end gap-0.5" style={cols}>
            {buckets.map((b, i) => (
              <div
                key={b.start}
                tabIndex={0}
                aria-label={`${plural(b.commits, "commit")}, ${b.long}`}
                className="group flex h-full items-end outline-none"
                onPointerEnter={(e) => show(i, e.currentTarget.firstElementChild as HTMLElement)}
                onPointerLeave={() => setTip(undefined)}
                onFocus={(e) => show(i, e.currentTarget.firstElementChild as HTMLElement)}
                onBlur={() => setTip(undefined)}
              >
                <span className="mx-auto w-full max-w-5 rounded-t-[3px] bg-brand/70 group-hover:bg-brand group-focus-visible:bg-brand" style={{ height: `${(b.commits / top) * 100}%` }} />
              </div>
            ))}
          </div>
        </div>
        <div aria-hidden className="mt-1.5 ml-8 grid gap-0.5 text-caption text-muted-foreground" style={cols}>
          {buckets.map((b, i) => (
            <span key={b.start} className="overflow-visible text-center whitespace-nowrap">
              {(buckets.length - 1 - i) % every === 0 ? b.short : ""}
            </span>
          ))}
        </div>
        {shown && (
          <div role="status" className="pointer-events-none absolute z-10 grid -translate-x-1/2 whitespace-nowrap -translate-y-full gap-0.5 rounded-control bg-popover px-2.5 py-1.5 text-meta text-muted-foreground shadow-md ring-1 ring-foreground/10" style={{ left: tip.left, top: tip.top }}>
            <strong className="text-body text-foreground">{plural(shown.commits, "commit")}</strong>
            <span>{shown.long}</span>
          </div>
        )}
      </div>
      <details className="mt-3.5">
        <summary className={cn(NOTE, "cursor-pointer")}>Show as a table</summary>
        <table className="mt-2 w-full text-meta">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="py-1.5 font-medium">{unit[0]!.toUpperCase() + unit.slice(1)}</th>
              <th className="py-1.5 text-right font-medium">Commits</th>
            </tr>
          </thead>
          <tbody>
            {buckets
              .filter((b) => b.commits)
              .reverse()
              .map((b) => (
                <tr key={b.start} className="border-b last:border-b-0">
                  <td className="py-1.5">{b.long}</td>
                  <td className="py-1.5 text-right tabular-nums">{b.commits.toLocaleString("en")}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

// --- People

/** The people with the most commits: a row each with their share of the history. */
export function ContributorsList({ people, total, limit = Infinity, detailed = false }: { people: Contributor[]; total: number; limit?: number; detailed?: boolean }) {
  const most = people[0]?.commits ?? 1;
  return (
    <ol className={cn("grid", detailed ? "divide-y divide-foreground/[0.06]" : "gap-2")}>
      {people.slice(0, limit).map((p, i) => (
        <li key={p.email || p.name} className={cn("flex items-center gap-2.5", detailed && "flex-wrap px-4 py-2.5")}>
          {detailed && <span className="w-7 text-meta text-muted-foreground tabular-nums">{`#${i + 1}`}</span>}
          <Avatar name={p.name} email={p.email} size={detailed ? 32 : 24} />
          <span className="grid min-w-0 flex-1">
            <span className="truncate font-medium">{whoOf(p)}</span>
            {detailed && <span className="truncate text-meta text-muted-foreground">{showMarks(p.email)}</span>}
          </span>
          {detailed && (
            <span aria-hidden className="h-1.5 w-28 overflow-hidden rounded-full bg-foreground/[0.06] max-sm:hidden">
              <span className="block h-full rounded-full bg-brand/70" style={{ width: `${(p.commits / most) * 100}%` }} />
            </span>
          )}
          <span className="text-meta whitespace-nowrap text-muted-foreground tabular-nums" title={`${Math.round((p.commits / total) * 100)}% of commits`}>
            {plural(p.commits, "commit")}
          </span>
          {detailed && (
            <span className="basis-full pl-[4.75rem] text-meta text-muted-foreground sm:basis-auto sm:pl-0">
              first <When ms={p.first} />, latest <When ms={p.last} />
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
