// node --test apps/shiplog/test/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { byDay, fromGithub, merge, people, shown, type Commit, type GithubCommit } from "../src/commits.ts";
import { PER_PAGE, sync, type Github, type IndexState, type IndexStore } from "../src/sync.ts";

const gh = (sha: string, date: string, name: string, login?: string, message = `${sha} subject\n\nbody`): GithubCommit => ({
  sha,
  commit: { message, author: { name, date }, committer: { date } },
  author: login ? { login } : null,
});

// GitHub's order: newest first. c and d landed at the same second.
const commits = [
  gh("d", "2026-12-14T10:00:00Z", "Simon Farshid", "Yonom"),
  gh("c", "2026-12-14T10:00:00Z", "Ellie", "ellie"),
  gh("b", "2026-12-13T09:00:00Z", "Simon", "Yonom"),
  gh("a", "2026-12-12T08:00:00Z", "a bot"),
].map(fromGithub);

test("a commit: its subject line, its person by GitHub login, or its name without one", () => {
  assert.deepEqual([commits[0]!.subject, commits[0]!.person, commits[3]!.person], ["d subject", "Yonom", "a bot"]);
  assert.equal(commits[0]!.at, Date.parse("2026-12-14T10:00:00Z"));
});

test("people: one entry per login, however the commits name them, most commits first", () => {
  assert.deepEqual(
    people(commits).map((p) => [p.person, p.count]),
    [["Yonom", 2], ["a bot", 1], ["ellie", 1]],
  );
});

test("newest and oldest first; same-time commits keep GitHub's order, reversed for oldest", () => {
  assert.deepEqual(shown(commits, { order: "newest" }).map((c) => c.sha), ["d", "c", "b", "a"]);
  assert.deepEqual(shown(commits, { order: "oldest" }).map((c) => c.sha), ["a", "b", "c", "d"]);
});

test("one person's commits only, in either order, and the list given is left as it was", () => {
  assert.deepEqual(shown(commits, { person: "Yonom", order: "newest" }).map((c) => c.sha), ["d", "b"]);
  assert.deepEqual(shown(commits, { person: "Yonom", order: "oldest" }).map((c) => c.sha), ["b", "d"]);
  assert.deepEqual(shown(commits, { person: "nobody", order: "newest" }), []);
  assert.deepEqual(commits.map((c) => c.sha), ["d", "c", "b", "a"]);
});

test("merge: a commit on two pages of one read (a push shifted it) or in an earlier read shows once", () => {
  const [d, c, b, a] = commits as [typeof commits[0], typeof commits[0], typeof commits[0], typeof commits[0]];
  assert.deepEqual(merge([], [[d, c], [c, b]]).map((x) => x.sha), ["d", "c", "b"]);
  assert.deepEqual(merge([d, c], [[c, b], [b, a]]).map((x) => x.sha), ["d", "c", "b", "a"]);
});

test("byDay: runs of one local day, in the list's order", () => {
  const local = (sha: string, y: number, m: number, day: number, h: number) => ({ ...commits[0]!, sha, at: new Date(y, m, day, h).getTime() });
  const list = [local("x", 2026, 11, 14, 23), local("y", 2026, 11, 14, 1), local("z", 2026, 11, 13, 22)];
  assert.deepEqual(byDay(list).map((g) => g.commits.map((c) => c.sha)), [["x", "y"], ["z"]]);
  assert.deepEqual(byDay([...list].reverse()).map((g) => g.commits.map((c) => c.sha)), [["z"], ["y", "x"]]);
});

// A repository's history, newest first: `n` commits on a line, then `push` (on top) and `merge` (a branch of older
// commits, dated before what's kept, merged on top: GitHub's list puts them by date, below the newest kept).
function repo(n: number) {
  let next = 0;
  const commit = (at: number): Commit => ({ sha: (++next).toString(16).padStart(40, "0"), subject: `c${next}`, person: "p", name: "P", at });
  const line = Array.from({ length: n }, (_, i) => commit((n - i) * 1000));
  let reads = 0;
  /** Each head as it was: the history it lists, by date. */
  const heads = new Map<string, Commit[]>();
  const snap = () => (heads.set(line[0]!.sha, [...line].sort((a, b) => b.at - a.at)), line[0]!.sha);
  snap();
  const github: Github = {
    head: async () => (reads++, line[0]!.sha),
    history: async (sha, page) => (reads++, heads.get(sha)!.slice((page - 1) * PER_PAGE, page * PER_PAGE)),
    compare: async (base, head, page) => {
      reads++;
      const from = heads.get(base)!.map((c) => c.sha);
      const ahead = heads.get(head)!.filter((c) => !from.includes(c.sha)).reverse();
      return ahead.slice((page - 1) * PER_PAGE, page * PER_PAGE);
    },
  };
  return {
    github,
    reads: () => reads,
    push(k: number) {
      const top = line[0]!.at;
      for (let i = 1; i <= k; i++) line.unshift(commit(top + i * 1000));
      snap();
    },
    merge(k: number) {
      for (let i = 1; i <= k; i++) line.push(commit(i * 10));
      line.unshift(commit(line[0]!.at + 1000));
      snap();
    },
  };
}

function memoryStore(): IndexStore & { kept: Map<string, Commit> } {
  const kept = new Map<string, Commit>();
  const state: IndexState = { top: null, cursor: null, done: false };
  return {
    kept,
    index: async () => ({ commits: [...kept.values()].sort((a, b) => b.at - a.at), top: state.top ?? null, cursor: state.cursor ?? null, done: !!state.done }),
    add: async (commits, s = {}) => {
      for (const c of commits) if (!kept.has(c.sha)) kept.set(c.sha, c);
      Object.assign(state, s);
    },
  };
}

test("sync: the first open backfills to the first commit; the next reads only what's new, merged branches too", async () => {
  const gh = repo(250);
  const store = memoryStore();
  let last: Commit[] = [];
  await sync(store, gh.github, (c) => (last = c));
  assert.equal(store.kept.size, 250);
  assert.equal(new Set(last.map((c) => c.sha)).size, 250);
  assert.equal(last.length, 250);

  gh.push(3);
  gh.merge(2);
  const before = gh.reads();
  const shown: number[] = [];
  await sync(store, gh.github, (c) => shown.push(c.length));
  assert.equal(gh.reads() - before, 2);
  assert.deepEqual(shown, [250, 256]);
  assert.equal(store.kept.size, 256);
});

test("sync: a backfill cut short goes on from where it stopped, with nothing missing", async () => {
  const gh = repo(330);
  const store = memoryStore();
  let calls = 0;
  const failing: Github = { ...gh.github, history: (sha, page) => (++calls === 3 ? Promise.reject(new Error("offline")) : gh.github.history(sha, page)) };
  await assert.rejects(sync(store, failing, () => {}));
  assert.equal(store.kept.size, 200);
  // Pushes while it was away: they come from the compare, and the backfill's pages from its old head don't shift.
  gh.push(150);
  await sync(store, gh.github, () => {});
  assert.equal(store.kept.size, 480);
});
