// What a repository's history adds up to, drawn: commits over time as
// columns, the languages as one bar split into parts, and the people who
// made it. Every number a mark shows is also in text or a table.
import type { Activity, Contributor, LanguageBytes } from "./git";
import { languageColor } from "./languages";
import { avatar, el, plural, when } from "./ui";

const DAY = 86_400_000;

// --- Languages

/** The share each language has, with the small ones folded into Other. */
function shares(langs: LanguageBytes[], top: number) {
  const total = langs.reduce((n, l) => n + l.bytes, 0);
  if (!total) return [];
  const kept = langs.slice(0, top).filter((l) => l.bytes / total >= 0.001);
  const other = total - kept.reduce((n, l) => n + l.bytes, 0);
  const out = kept.map((l) => ({ name: l.name, bytes: l.bytes, share: l.bytes / total, color: languageColor(l.name) }));
  if (other > 0) out.push({ name: "Other", bytes: other, share: other / total, color: "var(--other)" });
  return out;
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

/** One thin bar split by language, and its legend. */
export function languageBar(langs: LanguageBytes[], { top = 6, bytes = false } = {}): HTMLElement {
  const parts = shares(langs, top);
  if (!parts.length) return el("p", { className: "muted small" }, "No code to count yet.");
  const bar = el("div", { className: "lang-bar", role: "img", ariaLabel: parts.map((p) => `${p.name} ${percent(p.share)}`).join(", ") });
  for (const p of parts) {
    const part = el("span", { title: `${p.name} ${percent(p.share)}` });
    part.style.flexGrow = String(p.share);
    part.style.background = p.color;
    bar.append(part);
  }
  const legend = el(
    "ul",
    { className: "lang-legend" },
    ...parts.map((p) => {
      const dot = el("span", { className: "dot", ariaHidden: "true" });
      dot.style.background = p.color;
      return el("li", {}, dot, el("span", { className: "lang-name" }, p.name), el("span", { className: "muted" }, percent(p.share)), bytes && el("span", { className: "muted small" }, sizeText(p.bytes)));
    }),
  );
  return el("div", { className: "langs" }, bar, legend);
}

const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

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

/** Commits per day, week, month or year, whichever gives a readable number of columns from the first commit to now. */
export function bucketize(days: [number, number][], now = Date.now()): { unit: Unit; buckets: Bucket[] } {
  const today = Math.floor(now / DAY);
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
  return { unit, buckets };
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
export function commitsChart(activity: Activity, now = Date.now()): HTMLElement {
  const { unit, buckets } = bucketize(activity.days, now);
  const max = Math.max(0, ...buckets.map((b) => b.commits));
  const ts = ticks(max);
  const top = ts[ts.length - 1];
  const every = Math.max(1, Math.ceil(buckets.length / 8));
  const tip = el("div", { className: "tip", hidden: true, role: "status" });
  const grid = el(
    "div",
    { className: "grid", ariaHidden: "true" },
    ...ts.map((v) => {
      const line = el("div", { className: "tick" }, el("span", {}, v.toLocaleString("en")));
      line.style.bottom = `${(v / top) * 100}%`;
      return line;
    }),
  );
  const cols = el("div", { className: "cols" });
  cols.style.gridTemplateColumns = `repeat(${buckets.length}, 1fr)`;
  const xs = el("div", { className: "xaxis", ariaHidden: "true" });
  xs.style.gridTemplateColumns = `repeat(${buckets.length}, 1fr)`;
  const chart = el("div", { className: "chart" });
  buckets.forEach((b, i) => {
    const label = `${plural(b.commits, "commit")}, ${b.long}`;
    const bar = el("span", { className: "col-bar" });
    bar.style.height = `${(b.commits / top) * 100}%`;
    const col = el("div", { className: "col", tabIndex: 0, ariaLabel: label }, bar);
    const show = () => {
      tip.replaceChildren(el("strong", {}, plural(b.commits, "commit")), el("span", {}, b.long));
      tip.hidden = false;
      // Above the column's bar, kept inside the chart.
      const box = chart.getBoundingClientRect();
      const r = bar.getBoundingClientRect();
      const x = r.left + r.width / 2 - box.left;
      tip.style.left = `${Math.min(Math.max(x, 70), box.width - 70)}px`;
      tip.style.top = `${r.top - box.top - 8}px`;
      col.classList.add("hover");
    };
    const hide = () => {
      tip.hidden = true;
      col.classList.remove("hover");
    };
    col.addEventListener("pointerenter", show);
    col.addEventListener("pointerleave", hide);
    col.addEventListener("focus", show);
    col.addEventListener("blur", hide);
    cols.append(col);
    // Labels on a few columns, counted back from the newest so now is labeled.
    xs.append(el("span", {}, (buckets.length - 1 - i) % every === 0 ? b.short : ""));
  });
  const per = { day: "day", week: "week", month: "month", year: "year" }[unit];
  chart.append(el("div", { className: "plot" }, grid, cols), xs, tip);
  chart.setAttribute("role", "group");
  chart.ariaLabel = `Commits per ${per}`;
  const table = el(
    "details",
    { className: "as-table" },
    el("summary", {}, "Show as a table"),
    el(
      "table",
      {},
      el("thead", {}, el("tr", {}, el("th", {}, per[0].toUpperCase() + per.slice(1)), el("th", { className: "num" }, "Commits"))),
      el("tbody", {}, ...buckets.filter((b) => b.commits).reverse().map((b) => el("tr", {}, el("td", {}, b.long), el("td", { className: "num" }, b.commits.toLocaleString("en"))))),
    ),
  );
  return el("div", { className: "commits-chart" }, el("p", { className: "muted small chart-sub" }, `Commits per ${per}, from the first commit to now`), chart, table);
}

// --- People

/** The people with the most commits: a row each with their share of the history. */
export function contributorsList(people: Contributor[], total: number, { limit = Infinity, detailed = false } = {}): HTMLElement {
  const list = el("ol", { className: detailed ? "people detailed" : "people" });
  const most = people[0]?.commits ?? 1;
  for (const [i, p] of people.slice(0, limit).entries()) {
    const share = el("span", { className: "share", ariaHidden: "true" }, el("span", {}));
    (share.firstElementChild as HTMLElement).style.width = `${(p.commits / most) * 100}%`;
    list.append(
      el(
        "li",
        {},
        detailed && el("span", { className: "rank muted" }, `#${i + 1}`),
        avatar(p.name, p.email, detailed ? 32 : 24),
        el("span", { className: "who" }, el("span", { className: "person" }, p.name), detailed && el("span", { className: "muted small" }, p.email)),
        detailed && share,
        el("span", { className: "commits muted", title: `${Math.round((p.commits / total) * 100)}% of commits` }, plural(p.commits, "commit")),
        detailed && el("span", { className: "span muted small" }, "first ", when(p.first), ", latest ", when(p.last)),
      ),
    );
  }
  return list;
}
