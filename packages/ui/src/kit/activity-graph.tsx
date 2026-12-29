// A graph of activity, as Base has it: a square for each day, in columns of weeks, darker the more happened on it. Drawn
// with chart.css. An entry of its own, so an app without one doesn't load it.
import { Tip } from "./overlays/tip";

const DAY = 86_400_000;
const MONTH = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
const DATE = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });
const LEVELS = [0, 1, 2, 3, 4];

/**
 * `data`: how many on each day, oldest first, the last of them on `end`: today, unless it says. `noun`: what is counted,
 * as one and as many. A week is a column from Monday down. Too wide for its place, it scrolls, and shows the newest weeks.
 */
export function ActivityGraph({ title, data, end = new Date(), noun }: { title: string; data: number[]; end?: Date; noun: [one: string, many: string] }) {
  const first = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) - (data.length - 1) * DAY;
  // The days of the first week that are before the first day: their squares are left out.
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const weeks = Math.ceil((lead + data.length) / 7);
  const most = Math.max(1, ...data);
  const says = `${data.reduce((sum, n) => sum + n, 0).toLocaleString("en")} in the last ${Math.round(data.length / 7)} weeks`;
  // A month is named over the first week that starts in it, but for the first column's where the next one is named too:
  // a name is wider than a column, and they would run together. The newest week's ends with it, so it isn't cut off.
  const month = (week: number) => MONTH.format(first + (week * 7 - lead) * DAY);
  const named = (week: number) => (week === 0 ? weeks === 1 || month(1) === month(0) : month(week) !== month(week - 1));
  return (
    <div className="activity">
      <div className="activity-head">
        <span className="activity-title">{title}</span>
        <span className="activity-total">{says}</span>
      </div>
      <div className="activity-body">
        <div className="activity-days" aria-hidden>
          {["Mon", "", "Wed", "", "Fri", "", "Sun"].map((day, i) => (
            <span key={i}>{day}</span>
          ))}
        </div>
        <div className="activity-scroll">
          <div className="activity-weeks">
            <div className="activity-months" aria-hidden>
              {Array.from({ length: weeks }, (_, week) => (
                <span key={week}>{named(week) && month(week)}</span>
              ))}
            </div>
            <div className="activity-grid" role="img" aria-label={`${title}: ${says}`}>
              {Array.from({ length: lead }, (_, i) => (
                <span key={-i - 1} className="activity-cell is-empty" />
              ))}
              {data.map((n, i) => (
                <Tip key={i} label={`${n ? n.toLocaleString("en") : "No"} ${noun[n === 1 ? 0 : 1]} on ${DATE.format(first + i * DAY)}`}>
                  <span className="activity-cell" data-level={n && Math.min(4, Math.ceil((n / most) * 4))} />
                </Tip>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="activity-legend" aria-hidden>
        <span>Less</span>
        {LEVELS.map((level) => (
          <span key={level} className="activity-cell" data-level={level} />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}
