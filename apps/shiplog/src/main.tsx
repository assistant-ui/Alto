// Shiplog's page: a repository's commits from GitHub, through appOS's GitHub service (the person connects GitHub once
// in appOS Settings; this app never holds a token), newest or oldest first, everyone's or one person's.
// Nothing is kept: each open reads GitHub again.
import "./styles.css";
import { appos, CloudError } from "@assistant-ui/appos";
import { Button, Select } from "appos-ui";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { fromGithub, people, shown, type Commit, type GithubCommit, type Order } from "./commits";

const REPO = "assistant-ui/appOS";
const PER_PAGE = 100;
/** Pages read at once, on open and for Older commits: appOS moves a day or two of commits in 500. */
const PAGES = 5;
const WHEN = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function page(n: number): Promise<Commit[]> {
  const res = await appos.github.fetch(`/repos/${REPO}/commits?per_page=${PER_PAGE}&page=${n}`);
  if (res.status === 404 || res.status === 403) throw new Error(`GitHub didn't show ${REPO} to you. If it's private, install appOS's GitHub App on ${REPO.split("/")[0]} (appOS Settings → GitHub).`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  return ((await res.json()) as GithubCommit[]).map(fromGithub);
}

function problemText(e: unknown): string {
  if (e instanceof CloudError && (e.code === "not-connected" || e.code === "reconnect")) return "Connect GitHub in appOS Settings → GitHub, then open Shiplog again.";
  if (e instanceof CloudError && e.code === "denied") return "GitHub is off for Shiplog. Turn it on in App info.";
  if (e instanceof CloudError && e.code === "no-shell") return "Open Shiplog from appOS.";
  return e instanceof Error ? e.message : String(e);
}

// Links leave the app as new pages: a sandboxed frame's popups can't open sites that send COOP (appos.openExternal).
document.addEventListener("click", (e) => {
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || !/^https:\/\//.test(a.href)) return;
  e.preventDefault();
  void appos.openExternal(a.href).catch(() => window.open(a.href, "_blank", "noopener,noreferrer"));
});

function App() {
  const [commits, setCommits] = useState<Commit[]>();
  const [pages, setPages] = useState(0);
  /** GitHub had no more after the last page read. */
  const [end, setEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [person, setPerson] = useState("");
  const [order, setOrder] = useState<Order>("newest");

  async function load(from: number, count: number) {
    setBusy(true);
    try {
      const read = await Promise.all(Array.from({ length: count }, (_, i) => page(from + i)));
      setCommits((prev) => {
        const seen = new Set(prev?.map((c) => c.sha));
        return [...(prev ?? []), ...read.flat().filter((c) => !seen.has(c.sha))];
      });
      setPages(from + count - 1);
      setEnd(read.at(-1)!.length < PER_PAGE);
      setProblem(undefined);
    } catch (e) {
      setProblem(problemText(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void appos.setTitle(`Shiplog · ${REPO}`).catch(() => {});
    void load(1, PAGES);
  }, []);

  const everyone = useMemo(() => people(commits ?? []), [commits]);
  const list = useMemo(() => shown(commits ?? [], { person: person || undefined, order }), [commits, person, order]);
  const oldest = commits?.reduce((min, c) => Math.min(min, c.at), Infinity);

  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">
        <h1 className="text-title">Shiplog</h1>
        <span className="min-w-0 truncate font-mono text-meta text-muted-foreground">{REPO}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)} disabled={!commits} className="max-w-48">
            <option value="">Everyone</option>
            {everyone.map((p) => (
              <option key={p.person} value={p.person}>
                {p.name === p.person ? p.name : `${p.name} (${p.person})`} · {p.count}
              </option>
            ))}
          </Select>
          <Select aria-label="Order" value={order} onChange={(e) => setOrder(e.target.value as Order)} disabled={!commits}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </Select>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">
        {problem && <p className="py-3 text-meta text-destructive">{problem}</p>}
        {!commits && !problem && <p className="py-6 text-center text-muted-foreground">Reading {REPO} from GitHub…</p>}
        <ol aria-label="Commits">
          {list.map((c) => (
            <li key={c.sha} className="flex items-baseline gap-3 border-b py-2">
              <a href={c.url} className="shrink-0 font-mono text-meta text-muted-foreground hover:text-foreground">
                {c.sha.slice(0, 7)}
              </a>
              <span className="min-w-0 flex-1 truncate" title={c.subject}>
                {c.subject}
              </span>
              <span className="hidden max-w-32 shrink-0 truncate text-meta text-muted-foreground sm:inline">{c.name}</span>
              <time dateTime={new Date(c.at).toISOString()} className="w-28 shrink-0 text-right text-meta text-muted-foreground tabular-nums">
                {WHEN.format(c.at)}
              </time>
            </li>
          ))}
        </ol>
        {commits && (
          <footer className="flex items-center gap-3 pt-4 pb-8 text-meta text-muted-foreground">
            <span>
              {list.length} of {commits.length} commits{oldest !== undefined && oldest !== Infinity && `, since ${new Date(oldest).toLocaleDateString()}`}
            </span>
            {!end && (
              <Button variant="secondary" size="sm" className="ml-auto" disabled={busy} onClick={() => void load(pages + 1, PAGES)}>
                Older commits
              </Button>
            )}
          </footer>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
