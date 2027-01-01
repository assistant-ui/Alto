// A candidate's GitHub at a glance: the last year's contribution graph and a line of what they work in, as somebody found
// it (the file's github tool). Where they named no login, one found by their email is shown as that, and one that only has
// their name as "maybe", without its graph: never a guess as a fact.
import { ArrowUpRight, Star } from "lucide-react";
import { cn } from "alto-ui/cn";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SVGProps } from "react";
import { contributionsLine, githubLogin, gridOf, type GithubGraph, type HiringGithub } from "../shared/github";
import type { Candidate, Listed } from "../shared/hiring";

/** What's said of an account by how it was found; nothing where they named it. */
const foundLine = (how: HiringGithub["how"]) => (how === "email" ? "found by their email" : undefined);

/** Asks the file for a candidate's GitHub: null where nobody has looked. */
export type ReadGithub = (key: string) => Promise<HiringGithub | null>;

/** What was read, by the candidate as they were then: the list and their page ask once. */
const read = new Map<string, Promise<HiringGithub | null>>();

function useGithub(c: Listed, ask: ReadGithub): HiringGithub | null {
  const [found, setFound] = useState<HiringGithub | null>(null);
  useEffect(() => {
    let gone = false;
    const id = `${c.key}:${c.rev}`;
    const answer = read.get(id) ?? ask(c.key);
    read.set(id, answer);
    answer.then(
      (is) => !gone && setFound(is),
      () => read.delete(id),
    );
    return () => void (gone = true);
  }, [c.key, c.rev, ask]);
  return found;
}

/** GitHub's own greens, a step per quartile; an empty day is a faint square of the text color. */
const LEVEL_FILL = [
  "fill-foreground/[0.07]",
  "fill-[#9be9a8] dark:fill-[#0e4429]",
  "fill-[#40c463] dark:fill-[#006d32]",
  "fill-[#30a14e] dark:fill-[#26a641]",
  "fill-[#216e39] dark:fill-[#39d353]",
];
const CELL = 10;
const PITCH = 13;
const LABELS = 14;

/** The GitHub mark (lucide has no brand logos): one color, `currentColor`, so it follows light and dark. */
function GithubMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden width="1em" height="1em" {...props}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

const dayLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The year as GitHub draws it, scaled to the width it's given; with months and a title per day where there's room. */
function ContributionGraph({ graph, detailed, className }: { graph: GithubGraph; detailed?: boolean; className?: string }) {
  const grid = useMemo(() => gridOf(graph), [graph]);
  const top = detailed ? LABELS : 0;
  const width = grid.cols * PITCH - (PITCH - CELL);
  const height = top + 7 * PITCH - (PITCH - CELL);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${graph.login} on GitHub: ${contributionsLine(graph.total)}`} className={cn("block h-auto w-full", className)} data-github-graph={graph.login}>
      {detailed &&
        grid.months.map((m) => (
          <text key={m.col} x={m.col * PITCH} y={10} className="fill-muted-foreground text-[10px]">
            {m.label}
          </text>
        ))}
      {grid.cells.map((c) => (
        <rect key={c.date} x={c.col * PITCH} y={top + c.row * PITCH} width={CELL} height={CELL} rx={2} className={LEVEL_FILL[c.level] ?? LEVEL_FILL[0]}>
          {detailed && <title>{`${c.count ? c.count : "No"} ${c.count === 1 ? "contribution" : "contributions"} on ${dayLabel(c.date)}`}</title>}
        </rect>
      ))}
    </svg>
  );
}

/**
 * Where the year is wider than its pane (an iPhone, the narrow detail pane), it scrolls, kept at its newest weeks while
 * the pane opens or resizes, until the person scrolls it.
 */
function ScrolledToToday({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pin = () => {
      if (!moved.current) el.scrollLeft = el.scrollWidth;
    };
    pin();
    const watch = new ResizeObserver(pin);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={ref} onPointerDown={() => (moved.current = true)} onWheel={() => (moved.current = true)} className="overflow-x-auto overscroll-x-contain">
      {children}
    </div>
  );
}

/** On a candidate's card in the list: the graph, then their login, the year's count and languages on one line. */
export function GithubGlance({ c, ask }: { c: Listed; ask: ReadGithub }) {
  const answer = useGithub(c, ask);
  const graph = answer?.graph;
  const found = foundLine(answer?.how);
  if (!graph) {
    const maybe = answer?.maybe?.[0];
    if (!maybe) return null;
    return (
      <span className="mt-2 flex min-w-0 items-center gap-1 text-11 text-muted-foreground" data-hiring-github-maybe>
        <GithubMark className="size-3 shrink-0" />
        <span className="min-w-0 truncate">Maybe {maybe.login}</span>
      </span>
    );
  }
  return (
    <span className="mt-2 flex flex-col gap-1" data-hiring-github={graph.login}>
      <ContributionGraph graph={graph} />
      <span className="flex min-w-0 items-center gap-1 text-11 text-muted-foreground">
        <GithubMark className="size-3 shrink-0" />
        <span className="min-w-0 truncate">{[graph.login, found, `${graph.total.toLocaleString("en-US")} in the last year`, graph.languages.slice(0, 2).join(", ")].filter(Boolean).join(" · ")}</span>
      </span>
    </span>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground text-pretty">{children}</p>;

/** On the candidate's page: their profile, the graph with its months, the count, languages and most-starred repositories. Nothing where they named none and nobody has looked. */
export function GithubSection({ c, whole, ours, ask }: { c: Listed; whole?: Candidate; ours: readonly string[]; ask: ReadGithub }) {
  const answer = useGithub(c, ask);
  const login = useMemo(() => githubLogin(whole ?? c, ours), [whole, c, ours]) ?? answer?.login ?? undefined;
  const graph = answer?.graph;
  const found = foundLine(answer?.how);
  if (!login && !answer) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-xs font-medium text-muted-foreground">GitHub</h2>
      <div className="flex flex-col gap-2.5 rounded-xl border border-foreground/[0.08] bg-card px-3.5 py-3" data-hiring-github-detail={login ?? ""}>
        {login && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <a href={graph?.url ?? `https://github.com/${login}`} target="_blank" rel="noreferrer noopener" className="flex min-w-0 items-center gap-1.5 text-sm font-medium hover:underline">
              <GithubMark className="size-3.5 shrink-0" />
              <span className="truncate">{graph?.login ?? login}</span>
              {graph?.name && graph.name.toLowerCase() !== graph.login.toLowerCase() && <span className="truncate font-normal text-muted-foreground">{graph.name}</span>}
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </a>
            {found && <span className="text-xs text-muted-foreground">{found}</span>}
          </div>
        )}
        {answer && !login && !answer.maybe?.length && <Note>They named none, and none was found.</Note>}
        {!!answer?.maybe?.length && (
          <>
            <Note>They named none. Maybe one of these: only the name fits.</Note>
            <ul className="flex flex-col gap-1.5" data-hiring-github-maybe>
              {answer.maybe.map((m) => (
                <li key={m.login} className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
                  <a href={m.url} target="_blank" rel="noreferrer noopener" className="flex min-w-0 items-center gap-1.5 hover:underline">
                    <GithubMark className="size-3.5 shrink-0" />
                    <span className="truncate">{m.login}</span>
                    {m.name && <span className="truncate text-muted-foreground">{m.name}</span>}
                    <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  </a>
                  <span className="text-xs text-muted-foreground">{m.why}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {graph && (
          <>
            <ScrolledToToday>
              <ContributionGraph graph={graph} detailed className="min-w-[560px]" />
            </ScrolledToToday>
            <p className="text-xs text-muted-foreground">
              {contributionsLine(graph.total)}
              {graph.languages.length > 0 && ` · ${graph.languages.join(", ")}`}
            </p>
            {graph.repos.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {graph.repos.slice(0, 3).map((r) => (
                  <li key={r.url} className="min-w-0" title={r.about}>
                    <a href={r.url} target="_blank" rel="noreferrer noopener" className="flex h-7 min-w-0 items-center gap-1.5 rounded-full border border-foreground/[0.09] px-2.5 text-xs hover:bg-foreground/[0.04]">
                      <span className="min-w-0 truncate">{r.name}</span>
                      {r.stars > 0 && (
                        <span className="flex shrink-0 items-center gap-0.5 text-muted-foreground tabular-nums">
                          <Star className="size-3" aria-label="stars" />
                          {r.stars}
                        </span>
                      )}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
