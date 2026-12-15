// node --test apps/shiplog/test/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromGithub, people, shown, type GithubCommit } from "../src/commits.ts";

const gh = (sha: string, date: string, name: string, login?: string, message = `${sha} subject\n\nbody`): GithubCommit => ({
  sha,
  html_url: `https://github.com/o/r/commit/${sha}`,
  commit: { message, author: { name, date }, committer: { date } },
  author: login ? { login, avatar_url: `https://a/${login}` } : null,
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
