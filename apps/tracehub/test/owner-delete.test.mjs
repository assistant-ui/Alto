// node --test apps/tracehub/test/*.test.mjs
// A full TraceHub host and its owner (backend/index.ts #remove): only the file's owner deletes a trace someone else
// uploaded, in a repository they can't read on GitHub too; a delete takes its rows out of the file, leaving no
// tombstone; and a write the file has no room for answers 507 with what to do, not a 500. TraceHub runs on
// scripts/app-stub.mjs with a GitHub that answers as the request's x-appos-ticket names its caller, as the cloud's
// connections do.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startStub } from "../../../scripts/app-stub.mjs";

const PEOPLE = {
  simon: { "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-ticket": "ticket-simon-0000" },
  ed: { "x-appos-user": "ed", "x-appos-roles": "editor", "x-appos-ticket": "ticket-ed-00000000" },
  vi: { "x-appos-user": "vi", "x-appos-roles": "viewer", "x-appos-ticket": "ticket-vi-00000000" },
};
/** Who has write access to what on GitHub: Ed's own repository is his alone, the team's is everyone's. */
const GITHUB = { "team/app": ["simon", "ed", "vi"], "ed/junk": ["ed"] };

let stub;
before(async () => {
  const byTicket = Object.fromEntries(Object.entries(PEOPLE).map(([who, h]) => [h["x-appos-ticket"], who]));
  stub = await startStub("tracehub", {
    platform: {
      // The caller's GitHub, as env.appos.github.permission asks it: GET /repos/<owner>/<repo>.
      connections: async (ticket, op, input) => {
        const who = byTicket[ticket];
        const m = op === "fetch" && input.id === "github" && /^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)$/.exec(input.request.url);
        if (!who || !m) return { refused: "not-found", message: "no such connection" };
        const full = `${m[1]}/${m[2]}`;
        if (!GITHUB[full]?.includes(who)) return { ok: { status: 404, headers: {}, body: "{}" } };
        return { ok: { status: 200, headers: {}, body: JSON.stringify({ full_name: full, permissions: { push: true, pull: true } }) } };
      },
    },
  });
});
after(() => stub?.close());

const sql = (query, ...params) => stub.storage.sql.exec(query, ...params).toArray();
const call = (who, method, path, body) =>
  fetch(`${stub.url}/__appos/actor/stub${path}`, {
    method,
    headers: { ...PEOPLE[who], ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

/** Letters that gzip to about 60% of their length, and that no redaction rule takes: room a trace really uses. */
const filler = (chars) => Array.from({ length: Math.ceil(chars / 6) }, () => Array.from({ length: 5 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("")).join(" ").slice(0, chars);
const AT = "2026-12-14T10:00:00Z";
/** One session's upload, as the CLI sends it: `chars` of messages, 30,000 a message (the parser keeps 32,000). */
const session = (title, chars = 1000) => ({
  agent: "claude",
  title,
  committedAt: AT,
  turns: [{ at: AT, messages: Array.from({ length: Math.ceil(chars / 30_000) }, (_, i) => ({ role: "user", at: AT, text: filler(Math.min(30_000, chars - i * 30_000)) })), changes: [], runs: [] }],
  sourcemap: {},
});
const upload = (who, repo, trace, title, chars) => call(who, "PUT", `/repos/${repo}/traces/${trace}/sessions/claude-${trace}.jsonl`, session(title, chars));
const stored = (repo, trace) => sql(`SELECT COUNT(*) AS n FROM objects WHERE key LIKE ?`, `${repo}/traces/${trace}/%`)[0].n;
const indexed = (repo, trace) => {
  const [owner, name] = repo.split("/");
  return sql(`SELECT COUNT(*) AS n FROM sessions WHERE owner = ? AND repo = ? AND trace = ?`, owner, name, trace)[0].n;
};

test("only the owner deletes a trace someone else uploaded, in a repository they can't read on GitHub too", async () => {
  const JUNK = "1111111111111111";
  const TEAM = "2222222222222222";
  assert.equal((await upload("ed", "ed/junk", JUNK, "junk")).status, 200);
  assert.equal((await upload("ed", "team/app", TEAM, "a fix")).status, 200);

  // Not an editor, not even its uploader, and not a viewer: the page's delete is the owner's.
  for (const who of ["ed", "vi"]) {
    const res = await call(who, "DELETE", `/api/repos/team/app/traces/${TEAM}`);
    assert.equal(res.status, 403, who);
    assert.match((await res.json()).error, /owner/);
  }
  assert.equal(stored("team/app", TEAM), 1);

  // The owner sees the repository they can't read, with what it takes, and its traces.
  const host = await (await call("simon", "GET", "/api/host")).json();
  assert.equal(host.isOwner, true);
  const junk = host.repos.find((r) => r.owner === "ed" && r.repo === "junk");
  assert.equal(junk?.readable, false);
  assert.ok(junk.bytes > 0);
  assert.equal(host.repos.find((r) => r.repo === "app")?.readable, true);
  // Only each trace's id, uploaders and date: no title, agents, session count or commit shas, nor any field added later.
  const SHA = "b".repeat(40);
  for (const [repo, trace] of [["ed/junk", JUNK], ["team/app", TEAM]]) assert.equal((await call("ed", "PUT", `/repos/${repo}/commits/${SHA}/traces/${trace}`)).status, 200);
  const list = await (await call("simon", "GET", "/api/repos/ed/junk/traces")).json();
  assert.deepEqual(list, [{ traceId: JUNK, uploaders: ["ed"], committedAt: new Date(AT).toISOString() }]);
  // Where the owner can read the repository, the list keeps everything.
  const readable = await (await call("simon", "GET", "/api/repos/team/app/traces")).json();
  assert.deepEqual(readable, [{ traceId: TEAM, title: "a fix", committedAt: new Date(AT).toISOString(), sessions: 1, agents: ["claude"], uploaders: ["ed"], commits: [SHA] }]);
  // …but reads none of it.
  assert.equal((await call("simon", "GET", `/api/repos/ed/junk/traces/${JUNK}`)).status, 403);
  assert.equal((await call("simon", "GET", `/t/ed/junk/${JUNK}.json`)).status, 403);
  // An editor's host lists only what they can read, and says they aren't the owner.
  const edHost = await (await call("ed", "GET", "/api/host")).json();
  assert.equal(edHost.isOwner, false);
  assert.equal((await (await call("vi", "GET", "/api/host")).json()).repos.some((r) => r.repo === "junk"), false);

  const res = await call("simon", "DELETE", `/api/repos/ed/junk/traces/${JUNK}`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { deleted: 1 });
  // Gone for its uploader too, and not as a retraction (410): nothing is kept under it.
  assert.equal((await call("ed", "GET", `/t/ed/junk/${JUNK}.json`)).status, 404);
  assert.equal((await call("simon", "DELETE", `/api/repos/ed/junk/traces/${JUNK}`)).status, 404);
});

test("a delete takes the trace's rows out of the file: its sessions, the page's list and its commit links", async () => {
  const ONE = "3333333333333333";
  const TWO = "4444444444444444";
  const SHA = "a".repeat(40);
  assert.equal((await upload("ed", "team/app", ONE, "one", 70_000)).status, 200);
  assert.equal((await upload("ed", "team/app", TWO, "two")).status, 200);
  assert.equal((await call("ed", "PUT", `/repos/team/app/commits/${SHA}/traces/${ONE}`)).status, 200);
  assert.ok(stored("team/app", ONE) >= 1);
  assert.equal(indexed("team/app", ONE), 1);

  assert.equal((await call("simon", "DELETE", `/api/repos/team/app/traces/${ONE}`)).status, 200);
  assert.equal(stored("team/app", ONE), 0);
  assert.equal(indexed("team/app", ONE), 0);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM commits WHERE trace = ?`, ONE)[0].n, 0);
  assert.equal(stored("team/app", TWO), 1);

  // A retracted trace's tombstone goes with the rest of the repository's.
  assert.equal((await call("ed", "DELETE", `/repos/team/app/traces/${TWO}`)).status, 200);
  assert.equal(indexed("team/app", TWO), 1);
  const all = await call("simon", "DELETE", "/api/repos/team/app/traces");
  assert.equal(all.status, 200);
  assert.ok((await all.json()).deleted >= 1);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM objects WHERE key LIKE 'team/app/%'`)[0].n, 0);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM sessions WHERE owner = 'team' AND repo = 'app'`)[0].n, 0);
  assert.equal((await (await call("simon", "GET", "/api/host")).json()).repos.some((r) => r.repo === "app"), false);
});

test("a full file answers 507 with what to do, and a delete makes room for the next upload", async () => {
  // The cloud's quota (workers/cloud/runtime.ts sealCtx), over the stub's SQLite: a statement that ends with the file
  // over the limit and bigger than it started is rolled back and throws storage-full; one that keeps or shrinks it
  // goes through. The file is "full" at its size after two uploads.
  const db = stub.storage.sql;
  const exec = db.exec;
  const pages = () => exec("PRAGMA page_count").toArray()[0].page_count;
  let limit = Infinity;
  db.exec = (query, ...params) => {
    if (/^\s*(SELECT|PRAGMA)\b/i.test(query)) return exec(query, ...params);
    const start = pages();
    exec("SAVEPOINT quota");
    try {
      const out = exec(query, ...params);
      if (pages() > limit && pages() > start) throw new Error(`storage-full: This live file is over its 1 MB storage quota. Remove something from it first.`);
      exec("RELEASE quota");
      return out;
    } catch (e) {
      exec("ROLLBACK TO quota");
      exec("RELEASE quota");
      throw e;
    }
  };
  try {
    const OLD = "5555555555555555";
    const MID = "6666666666666666";
    const NEW = "7777777777777777";
    assert.equal((await upload("ed", "team/app", OLD, "old", 400_000)).status, 200);
    assert.equal((await upload("ed", "team/app", MID, "mid", 400_000)).status, 200);
    limit = pages();

    const full = await upload("ed", "team/app", NEW, "new", 350_000);
    assert.equal(full.status, 507);
    assert.match((await full.json()).error, /full.*owner can delete old traces/s);
    assert.equal(stored("team/app", NEW), 0);
    assert.equal(indexed("team/app", NEW), 0);

    assert.equal((await call("simon", "DELETE", `/api/repos/team/app/traces/${OLD}`)).status, 200);
    assert.equal(pages(), limit, "a delete keeps the file's size: SQLite reuses its pages");
    assert.equal((await upload("ed", "team/app", NEW, "new", 350_000)).status, 200);
    assert.ok(stored("team/app", NEW) >= 1);
  } finally {
    db.exec = exec;
  }
});
