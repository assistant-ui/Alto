// A repository's commits as Shiplog shows them: from GitHub's list (GET /repos/{owner}/{repo}/commits), who made each,
// and the list for one person, newest or oldest first.

/** One commit of GitHub's list, the fields Shiplog reads. `author` is the GitHub account, null when none matches the email. */
export interface GithubCommit {
  sha: string;
  commit: { message: string; author: { name: string; date: string } | null; committer: { date: string } | null };
  author: { login: string } | null;
}

export interface Commit {
  sha: string;
  subject: string;
  /** Who made it: their GitHub login, or the name in the commit when GitHub knows no account for it. */
  person: string;
  /** As the commit names them. */
  name: string;
  /** When it landed (the committer's date), in ms. */
  at: number;
}

export type Order = "newest" | "oldest";

/** The longest subject, and name or person, the index keeps (backend/index.ts refuses a batch with a longer one). */
export const MAX_SUBJECT = 1000;
export const MAX_NAME = 200;

/** Cut to what the index keeps: one commit with a longer subject or name would stop every sync at its batch. */
export function fromGithub(c: GithubCommit): Commit {
  const name = (c.commit.author?.name || c.author?.login || "unknown").slice(0, MAX_NAME);
  return {
    sha: c.sha,
    subject: c.commit.message.split("\n", 1)[0]!.slice(0, MAX_SUBJECT),
    person: c.author?.login.slice(0, MAX_NAME) ?? name,
    name,
    at: Date.parse(c.commit.committer?.date ?? c.commit.author?.date ?? "") || 0,
  };
}

/** `prev` with the commits of `pages` it doesn't have yet, each sha once. GitHub pages by offset, so a push while
 * pages are read shifts a commit onto the next page too: pages of the same read overlap as well as earlier ones. */
export function merge(prev: Commit[], pages: Commit[][]): Commit[] {
  const seen = new Set(prev.map((c) => c.sha));
  const out = [...prev];
  for (const c of pages.flat()) if (!seen.has(c.sha)) (seen.add(c.sha), out.push(c));
  return out;
}

/** `list` cut into runs of the same calendar day (local time), in the list's order, as GitHub heads them. */
export function byDay(list: Commit[]): { day: string; commits: Commit[] }[] {
  const days: { day: string; commits: Commit[] }[] = [];
  for (const c of list) {
    const d = new Date(c.at);
    const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    if (days.at(-1)?.day === day) days.at(-1)!.commits.push(c);
    else days.push({ day, commits: [c] });
  }
  return days;
}

/** Everyone who made one of `commits`, most commits first, then by name. */
export function people(commits: Commit[]): { person: string; name: string; count: number }[] {
  const by = new Map<string, { person: string; name: string; count: number }>();
  for (const c of commits) {
    const p = by.get(c.person);
    if (p) p.count++;
    else by.set(c.person, { person: c.person, name: c.name, count: 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** `commits` by `person` (all of them when none), in `order`. Commits at the same time keep GitHub's order (its newest first), reversed for oldest. */
export function shown(commits: Commit[], { person, order }: { person?: string; order: Order }): Commit[] {
  const list = person ? commits.filter((c) => c.person === person) : [...commits];
  const sign = order === "newest" ? 1 : -1;
  const index = new Map(list.map((c, i) => [c, i]));
  return list.sort((a, b) => sign * (b.at - a.at || index.get(a)! - index.get(b)!));
}
