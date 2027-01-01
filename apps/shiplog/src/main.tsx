// Shiplog's page: a repository's commits, drawn as GitHub's commit list is (a timeline, a dot per commit, grouped by
// day, subject over person and how long ago), newest or oldest first, everyone's or one person's. It opens on the
// index in the person's home file and brings it up to date from GitHub, through
// Alto's GitHub service: the person connects GitHub once in Alto Settings, and this app never holds a token.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { Button, Select } from "alto-ui";
import { ago } from "alto-ui/ago";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { canWrite } from "alto-ui/live";
import { useMinute } from "alto-ui/use-minute";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { byDay, fromGithub, people, shown, type Commit, type GithubCommit, type Order } from "../shared/commits";
import { INDEX_PAGE, PER_PAGE, sync, type Github, type Index, type IndexStore } from "../shared/sync";

const REPO = "assistant-ui/alto";
/** Where each person's index of it is kept: the repo's name when the index was made, before the rename (Dec 17). A stored key never changes. */
const INDEX_KEY = "assistant-ui/appOS";
const DAY = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

/** GitHub's answer at `path` in the repository; `missing`, if given, for a 404. */
async function get<T>(path: string, missing?: T): Promise<T> {
  const res = await alto.github.fetch(`/repos/${REPO}${path}`);
  if (res.status === 404 && missing !== undefined) return missing;
  // GitHub's rate limits answer 403 too.
  if (res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(await res.text())))) throw new Error("GitHub's rate limit was reached. Try again in a few minutes.");
  if (res.status === 404 || res.status === 403) throw new Error(`GitHub didn't show ${REPO} to you. If it's private, install Alto's GitHub App on ${REPO.split("/")[0]} (Alto Settings → Connections).`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  return (await res.json()) as T;
}

const github: Github = {
  head: async () => (await get<GithubCommit[]>("/commits?per_page=1"))[0]!.sha,
  history: async (sha, page) => (await get<GithubCommit[]>(`/commits?sha=${sha}&per_page=${PER_PAGE}&page=${page}`)).map(fromGithub),
  compare: async (base, head, page) => (await get<{ commits: GithubCommit[] } | null>(`/compare/${base}...${head}?per_page=${PER_PAGE}&page=${page}`, null))?.commits.map(fromGithub),
};

const fileIndex = (worker: LiveWorker): IndexStore => ({
  index: async () => {
    const index = await worker.call<Index>("index", INDEX_KEY);
    for (let page = index.commits; page.length === INDEX_PAGE; ) {
      const { at, sha } = page.at(-1)!;
      page = (await worker.call<Index>("index", INDEX_KEY, { at, sha })).commits;
      index.commits.push(...page);
    }
    return index;
  },
  // A viewer may not add to the index (backend/index.ts): what's new from GitHub shows without being kept.
  add: async (commits, state) =>
    canWrite(worker.roles) ? worker.call<number>("add", INDEX_KEY, commits, state) : commits.length,
});

function problemText(e: unknown): string {
  if (e instanceof CloudError && (e.code === "not-connected" || e.code === "reconnect")) return "Connect GitHub in Alto Settings → Connections, then try again.";
  if (e instanceof CloudError && e.code === "denied") return "GitHub is off for this app. Turn it on in App info.";
  if (e instanceof CloudError && e.code === "no-shell") return "Open this app from Alto.";
  return errorText(e);
}

/** The person's home file (or the file Alto opened the app on): its LiveWorker keeps the index. */
async function openIndex(): Promise<IndexStore> {
  const id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Shiplog" }))?.ids[0];
  if (!id) throw new Error("Open this app from Alto's Home.");
  return fileIndex(await alto.liveWorkers.open(id));
}

function App() {
  useMinute();
  const [commits, setCommits] = useState<Commit[]>();
  /** The index reaches the repository's first commit. */
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [person, setPerson] = useState("");
  const [order, setOrder] = useState<Order>("newest");

  // Try again reopens the file. Owners and editors resume the backfill after the last page they saved.
  // A viewer starts again from the file's saved index.
  const run = useCallback(() => {
    setProblem(undefined);
    openIndex()
      .then((index) =>
        sync(index, github, (all, finished) => {
          setCommits(all);
          setDone(finished);
        }),
      )
      .catch((e: unknown) => setProblem(problemText(e)));
  }, []);
  useEffect(run, [run]);

  const everyone = useMemo(() => people(commits ?? []), [commits]);
  const list = useMemo(() => shown(commits ?? [], { person: person || undefined, order }), [commits, person, order]);

  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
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
        {problem && (
          <div className="flex items-center gap-2 py-3">
            <ErrorLine className="flex-1 text-meta">{problem}</ErrorLine>
            <Button variant="ghost" size="sm" onClick={run}>
              Try again
            </Button>
          </div>
        )}
        {!commits && !problem && <p className="py-6 text-center text-muted-foreground">Reading {REPO} from GitHub…</p>}
        {byDay(list).map(({ day, commits: those }) => (
          <section key={day} className="relative pt-4 pl-6 before:absolute before:top-0 before:bottom-0 before:left-[7px] before:w-px before:bg-border">
            <h2 className="relative pb-2 text-meta text-muted-foreground">
              <span className="absolute top-1 -left-6 size-[15px] rounded-full border bg-background" aria-hidden />
              Commits on {DAY.format(those[0]!.at)}
            </h2>
            <ol aria-label="Commits" className="rounded-surface border bg-background">
              {those.map((c) => (
                <li key={c.sha} className="relative border-b last:border-b-0">
                  <span className="absolute top-[18px] -left-[21px] size-[7px] rounded-full bg-muted-foreground" aria-hidden />
                  <a href={`https://github.com/${REPO}/commit/${c.sha}`} className="block px-3 py-2 hover:[&_.subject]:underline">
                    <span className="subject block truncate font-medium" title={c.subject}>
                      {c.subject}
                    </span>
                    <span className="block truncate text-meta text-muted-foreground">
                      <span className="text-foreground/80">{c.name}</span> committed{" "}
                      <time dateTime={new Date(c.at).toISOString()} title={new Date(c.at).toLocaleString()}>
                        {ago(c.at)}
                      </time>
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </section>
        ))}
        {commits && (
          <footer className="pt-4 pb-8 text-meta text-muted-foreground">
            {person ? `${list.length} of ${commits.length} commits` : `${commits.length} commits`}
            {!done && !problem && ", reading older history from GitHub…"}
          </footer>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
