// A repository's commits as Shiplog shows them: from GitHub's list (GET /repos/{owner}/{repo}/commits), who made each,
// and the list for one person, newest or oldest first.

/** One commit of GitHub's list, the fields Shiplog reads. `author` is the GitHub account, null when none matches the email. */
export interface GithubCommit {
  sha: string;
  html_url: string;
  commit: { message: string; author: { name: string; date: string } | null; committer: { date: string } | null };
  author: { login: string; avatar_url: string } | null;
}

export interface Commit {
  sha: string;
  url: string;
  subject: string;
  /** Who made it: their GitHub login, or the name in the commit when GitHub knows no account for it. */
  person: string;
  /** As the commit names them. */
  name: string;
  avatar?: string;
  /** When it landed (the committer's date), in ms. */
  at: number;
}

export type Order = "newest" | "oldest";

export function fromGithub(c: GithubCommit): Commit {
  const name = c.commit.author?.name || c.author?.login || "unknown";
  return {
    sha: c.sha,
    url: c.html_url,
    subject: c.commit.message.split("\n", 1)[0]!,
    person: c.author?.login ?? name,
    name,
    avatar: c.author?.avatar_url,
    at: Date.parse(c.commit.committer?.date ?? c.commit.author?.date ?? "") || 0,
  };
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
