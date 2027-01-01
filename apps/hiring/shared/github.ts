// A candidate's GitHub at a glance: their login, found in what they sent, and the last year's contributions with their top
// languages and repositories. Whoever fills the file reads it from GitHub (the github tool); the page draws it.
import type { Candidate } from "./hiring.ts";

/** An account that only has a name of theirs: `why` says which. */
type GithubMaybe = { login: string; name?: string; url: string; why: string };
/** What was found. `how`: they named it, or GitHub has commits by their address under it. */
export type HiringGithub = { login: string | null; how?: "named" | "email"; graph: GithubGraph | null; maybe?: GithubMaybe[] };

/** The last year on GitHub: one level (0–4, GitHub's quartiles) and count per day from `start`, oldest first. */
export type GithubGraph = {
  login: string;
  name?: string;
  url: string;
  total: number;
  /** The first day (YYYY-MM-DD, a Sunday unless GitHub's year starts mid-week). */
  start: string;
  /** One digit per day: 0 (none) to 4. */
  levels: string;
  counts: number[];
  /** Top languages: their own repositories' main language, most used first (at most 3). */
  languages: string[];
  /** Their own repositories, most-starred first, then the most recently pushed (at most 5), with GitHub's description. */
  repos: { name: string; stars: number; url: string; about?: string }[];
  at: string;
};

/** Paths on github.com that aren't someone's login. */
const NOT_LOGINS = new Set(
  "about apps blog collections contact customer-stories enterprise events explore features login join marketplace new notifications orgs organizations pricing pulls issues search security settings site sponsors topics trending users readme codespaces copilot solutions resources team premium-support".split(" "),
);
/** A repository link pointing at someone else's work (a pull request they sent, an issue, a commit). */
const CONTRIBUTION = new Set(["pull", "pulls", "issues", "commit", "commits", "discussions", "compare"]);
const LOGIN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;

/** github.com/<login>[/<repo>[/<kind>]], and <login>.github.io, in any text. */
const PROFILE_RE = /(?<![\w.-])(?:https?:\/\/)?(?:www\.)?github\.com\/([a-z\d-]+)(?:\/([\w.-]+)(?:\/([\w-]+))?)?/gi;
const PAGES_RE = /(?<![\w.-])(?:https?:\/\/)?([a-z\d-]+)\.github\.io\b/gi;

/**
 * Their GitHub login: a profile link (theirs, or in their resume, notes or messages) first, then the owner of a
 * repository they linked (not a pull request or issue on someone else's), then their GitHub Pages site. Undefined
 * when none of what they sent names one. `ours`: our own hosts (ownHosts), whose names are never theirs.
 */
export function githubLogin(c: Pick<Candidate, "links"> & Partial<Pick<Candidate, "files" | "messages" | "notes" | "summary">>, ours: readonly string[] = []): string | undefined {
  const own = new Set(ours.map((host) => host.split(".").at(-2)));
  const texts = [
    ...c.links.map((l) => l.url),
    ...(c.files ?? []).map((f) => f.text ?? ""),
    ...(c.messages ?? []).filter((m) => m.from === "candidate").map((m) => m.text),
    c.notes ?? "",
    c.summary?.text ?? "",
  ];
  let repoOwner: string | undefined;
  let pages: string | undefined;
  for (const text of texts) {
    for (const m of text.matchAll(PROFILE_RE)) {
      const [, login, repo, kind] = m;
      if (!login || !LOGIN.test(login) || NOT_LOGINS.has(login.toLowerCase()) || own.has(login.toLowerCase())) continue;
      if (!repo) return login;
      if (!repoOwner && !(kind && CONTRIBUTION.has(kind.toLowerCase()))) repoOwner = login;
    }
    if (!pages) for (const m of text.matchAll(PAGES_RE)) if (m[1] && LOGIN.test(m[1])) (pages = m[1]);
  }
  return repoOwner ?? pages;
}

// ── The graph → the grid ──

export type GridCell = { col: number; row: number; level: number; count: number; date: string };
export type Grid = { cols: number; cells: GridCell[]; months: { col: number; label: string }[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

/** A column per week (Sunday on top), as GitHub draws it; a month's label over the first week that starts in it. */
export function gridOf(g: Pick<GithubGraph, "start" | "levels" | "counts">): Grid {
  const start = Date.parse(`${g.start}T00:00:00Z`);
  const offset = new Date(start).getUTCDay();
  const cells: GridCell[] = [];
  for (let i = 0; i < g.levels.length; i++) {
    const at = offset + i;
    cells.push({ col: Math.floor(at / 7), row: at % 7, level: Number(g.levels[i]) || 0, count: g.counts[i] ?? 0, date: new Date(start + i * DAY_MS).toISOString().slice(0, 10) });
  }
  const cols = cells.length ? cells[cells.length - 1]!.col + 1 : 0;
  const months: Grid["months"] = [];
  let last = -1;
  for (const c of cells) {
    if (c.row !== 0 && c !== cells[0]) continue;
    const month = Number(c.date.slice(5, 7)) - 1;
    if (month === last) continue;
    last = month;
    // A label over a sliver of a month at the left edge would collide with the next one.
    if (months.length && c.col - months[months.length - 1]!.col < 3) months.pop();
    months.push({ col: c.col, label: MONTHS[month]! });
  }
  return { cols, cells, months };
}

/** "1,234 contributions in the last year" (one, none). */
export function contributionsLine(total: number) {
  return `${total.toLocaleString("en-US")} ${total === 1 ? "contribution" : "contributions"} in the last year`;
}
