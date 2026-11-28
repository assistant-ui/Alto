// Blueprints (apps/blueprints): agents propose a blueprint's whole new text with a reason; only the owner in person
// (the page: owner, no x-appos-via, not the host's own call) acknowledges, rejects or comments; a comment sends it
// back to its proposer, who revises it. A proposal written against an older version merges onto the newer one unless
// both changed the same lines. The page's diffs (blocks, words) and the CLI's (unified) come from diff.ts.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { backendModules } from "../../cloud/runtime";
import { blockDiff, blocks, merge3, unified, wordDiff } from "../../apps/blueprints/backend/src/diff";
import { idOf, importanceOf, sourcesOf, summaryOf, tidy, titleOf } from "../../apps/blueprints/backend/src/store";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

// The class as a platform runs it (cloud/runtime.ts's module, which gives it env.appos and hands /mcp to onMcp).
const dir = mkdtempSync(join(tmpdir(), "blueprints-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const source = `export { Blueprints } from ${JSON.stringify(resolve(import.meta.dirname, "../../apps/blueprints/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Blueprints"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../apps/blueprints/backend/src/index").Blueprints;
const { Blueprints } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Blueprints: Bare };
type File = InstanceType<Bare>;

function blueprints(): File {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
  const file = new Blueprints({ storage: { sql } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:blueprints", owner: "simon", version: "1", instance: { className: "Blueprints", name: "b1", owner: "simon" }, origins: ["https://appos.example"] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach({ profiles: async () => [{ id: "simon", role: "owner", name: "Simon" }] }, info);
  return file;
}

/** The page: the owner, in person. */
const PAGE = { "x-appos-user": "simon", "x-appos-roles": "owner" };
/** The host's own call for an agent (nomOS's `nomos blueprints`). */
const HOST = { "x-appos-user": "simon", "x-appos-roles": "owner,host" };
/** An agent's CLI token, and MCP. */
const CLI = { "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-via": "cli" };
const MCP_AS = { "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-via": "mcp" };

async function req<T = any>(file: File, as: Record<string, string>, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await file.fetch(new Request(`https://actor.local${path}`, { method, headers: { ...as, ...(body !== undefined && { "content-type": "application/json" }) }, ...(body !== undefined && { body: JSON.stringify(body) }) }));
  return { status: res.status, body: (await res.json()) as T };
}

const HARVEST_V1 = `# Harvest

Goal: agents post friction and ideas while they work; a person triages them.

Code: assistant-ui/appOS apps/harvest, tests/unit/harvest.test.ts
Importance: high

## Triage

- Keep, park or kill.
- Every status but keep says why.
`;

async function seeded() {
  const file = blueprints();
  const made = await req(file, HOST, "POST", "/proposals", { text: HARVEST_V1, reason: "Harvest as it is", by: "nom" });
  expect(made.status).toBe(201);
  const ack = await req(file, PAGE, "POST", `/proposals/${made.body.proposal.id}/acknowledge`, { revision: 1 });
  expect(ack.status, JSON.stringify(ack.body)).toBe(200);
  return file;
}

describe("diff", () => {
  it("merges a change written against an older version when the lines don't overlap", () => {
    const base = "a\nb\nc\nd\ne\n";
    expect(merge3(base, "a\nB\nc\nd\ne\n", "a\nb\nc\nd\nE\n")).toBe("a\nB\nc\nd\nE\n");
    expect(merge3(base, "a\nb\nc\nd\ne\n", "a\nx\nc\nd\ne\n")).toBe("a\nx\nc\nd\ne\n");
    // Both changed b differently: a conflict.
    expect(merge3(base, "a\nB\nc\nd\ne\n", "a\nX\nc\nd\ne\n")).toBeNull();
    // Both changed it alike: fine.
    expect(merge3(base, "a\nX\nc\nd\ne\n", "a\nX\nc\nd\ne\n")).toBe("a\nX\nc\nd\ne\n");
  });

  it("reads Markdown as blocks, and pairs a changed block's words", () => {
    expect(blocks("# T\n\nOne\ntwo.\n\n- a\n  more\n- b\n\n```\nx\n\ny\n```\n")).toEqual(["# T", "One\ntwo.", "- a\n  more", "- b", "```\nx\n\ny\n```"]);
    const d = blockDiff("# T\n\nThe gardener runs daily.\n\n- a\n", "# T\n\nThe gardener runs hourly.\n\n- a\n- b\n");
    expect(d.map((c) => c.op)).toEqual(["same", "change", "same", "ins"]);
    expect(wordDiff("The gardener runs daily.", "The gardener runs hourly.")).toEqual([
      { op: "same", text: "The gardener runs " },
      { op: "del", text: "daily" },
      { op: "ins", text: "hourly" },
      { op: "same", text: "." },
    ]);
    expect(unified("a\nb\nc\n", "a\nB\nc\n")).toBe("@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n");
  });

  it("reads a blueprint's facts from its text", () => {
    expect(titleOf(HARVEST_V1)).toBe("Harvest");
    expect(sourcesOf(HARVEST_V1)).toEqual([{ repo: "assistant-ui/appOS", paths: ["apps/harvest", "tests/unit/harvest.test.ts"] }]);
    expect(sourcesOf("Code: Yonom/nomos `apps/web/kits/blueprints/`, ../etc\n")).toEqual([{ repo: "Yonom/nomos", paths: ["apps/web/kits/blueprints/"] }]);
    expect(importanceOf(HARVEST_V1)).toBe("high");
    expect(importanceOf("# X\n")).toBe("normal");
    expect(idOf("appOS Cloud: backends")).toBe("appos-cloud-backends");
    expect(summaryOf(HARVEST_V1)).toBe("agents post friction and ideas while they work; a person triages them.");
    expect(summaryOf("# X\n\nCode: a/b c\n\nFirst words.\n")).toBe("First words.");
    expect(tidy("\n# T  \r\n\r\nx\n\n\n")).toBe("# T\n\nx\n");
  });
});

describe("proposals", () => {
  it("an agent proposes a new blueprint; it is nothing until the owner acknowledges it", async () => {
    const file = blueprints();
    const made = await req(file, HOST, "POST", "/proposals", { text: HARVEST_V1, reason: "Harvest as it is", by: "nom" });
    expect(made.status).toBe(201);
    expect(made.body.proposal).toMatchObject({ blueprint: "harvest", base: 0, status: "pending", by: "nom", via: "host", revision: 1 });
    expect((await req(file, PAGE, "GET", "/blueprints")).body.blueprints).toEqual([]);
    const page = await req(file, PAGE, "GET", "/blueprints/harvest");
    expect(page.body.blueprint).toBeNull();
    expect(page.body.open[0].proposal.text).toBe(HARVEST_V1);
    const ack = await req(file, PAGE, "POST", `/proposals/${made.body.proposal.id}/acknowledge`, { revision: 1 });
    expect(ack.body.version).toBe(1);
    const list = (await req(file, PAGE, "GET", "/blueprints")).body;
    expect(list.blueprints).toMatchObject([{ id: "harvest", title: "Harvest", version: 1, importance: "high", pending: 0, sources: [{ repo: "assistant-ui/appOS" }] }]);
    const history = (await req(file, PAGE, "GET", "/blueprints/harvest")).body.history;
    expect(history).toMatchObject([{ version: 1, by: "nom", reason: "Harvest as it is" }]);
  });

  it("only the owner in person decides: never the host's own call, a CLI's token or MCP", async () => {
    const file = await seeded();
    const p = (await req(file, CLI, "POST", "/proposals", { blueprint: "harvest", text: HARVEST_V1.replace("Keep, park or kill.", "Keep, park, kill or mark fixed."), reason: "Agents mark fixed now", by: "builder" })).body.proposal;
    expect(p.via).toBe("cli");
    for (const as of [HOST, CLI, MCP_AS, { "x-appos-user": "ed", "x-appos-roles": "editor" }]) {
      for (const action of ["acknowledge", "reject", "comment"]) {
        const r = await req(file, as, "POST", `/proposals/${p.id}/${action}`, { revision: 1, text: "ok" });
        expect(r.status, `${JSON.stringify(as)} ${action}`).toBe(403);
        expect(r.body.error).toBe("owner-only");
      }
    }
    // A viewer can't propose either.
    expect((await req(file, { "x-appos-user": "v", "x-appos-roles": "viewer" }, "POST", "/proposals", { blueprint: "harvest", text: "# H\n\nx\n", reason: "r" })).status).toBe(403);
    expect((await req(file, {}, "GET", "/blueprints")).status).toBe(401);
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).status).toBe(200);
  });

  it("a comment sends it back; the proposer revises it; the owner acknowledges the revision they read", async () => {
    const file = await seeded();
    const p = (await req(file, HOST, "POST", "/proposals", { blueprint: "harvest", text: `${HARVEST_V1}\nMore detail nobody needs.\n`, reason: "Add detail", by: "gardener" })).body.proposal;
    const back = await req(file, PAGE, "POST", `/proposals/${p.id}/comment`, { revision: 1, text: "Too detailed: keep it high level." });
    expect(back.body.proposal.status).toBe("returned");
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).body.error).toBe("not-pending");
    expect((await req(file, HOST, "POST", `/proposals/${p.id}/reply`, { text: "Fair: cutting it.", by: "gardener" })).status).toBe(200);
    const revised = await req(file, HOST, "POST", `/proposals/${p.id}/revise`, { text: HARVEST_V1.replace("a person triages them", "Simon triages them"), reason: "Name who triages", by: "gardener" });
    expect(revised.body.proposal).toMatchObject({ status: "pending", revision: 2 });
    // Acknowledging the revision read before: refused, so nothing unread lands.
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).body.error).toBe("revised");
    const view = (await req(file, PAGE, "GET", `/proposals/${p.id}`)).body;
    expect(view.notes.map((n: { kind: string; who: string }) => `${n.who}:${n.kind}`)).toEqual(["agent:proposed", "owner:comment", "agent:reply", "agent:revised"]);
    expect(view.diff).toContain("-Goal: agents post friction and ideas while they work; a person triages them.");
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 2 })).body.version).toBe(2);
    const changes = (await req(file, HOST, "GET", "/changes?after=0")).body.changes.map((c: { kind: string }) => c.kind);
    expect(changes).toEqual(["proposed", "acknowledged", "proposed", "returned", "replied", "revised", "acknowledged"]);
  });

  it("merges a proposal onto a newer version, and refuses one that conflicts with it", async () => {
    const file = await seeded();
    const a = (await req(file, HOST, "POST", "/proposals", { blueprint: "harvest", text: HARVEST_V1.replace("Keep, park or kill.", "Keep, park or kill; fixed comes from agents."), reason: "Fixed", by: "a" })).body.proposal;
    const b = (await req(file, HOST, "POST", "/proposals", { blueprint: "harvest", text: HARVEST_V1.replace("## Triage", "## How items are triaged"), reason: "Heading", by: "b" })).body.proposal;
    const c = (await req(file, HOST, "POST", "/proposals", { blueprint: "harvest", text: HARVEST_V1.replace("Keep, park or kill.", "Keep or kill."), reason: "Fewer", by: "c" })).body.proposal;
    expect((await req(file, PAGE, "POST", `/proposals/${a.id}/acknowledge`, { revision: 1 })).body.version).toBe(2);
    const page = (await req(file, PAGE, "GET", "/blueprints/harvest")).body;
    const views = Object.fromEntries(page.open.map((v: { proposal: { id: number } }) => [v.proposal.id, v]));
    expect(views[b.id].conflict).toBe(false);
    expect(views[c.id].conflict).toBe(true);
    expect((await req(file, PAGE, "POST", `/proposals/${c.id}/acknowledge`, { revision: 1 })).body.error).toBe("conflict");
    expect((await req(file, PAGE, "POST", `/proposals/${b.id}/acknowledge`, { revision: 1 })).body.version).toBe(3);
    const now = (await req(file, PAGE, "GET", "/blueprints/harvest")).body;
    expect(now.text).toContain("## How items are triaged");
    expect(now.text).toContain("fixed comes from agents");
    expect((await req(file, PAGE, "POST", `/proposals/${c.id}/reject`, { revision: 1, note: "Superseded." })).body.proposal.status).toBe("rejected");
    // A closed proposal's diff: what it proposed against its base; an acknowledged one's: what it changed.
    expect((await req(file, PAGE, "GET", `/proposals/${c.id}`)).body.diff).toBe("@@ -8,4 +8,4 @@\n ## Triage\n \n-- Keep, park or kill.\n+- Keep or kill.\n - Every status but keep says why.\n");
    expect((await req(file, PAGE, "GET", `/proposals/${b.id}`)).body.diff).toContain("+## How items are triaged");
  });

  it("checks what it takes: a title, a reason, a real change, its own base", async () => {
    const file = await seeded();
    const no = async (body: Record<string, unknown>) => (await req(file, HOST, "POST", "/proposals", body)).body.error;
    expect(await no({ blueprint: "harvest", text: "no title", reason: "r" })).toBe("no-title");
    expect(await no({ blueprint: "harvest", text: HARVEST_V1, reason: "" })).toBe("no-reason");
    expect(await no({ blueprint: "harvest", text: HARVEST_V1, reason: "same" })).toBe("no-change");
    expect(await no({ blueprint: "harvest", text: HARVEST_V1.replace("high", "low"), reason: "r", base: 9 })).toBe("bad-base");
    expect(await no({ blueprint: "Bad Id", text: HARVEST_V1, reason: "r" })).toBe("bad-id");
    expect(await no({ blueprint: "other", text: "# Other\n", reason: "r", base: 1 })).toBe("not-found");
    // The gardener's record: an agent's, never the page's.
    expect((await req(file, HOST, "POST", "/blueprints/harvest/garden", { garden: { at: 1 } })).status).toBe(200);
    expect((await req(file, PAGE, "POST", "/blueprints/harvest/garden", { garden: { at: 2 } })).status).toBe(403);
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body.garden).toEqual({ at: 1 });
    expect((await req(file, HOST, "GET", "/blueprints")).body.blueprints[0].garden).toEqual({ at: 1 });
  });
});

const PHILOSOPHY = `# Engineering philosophy

Goal: what Simon checks a change against.

## What good code is

- It works: the goal gets done before anything else.
- The API surface is minimal. Every new export has to earn its place.
- Its size fits what it does.
`;

/** A review as the hunch-review skill files it. */
const REVIEW = {
  subject: { kind: "pr", repo: "assistant-ui/board", number: 684, title: "A step waiting on an open step isn't the owner's turn yet", url: "https://github.com/assistant-ui/board/pull/684", author: "Yonom", agent: true, state: "merged", additions: 132, deletions: 7, files: 4, head: "a".repeat(40) },
  philosophy: { blueprint: "engineering-philosophy", version: 1 },
  summary: "Keep it: the rule sits at the right layer. One problem: a second copy of the turn rule.",
  hunches: [
    { id: "h1", principle: "The API surface is minimal.", hunch: "A new --wait flag for one caller.", verdict: "problem", why: "Only one script passes it.", fix: "Drop the flag.", evidence: [{ path: "cli/steps.ts", line: 88, changed: true, text: "the flag" }, "rg finds 1 caller"] },
    { id: "h2", principle: "Its size fits what it does", hunch: "132 lines for one rule.", found: "h1", verdict: "fine", why: "My hunch was wrong: 100 of them are tests." },
    { id: "h3", principle: "One copy of each rule", unwritten: true, hunch: "The turn rule is written twice.", verdict: "exception", why: "The CLI needs it offline.", philosophy: "An offline client may keep its own copy of a rule." },
  ],
  by: "hunch reviewer",
};

describe("reviews", () => {
  async function withPhilosophy() {
    const file = blueprints();
    const p = (await req(file, HOST, "POST", "/proposals", { text: PHILOSOPHY, reason: "The philosophy", by: "nom" })).body.proposal;
    await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 });
    return file;
  }

  it("an agent files a review; only the owner in person agrees, disagrees and adds what it missed", async () => {
    const file = await withPhilosophy();
    const filed = await req(file, HOST, "POST", "/reviews", REVIEW);
    expect(filed.status, JSON.stringify(filed.body)).toBe(201);
    const id = filed.body.review.id;
    expect(filed.body.review).toMatchObject({ ref: "assistant-ui/board#684", by: "hunch reviewer", via: "host" });
    expect(filed.body.review.hunches[0].principle).toBe("The API surface is minimal");
    for (const as of [HOST, CLI, MCP_AS, { "x-appos-user": "ed", "x-appos-roles": "editor" }]) {
      expect((await req(file, as, "POST", `/reviews/${id}/answer`, { hunch: "h1", agree: true })).body.error).toBe("owner-only");
      expect((await req(file, as, "POST", `/reviews/${id}/miss`, { text: "x" })).body.error).toBe("owner-only");
    }
    expect((await req(file, { "x-appos-user": "v", "x-appos-roles": "viewer" }, "POST", "/reviews", REVIEW)).status).toBe(403);
    expect((await req(file, PAGE, "POST", `/reviews/${id}/answer`, { hunch: "h1", agree: true })).body.complete).toBe(false);
    expect((await req(file, PAGE, "POST", `/reviews/${id}/answer`, { hunch: "h2", agree: false, note: "  Tests count too.\n" })).body.answer).toMatchObject({ agree: false, note: "Tests count too.", by: "Simon" });
    // A second answer replaces the first.
    expect((await req(file, PAGE, "POST", `/reviews/${id}/answer`, { hunch: "h2", agree: true })).body.answer.note).toBeUndefined();
    expect((await req(file, PAGE, "POST", `/reviews/${id}/answer`, { hunch: "h3", agree: false, note: "Not an exception: share it." })).body.complete).toBe(true);
    expect((await req(file, PAGE, "POST", `/reviews/${id}/answer`, { hunch: "h9", agree: true })).body.error).toBe("bad-hunch");
    expect((await req(file, PAGE, "POST", `/reviews/${id}/miss`, { text: "The CLI should read the served turn.", principle: "The fix lands at the right layer." })).body.miss).toMatchObject({ id: "m1", principle: "The fix lands at the right layer" });
    const shown = (await req(file, PAGE, "GET", `/reviews/${id}`)).body;
    expect(shown.answers.map((a: { hunch: string; agree: boolean }) => `${a.hunch}:${a.agree}`).sort()).toEqual(["h1:true", "h2:true", "h3:false"]);
    expect(shown.misses).toMatchObject([{ id: "m1", text: "The CLI should read the served turn." }]);
    expect(shown.principles).toEqual(["It works", "The API surface is minimal", "Its size fits what it does", "correctness", "security", "One copy of each rule"]);
    const kinds = (await req(file, HOST, "GET", "/changes?after=0")).body.changes.map((c: { kind: string; data: { complete?: boolean } }) => `${c.kind}${c.data.complete ? "!" : ""}`);
    expect(kinds).toEqual(["proposed", "acknowledged", "reviewed", "answered", "answered", "answered", "answered!", "missed!"]);
    expect((await req(file, PAGE, "GET", "/blueprints/engineering-philosophy")).body.reviews).toBe(1);
  });

  it("counts trust per principle over its last reviews: hunches the code bore out, and the owner's agreement less misses", async () => {
    const file = await withPhilosophy();
    for (let i = 0; i < 12; i++) {
      const id = (await req(file, HOST, "POST", "/reviews", { ...REVIEW, subject: { ...REVIEW.subject, number: 700 + i } })).body.review.id;
      // The newest ten: agreed on h1; the two oldest: disagreed, which falls out of the window.
      await req(file, PAGE, "POST", `/reviews/${id}/answer`, { hunch: "h1", agree: i >= 2 });
    }
    const last = (await req(file, HOST, "GET", "/reviews")).body;
    await req(file, PAGE, "POST", `/reviews/${last.reviews[0].id}/miss`, { text: "Missed a leak", principle: "security" });
    const { trust, reviews } = (await req(file, HOST, "GET", "/reviews?blueprint=engineering-philosophy")).body;
    expect(reviews).toHaveLength(12);
    expect(reviews[0]).toMatchObject({ hunches: 3, problems: 1, exceptions: 1, dropped: 1, answered: 1, agreed: 1, misses: 1, waiting: true });
    const api = trust.principles.find((p: { principle: string }) => p.principle === "The API surface is minimal");
    expect(api).toMatchObject({ reviews: 10, hunches: 10, held: 10, dropped: 0, answered: 10, agreed: 10, missed: 0, agreement: 1 });
    expect(trust.principles.find((p: { principle: string }) => p.principle === "Its size fits what it does")).toMatchObject({ held: 0, dropped: 10, answered: 0, agreement: null });
    expect(trust.principles.find((p: { principle: string }) => p.principle === "One copy of each rule")).toMatchObject({ unwritten: true });
    expect(trust.principles.find((p: { principle: string }) => p.principle === "security")).toMatchObject({ reviews: 1, missed: 1, agreement: 0 });
    expect(trust.overall).toMatchObject({ reviews: 10, hunches: 30, answered: 10, agreed: 10, missed: 1 });
  });

  it("checks what it files: the change, the philosophy read, hunches with their verdicts' words", async () => {
    const file = await withPhilosophy();
    const bad = async (patch: Record<string, unknown>) => (await req(file, HOST, "POST", "/reviews", { ...REVIEW, ...patch })).body.message as string;
    expect(await bad({ subject: { ...REVIEW.subject, number: undefined } })).toMatch(/number/);
    expect(await bad({ subject: { ...REVIEW.subject, kind: "commits", number: undefined } })).toMatch(/range/);
    expect(await bad({ subject: { ...REVIEW.subject, url: "javascript:alert(1)" } })).toMatch(/https/);
    expect(await bad({ philosophy: { blueprint: "engineering-philosophy" } })).toMatch(/version/);
    expect(await bad({ hunches: [] })).toMatch(/at least one/);
    expect(await bad({ hunches: [{ ...REVIEW.hunches[0], fix: undefined }] })).toMatch(/fix/);
    expect(await bad({ hunches: [REVIEW.hunches[2]!].map((h) => ({ ...h, philosophy: undefined })) })).toMatch(/philosophy should say/);
    expect(await bad({ hunches: [REVIEW.hunches[0], REVIEW.hunches[0]] })).toMatch(/Two hunches/);
    expect(await bad({ hunches: [{ ...REVIEW.hunches[1], found: "h7" }] })).toMatch(/h7/);
    expect(await bad({ hunches: [{ ...REVIEW.hunches[0], evidence: [{ path: "../etc/passwd", text: "x" }] }] })).toMatch(/path/);
    const range = await req(file, HOST, "POST", "/reviews", { ...REVIEW, subject: { kind: "commits", repo: "assistant-ui/life-hub", range: "9d4b912c8..f6a17b451", title: "Two landings", url: "https://github.com/assistant-ui/life-hub/compare/9d4b912c8...f6a17b451" }, philosophy: { blueprint: "engineering-philosophy", proposal: 3, revision: 1 } });
    expect(range.body.review).toMatchObject({ ref: "assistant-ui/life-hub@9d4b912c8..f6a17b451", philosophy: { version: 0, proposal: 3 } });
  });
});

describe("MCP", () => {
  const cleanups: (() => unknown)[] = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0).reverse()) await c();
  });
  async function connect(file: File, headers: Record<string, string>) {
    const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
    await client.connect(new StreamableHTTPClientTransport(new URL("https://actor.local/mcp"), { fetch: (url, init) => file.fetch(new Request(url, init)), requestInit: { headers } }));
    cleanups.push(() => client.close());
    return client;
  }
  type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };

  it("agents read and propose; no tool decides", async () => {
    const file = await seeded();
    const client = await connect(file, MCP_AS);
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["list_blueprints", "list_proposals", "propose", "read_blueprint", "read_proposal", "reply", "revise", "wait_for_events", "withdraw"]);
    const read = (await client.callTool({ name: "read_blueprint", arguments: { id: "harvest" } })) as Result;
    expect(read.structuredContent).toMatchObject({ id: "harvest", version: 1, importance: "high" });
    const made = (await client.callTool({ name: "propose", arguments: { blueprint: "harvest", text: HARVEST_V1.replace("high", "core"), reason: "Harvest is core", by: "agent-x" } })) as Result;
    expect(made.isError, made.content[0]?.text).toBeFalsy();
    const id = made.structuredContent.proposal;
    const view = (await client.callTool({ name: "read_proposal", arguments: { id } })) as Result;
    expect(view.structuredContent.proposal).toMatchObject({ by: "agent-x", via: "mcp", status: "pending" });
    expect(view.structuredContent.diff).toContain("+Importance: core");
    // The same server through fetch(), as a host from before appOS's MCP routing reaches it (nomOS's).
    const viaHost = await connect(file, HOST);
    const listed = (await viaHost.callTool({ name: "list_proposals", arguments: {} })) as Result;
    expect(listed.structuredContent.proposals.map((p: { id: number }) => p.id)).toEqual([id]);
    // A viewer reads but can't propose.
    const viewer = await connect(file, { "x-appos-user": "v", "x-appos-roles": "viewer", "x-appos-via": "mcp" });
    const refused = (await viewer.callTool({ name: "propose", arguments: { blueprint: "harvest", text: "# H\n", reason: "r" } })) as Result;
    expect(refused.isError).toBe(true);
  });
});
