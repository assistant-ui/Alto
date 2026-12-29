// For the Shiplog app (apps/shiplog). `commits` are its Commit, newest first; `days` how many landed on each day, today last, for as many weeks as there are bars to draw.
import { Column } from "diagrammatic";
import { useEffect, useState } from "react";
import { Stat } from "alto-ui/kit";
import { Chart } from "alto-ui/kit/chart";
import { useGitHub } from "./github";
import "./widget.css";
import "./shiplog-widget.css";

export type Commit = { sha: string; subject: string; person: string; at: number; url?: string };
type Week = { week: number; days: number[] };
type Said = { sha: string; html_url: string; author: { login: string } | null; commit: { message: string; committer: { date: string }; author: { name: string } } };
const DAY = 86_400_000;
const sum = (days: number[]) => days.reduce((all, one) => all + one, 0);
function ago(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1440)}d`;
}

/** `repo`: a public one on GitHub, read as it is now. An app that has its own commits gives them, and nothing is asked of GitHub. */
export default function ShiplogWidget({ repo = "vercel/next.js", days: given, commits: own, onOpen }: { repo?: string; days?: number[]; commits?: Commit[]; onOpen?: (sha: string) => void }) {
  const read = useGitHub(given && own ? undefined : repo, async (ask) => {
    const [weeks, last] = await Promise.all([ask<Week[]>("/stats/commit_activity"), ask<Said[]>("/commits?per_page=3")]);
    return {
      days: weeks.flatMap((one) => one.days.map((value, i) => ({ at: one.week * 1000 + i * DAY, value }))).filter((day) => day.at <= Date.now()).slice(-84).map((day) => day.value),
      commits: last.map((one): Commit => ({ sha: one.sha, subject: one.commit.message.split("\n")[0]!.replace(/ \(#\d+\)$/, ""), person: one.author?.login ?? one.commit.author.name, at: Date.parse(one.commit.committer.date), url: one.html_url })),
    };
  });
  // A server doesn't know what time it is for them.
  const [now, setNow] = useState<number>();
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const live = read && read !== "failed" ? read : undefined;
  const days = given ?? live?.days;
  const commits = own ?? live?.commits;
  if (read === "failed" && !days) return <div className="widget is-card shiplog-widget shiplog-widget-none">GitHub didn't answer. Try again in a while.</div>;
  if (!days || !commits || !now)
    return (
      <div className="widget is-card shiplog-widget shiplog-widget-wait" role="status" aria-label="Asking GitHub">
        <i />
        <i />
        <i />
        <i />
      </div>
    );
  /** Seven days each, the last ones up to today: a quiet Saturday is no quiet week. */
  const weeks = Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => sum(days.slice(Math.max(0, days.length - (i + 1) * 7), days.length - i * 7))).reverse();
  const [before = 0, week = 0] = weeks.slice(-2);
  const change = before ? Math.round((week / before - 1) * 100) : 0;
  // The bars are too close for words under them, so the pointer says which week.
  const words = (i: number) => (i === weeks.length - 1 ? "This week" : i === weeks.length - 2 ? "Last week" : `${weeks.length - 1 - i} weeks ago`);
  return (
    <div className="widget is-card shiplog-widget">
      <div className="shiplog-widget-top">
        <Stat label={own ? "Shipped this week" : `${repo.split("/")[1]} this week`} value={String(week)} change={change ? `${Math.abs(change)}%` : undefined} up={change > 0} />
        <Chart tip={(i) => weeks[i] !== undefined && `${words(i)}: ${weeks[i]}`}>{(width) => <Column title="Commits in each of the last weeks" items={weeks.map((value, i) => ({ label: " ".repeat(i + 1), value }))} width={width} height={76} />}</Chart>
      </div>
      <ul>
        {commits.slice(0, 3).map((one) => (
          <li key={one.sha}>
            <a href={one.url} target="_blank" rel="noreferrer" onClick={(e) => onOpen && (e.preventDefault(), onOpen(one.sha))}>
              <span>{one.subject}</span>
              <small>{ago(now - one.at)}</small>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
