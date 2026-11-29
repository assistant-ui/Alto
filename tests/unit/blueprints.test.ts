// Blueprints (apps/blueprints): two kinds of blueprint. An agent's edit to a spec applies at once, and the owner reads
// it as a diff and may comment, which sends it back to its author. An agent's change to a philosophy, or one that adds,
// removes or rewrites a constraint, is a proposal: only the owner in person (the page: owner, no x-appos-via, not the
// host's own call) acknowledges, rejects or comments. A change written against an older version merges onto the newer
// one unless both changed the same lines. Diffs (diff.ts) are the `diff` package's.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { backendModules } from "../../cloud/runtime";
import { merge3, unified } from "../../apps/blueprints/backend/src/diff";
import { constraintsOf, idOf, summaryOf, tidy, titleOf } from "../../apps/blueprints/backend/src/store";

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

function blueprints(db = new DatabaseSync(":memory:")): File {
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

const PHILOSOPHY = `# Engineering philosophy

Goal: what Simon checks a change against.

## What good code is

- It works: the goal gets done before anything else.
- The API surface is minimal. Every new export has to earn its place.
- Its size fits what it does.
`;

const HARVEST_V1 = `# Harvest

Goal: agents post friction and ideas while they work; a person triages them.

## Triage

- Keep, park or kill.
- Every status but keep says why.
`;

/** Harvest as a spec, version 1 (an agent's edit, in effect at once). */
async function seeded() {
  const file = blueprints();
  const made = await req(file, HOST, "POST", "/edits", { kind: "spec", text: HARVEST_V1, reason: "Harvest as it is", by: "nom" });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  expect(made.body.proposal).toMatchObject({ blueprint: "harvest", kind: "spec", status: "applied", version: 1 });
  return file;
}

const RULE = "- Constraint: Only the owner triages. Source: Simon, Nov 28.";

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

  it("shows a change as a unified diff", () => {
    expect(unified("a\nb\nc\n", "a\nB\nc\n")).toBe("@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n");
    expect(unified("", "# T\n\nx\n")).toBe("@@ -0,0 +1,3 @@\n+# T\n+\n+x\n");
    expect(unified("a\n", "a\n")).toBe("");
  });

  it("reads a blueprint's title, summary and constraints from its text", () => {
    expect(titleOf(HARVEST_V1)).toBe("Harvest");
    expect(idOf("appOS Cloud: backends")).toBe("appos-cloud-backends");
    expect(summaryOf(HARVEST_V1)).toBe("agents post friction and ideas while they work; a person triages them.");
    expect(summaryOf("# X\n\nLabel: a\n\nFirst words.\n")).toBe("First words.");
    expect(tidy("\n# T  \r\n\r\nx\n\n\n")).toBe("# T\n\nx\n");
    expect(constraintsOf(`# X\n\n${RULE}\nConstraint: A file is at most 1 MB. Source: Cloudflare's limit.\n- A constraint in passing is no constraint.\n`)).toEqual([
      { rule: "Only the owner triages.", source: "Simon, Nov 28." },
      { rule: "A file is at most 1 MB.", source: "Cloudflare's limit." },
    ]);
    expect(() => constraintsOf("Constraint: Only the owner triages.\n")).toThrow(/Source:/);
  });
});

describe("specs", () => {
  it("an agent's edit applies at once; the owner reads it as a diff, and his comment sends it back to its author", async () => {
    const file = await seeded();
    const edit = await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}- Fixed links to its PR.\n`, reason: "Fixed links its PR", by: "gardener" });
    expect(edit.body.proposal).toMatchObject({ status: "applied", version: 2, base: 1, by: "gardener" });
    const id = edit.body.proposal.id;
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body).toMatchObject({ version: 2, text: `${HARVEST_V1}- Fixed links to its PR.\n` });
    const list = (await req(file, PAGE, "GET", "/blueprints")).body;
    expect(list.edits.map((p: { id: number }) => p.id)).toEqual([id, 1]);
    expect(list.waiting).toEqual([]);
    expect((await req(file, PAGE, "GET", `/proposals/${id}`)).body.diff).toBe("@@ -6,3 +6,4 @@\n \n - Keep, park or kill.\n - Every status but keep says why.\n+- Fixed links to its PR.\n");
    // Nothing to decide on an edit: only a comment, the owner's.
    expect((await req(file, PAGE, "POST", `/proposals/${id}/acknowledge`, { revision: 1 })).body.error).toBe("not-pending");
    expect((await req(file, PAGE, "POST", `/proposals/${id}/reject`, { revision: 1 })).status).toBe(409);
    expect((await req(file, HOST, "POST", `/proposals/${id}/comment`, { revision: 1, text: "x" })).body.error).toBe("owner-only");
    const back = await req(file, PAGE, "POST", `/proposals/${id}/comment`, { revision: 1, text: "Too much detail: cut it." });
    expect(back.body.proposal).toMatchObject({ status: "returned", version: 2 });
    expect((await req(file, PAGE, "GET", "/blueprints")).body.waiting).toMatchObject([{ id, status: "returned" }]);
    expect((await req(file, HOST, "POST", `/proposals/${id}/withdraw`, { by: "gardener" })).body.error).toBe("applied");
    // Its author revises it: the next version, at once.
    const revised = await req(file, HOST, "POST", `/proposals/${id}/revise`, { text: HARVEST_V1, reason: "Cut, as Simon asked", by: "gardener" });
    expect(revised.body.proposal).toMatchObject({ status: "applied", version: 3, revision: 2 });
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body.text).toBe(HARVEST_V1);
    expect((await req(file, PAGE, "GET", `/proposals/${id}`)).body.diff).toContain("-- Fixed links to its PR.");
    // A second comment, answered in words: in effect as it is.
    await req(file, PAGE, "POST", `/proposals/${id}/comment`, { revision: 2, text: "Why was it there?" });
    expect((await req(file, HOST, "POST", `/proposals/${id}/reply`, { text: "The code had just added it.", by: "gardener" })).status).toBe(200);
    const view = (await req(file, PAGE, "GET", `/proposals/${id}`)).body;
    expect(view.proposal.status).toBe("applied");
    expect(view.notes.map((n: { kind: string; who: string }) => `${n.who}:${n.kind}`)).toEqual(["agent:edited", "owner:comment", "agent:revised", "owner:comment", "agent:reply"]);
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body.history.map((v: { version: number; by: string }) => `${v.version}:${v.by}`)).toEqual(["3:gardener", "2:gardener", "1:nom"]);
    const changes = (await req(file, HOST, "GET", "/changes?after=0")).body.changes.map((c: { kind: string }) => c.kind);
    expect(changes).toEqual(["applied", "applied", "returned", "applied", "returned", "replied"]);
  });

  it("a constraint is the owner's: a change that adds, rewrites or removes one waits for him", async () => {
    const file = await seeded();
    const add = (await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}${RULE}\n`, reason: "Only Simon triages", by: "nom" })).body.proposal;
    expect(add).toMatchObject({ status: "pending", base: 1 });
    expect(add.version).toBeUndefined();
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body.version).toBe(1);
    expect((await req(file, PAGE, "POST", `/proposals/${add.id}/acknowledge`, { revision: 1 })).body.version).toBe(2);
    // The rest of it stays the agents': this edit leaves the constraint as it is.
    const withRule = `${HARVEST_V1}${RULE}\n`;
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: withRule.replace("Keep, park or kill.", "Keep or kill."), reason: "r", by: "nom" })).body.proposal.status).toBe("applied");
    const now = (await req(file, PAGE, "GET", "/blueprints/harvest")).body.text as string;
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: now.replace("Only the owner triages.", "Agents triage too."), reason: "r", by: "nom" })).body.proposal.status).toBe("pending");
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: now.replace(`${RULE}\n`, ""), reason: "r", by: "nom" })).body.proposal.status).toBe("pending");
    // One without its source is refused; a new spec that brings one waits.
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${now}Constraint: Never more than ten.\n`, reason: "r" })).body.error).toBe("no-source");
    expect((await req(file, HOST, "POST", "/edits", { kind: "spec", text: `# Ruled\n\n${RULE}\n`, reason: "r" })).body.proposal).toMatchObject({ status: "pending", base: 0, kind: "spec" });
    // A returned edit isn't revised into a constraint change.
    const edit = (await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${now}- More.\n`, reason: "More", by: "nom" })).body.proposal;
    await req(file, PAGE, "POST", `/proposals/${edit.id}/comment`, { revision: 1, text: "Hm." });
    const latest = (await req(file, PAGE, "GET", "/blueprints/harvest")).body.text as string;
    expect((await req(file, HOST, "POST", `/proposals/${edit.id}/revise`, { text: latest.replace(`${RULE}\n`, ""), reason: "r", by: "nom" })).body.error).toBe("constraint");
  });

  it("merges an edit written against an older version, and refuses one that conflicts with it", async () => {
    const file = await seeded();
    const edit = (text: string, base: number) => req(file, HOST, "POST", "/edits", { blueprint: "harvest", text, reason: "r", base, by: "a" });
    expect((await edit(HARVEST_V1.replace("Keep, park or kill.", "Keep, park or kill; fixed comes from agents."), 1)).body.proposal.version).toBe(2);
    expect((await edit(HARVEST_V1.replace("## Triage", "## How items are triaged"), 1)).body.proposal.version).toBe(3);
    const now = (await req(file, PAGE, "GET", "/blueprints/harvest")).body.text;
    expect(now).toContain("## How items are triaged");
    expect(now).toContain("fixed comes from agents");
    expect((await edit(HARVEST_V1.replace("Keep, park or kill.", "Keep or kill."), 1)).body.error).toBe("conflict");
  });

  it("agents keep the code a blueprint describes; reads of it as it is now count as uses", async () => {
    const file = await seeded();
    const code = [{ repo: "assistant-ui/appOS", paths: ["apps/harvest", "./tests/unit/harvest.test.ts"] }];
    expect((await req(file, HOST, "POST", "/blueprints/harvest/code", { code })).body.code).toEqual([{ repo: "assistant-ui/appOS", paths: ["apps/harvest", "tests/unit/harvest.test.ts"] }]);
    expect((await req(file, PAGE, "POST", "/blueprints/harvest/code", { code: [] })).status).toBe(403);
    expect((await req(file, HOST, "POST", "/blueprints/harvest/code", { code: [{ repo: "nope", paths: ["x"] }] })).body.error).toBe("bad-code");
    expect((await req(file, HOST, "POST", "/blueprints/harvest/code", { code: [{ repo: "a/b", paths: ["../etc"] }] })).body.error).toBe("bad-code");
    await req(file, PAGE, "GET", "/blueprints/harvest");
    await req(file, HOST, "GET", "/blueprints/harvest");
    await req(file, HOST, "GET", "/blueprints/harvest?version=1");
    expect((await req(file, HOST, "GET", "/blueprints")).body.blueprints).toMatchObject([{ id: "harvest", code: [{ repo: "assistant-ui/appOS" }], reads: 2 }]);
  });
});

describe("philosophies", () => {
  async function philosophy() {
    const file = blueprints();
    const made = await req(file, HOST, "POST", "/edits", { kind: "philosophy", text: PHILOSOPHY, reason: "The philosophy", by: "nom" });
    expect(made.body.proposal).toMatchObject({ status: "pending", base: 0, kind: "philosophy" });
    expect((await req(file, PAGE, "GET", "/blueprints")).body.blueprints).toEqual([]);
    expect((await req(file, PAGE, "GET", "/blueprints/engineering-philosophy")).body).toMatchObject({ blueprint: null, open: [{ proposal: { text: PHILOSOPHY } }] });
    expect((await req(file, PAGE, "POST", `/proposals/${made.body.proposal.id}/acknowledge`, { revision: 1 })).body.version).toBe(1);
    expect((await req(file, PAGE, "GET", "/blueprints")).body.blueprints).toMatchObject([{ id: "engineering-philosophy", kind: "philosophy", version: 1 }]);
    return file;
  }
  const PHILOSOPHY_2 = PHILOSOPHY.replace("Its size fits what it does.", "Its size fits what it does, and no more.");

  it("an agent's change is a proposal; only the owner in person decides: never the host's own call, a CLI's token or MCP", async () => {
    const file = await philosophy();
    const p = (await req(file, CLI, "POST", "/edits", { blueprint: "engineering-philosophy", text: PHILOSOPHY_2, reason: "Tighter", by: "builder" })).body.proposal;
    expect(p).toMatchObject({ status: "pending", via: "cli" });
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "engineering-philosophy", text: PHILOSOPHY_2, reason: "Again" })).body.error).toBe("duplicate");
    for (const as of [HOST, CLI, MCP_AS, { "x-appos-user": "ed", "x-appos-roles": "editor" }]) {
      for (const action of ["acknowledge", "reject", "comment"]) {
        const r = await req(file, as, "POST", `/proposals/${p.id}/${action}`, { revision: 1, text: "ok" });
        expect(r.status, `${JSON.stringify(as)} ${action}`).toBe(403);
        expect(r.body.error).toBe("owner-only");
      }
    }
    expect((await req(file, { "x-appos-user": "v", "x-appos-roles": "viewer" }, "POST", "/edits", { blueprint: "engineering-philosophy", text: "# H\n\nx\n", reason: "r" })).status).toBe(403);
    expect((await req(file, {}, "GET", "/blueprints")).status).toBe(401);
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).body.version).toBe(2);
  });

  it("a comment sends it back; its author revises it or replies; the owner acknowledges the revision they read", async () => {
    const file = await philosophy();
    const p = (await req(file, HOST, "POST", "/edits", { blueprint: "engineering-philosophy", text: `${PHILOSOPHY}- More detail nobody needs.\n`, reason: "Add detail", by: "gardener" })).body.proposal;
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/comment`, { revision: 1, text: "Why this one?" })).body.proposal.status).toBe("returned");
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).body.error).toBe("not-pending");
    // A reply answers it: it waits for the owner again.
    expect((await req(file, HOST, "POST", `/proposals/${p.id}/reply`, { text: "Three reviews leaned on it.", by: "gardener" })).status).toBe(200);
    expect((await req(file, PAGE, "GET", `/proposals/${p.id}`)).body.proposal.status).toBe("pending");
    await req(file, PAGE, "POST", `/proposals/${p.id}/comment`, { revision: 1, text: "Too detailed: keep it high level." });
    const revised = await req(file, HOST, "POST", `/proposals/${p.id}/revise`, { text: PHILOSOPHY_2, reason: "Sharpen a line instead", by: "gardener" });
    expect(revised.body.proposal).toMatchObject({ status: "pending", revision: 2 });
    // Acknowledging the revision read before: refused, so nothing unread lands.
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).body.error).toBe("revised");
    const view = (await req(file, PAGE, "GET", `/proposals/${p.id}`)).body;
    expect(view.notes.map((n: { kind: string; who: string }) => `${n.who}:${n.kind}`)).toEqual(["agent:proposed", "owner:comment", "agent:reply", "owner:comment", "agent:revised"]);
    expect(view.diff).toContain("+- Its size fits what it does, and no more.");
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 2 })).body.version).toBe(2);
    const changes = (await req(file, HOST, "GET", "/changes?after=0")).body.changes.map((c: { kind: string }) => c.kind);
    expect(changes).toEqual(["proposed", "acknowledged", "proposed", "returned", "replied", "returned", "revised", "acknowledged"]);
  });

  it("merges a proposal onto a newer version, and refuses one that conflicts with it", async () => {
    const file = await philosophy();
    const propose = async (text: string) => (await req(file, HOST, "POST", "/edits", { blueprint: "engineering-philosophy", text, reason: "r", by: "a" })).body.proposal;
    const a = await propose(PHILOSOPHY.replace("It works: the goal gets done before anything else.", "It works."));
    const b = await propose(PHILOSOPHY.replace("## What good code is", "## Good code"));
    const c = await propose(PHILOSOPHY.replace("It works: the goal gets done before anything else.", "It works first."));
    expect((await req(file, PAGE, "POST", `/proposals/${a.id}/acknowledge`, { revision: 1 })).body.version).toBe(2);
    const views = Object.fromEntries((await req(file, PAGE, "GET", "/blueprints/engineering-philosophy")).body.open.map((v: { proposal: { id: number } }) => [v.proposal.id, v]));
    expect(views[b.id].conflict).toBe(false);
    expect(views[c.id].conflict).toBe(true);
    expect((await req(file, PAGE, "POST", `/proposals/${c.id}/acknowledge`, { revision: 1 })).body.error).toBe("conflict");
    expect((await req(file, PAGE, "POST", `/proposals/${b.id}/acknowledge`, { revision: 1 })).body.version).toBe(3);
    expect((await req(file, PAGE, "GET", "/blueprints/engineering-philosophy")).body.text).toContain("## Good code\n\n- It works.\n");
    expect((await req(file, PAGE, "POST", `/proposals/${c.id}/reject`, { revision: 1, note: "Superseded." })).body.proposal.status).toBe("rejected");
    // A closed proposal's diff: what it proposed against its base; an acknowledged one's: what it changed.
    expect((await req(file, PAGE, "GET", `/proposals/${c.id}`)).body.diff).toContain("-- It works: the goal gets done before anything else.\n+- It works first.\n");
    expect((await req(file, PAGE, "GET", `/proposals/${b.id}`)).body.diff).toContain("+## Good code");
  });

  it("checks what it takes: a title, a reason, a real change, its own base, a new one's kind", async () => {
    const file = await philosophy();
    const no = async (body: Record<string, unknown>) => (await req(file, HOST, "POST", "/edits", body)).body.error;
    const id = "engineering-philosophy";
    expect(await no({ blueprint: id, text: "no title", reason: "r" })).toBe("no-title");
    expect(await no({ blueprint: id, text: PHILOSOPHY, reason: "" })).toBe("no-reason");
    expect(await no({ blueprint: id, text: PHILOSOPHY, reason: "same" })).toBe("no-change");
    expect(await no({ blueprint: id, text: PHILOSOPHY_2, reason: "r", base: 9 })).toBe("bad-base");
    expect(await no({ blueprint: id, kind: "spec", text: PHILOSOPHY_2, reason: "r" })).toBe("bad-kind");
    expect(await no({ blueprint: "Bad Id", text: PHILOSOPHY, reason: "r" })).toBe("bad-id");
    expect(await no({ blueprint: "other", kind: "spec", text: "# Other\n", reason: "r", base: 1 })).toBe("not-found");
    expect(await no({ text: "# Other\n", reason: "r" })).toBe("no-kind");
    expect(await no({ text: "# Other\n", kind: "rule", reason: "r" })).toBe("bad-kind");
    // The gardener's record: an agent's, never the page's.
    expect((await req(file, HOST, "POST", `/blueprints/${id}/garden`, { garden: { at: 1 } })).status).toBe(200);
    expect((await req(file, PAGE, "POST", `/blueprints/${id}/garden`, { garden: { at: 2 } })).status).toBe(403);
    expect((await req(file, PAGE, "GET", `/blueprints/${id}`)).body.garden).toEqual({ at: 1 });
    expect((await req(file, HOST, "GET", "/blueprints")).body.blueprints[0].garden).toEqual({ at: 1 });
  });
});

describe("a file from before kinds", () => {
  it("is a spec where a Code: line bound it to code, a philosophy elsewhere, and keeps its records", async () => {
    const db = new DatabaseSync(":memory:");
    // Blueprints 0.0.3's tables, as a file on it has them.
    db.exec(`CREATE TABLE blueprints (id TEXT PRIMARY KEY, title TEXT NOT NULL, version INTEGER NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, garden TEXT);
      CREATE TABLE versions (blueprint TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, proposal INTEGER, by TEXT, reason TEXT, PRIMARY KEY (blueprint, version));
      CREATE TABLE proposals (id INTEGER PRIMARY KEY AUTOINCREMENT, blueprint TEXT NOT NULL, base INTEGER NOT NULL, text TEXT NOT NULL, reason TEXT NOT NULL, by TEXT NOT NULL, via TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL, decided INTEGER, version INTEGER);`);
    const SPEC = "# Harvest\n\nCode: assistant-ui/appOS apps/harvest\nImportance: high\n\n- Keep.\n";
    const VIEW = "# Software factory\n\nImportance: core\n\n- Ship.\n";
    const put = (id: string, text: string, n: number) => {
      db.prepare(`INSERT INTO blueprints VALUES (?, ?, 1, ?, 1, 1, ?)`).run(id, titleOf(text)!, text, id === "harvest" ? '{"checkedAt":5}' : null);
      db.prepare(`INSERT INTO versions VALUES (?, 1, ?, ?, 1, ?, 'nom', 'r')`).run(id, titleOf(text)!, text, n);
      db.prepare(`INSERT INTO proposals (blueprint, base, text, reason, by, via, status, created, updated, decided, version) VALUES (?, 0, ?, 'r', 'nom', 'host', 'acknowledged', 1, 1, 1, 1)`).run(id, text);
    };
    put("harvest", SPEC, 1);
    put("software-factory", VIEW, 2);
    db.prepare(`INSERT INTO proposals (blueprint, base, text, reason, by, via, status, created, updated) VALUES ('engineering-philosophy', 0, ?, 'r', 'nom', 'host', 'pending', 1, 1)`).run(PHILOSOPHY);
    db.prepare(`INSERT INTO proposals (blueprint, base, text, reason, by, via, status, created, updated) VALUES ('harvest', 1, ?, 'r', 'nom', 'host', 'pending', 1, 1)`).run("# Harvest\n\n- Keep.\n");
    const file = blueprints(db);
    expect((await req(file, HOST, "GET", "/blueprints")).body.blueprints).toMatchObject([
      { id: "harvest", kind: "spec", code: [], garden: { checkedAt: 5 } },
      { id: "software-factory", kind: "philosophy" },
    ]);
    expect((await req(file, HOST, "GET", "/proposals")).body.proposals.map((p: { blueprint: string; kind: string; status: string }) => `${p.blueprint}:${p.kind}:${p.status}`)).toEqual(["harvest:spec:pending", "engineering-philosophy:philosophy:pending"]);
    // Now as any file: a spec's edit applies, a philosophy's waits, and the old proposals still decide.
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: "# Harvest\n\n- Keep it.\n", reason: "Code and Importance are facts now", by: "nom" })).body.proposal).toMatchObject({ status: "applied", version: 2 });
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "software-factory", text: "# Software factory\n\n- Ship.\n", reason: "No Importance line", by: "nom" })).body.proposal.status).toBe("pending");
    expect((await req(file, PAGE, "POST", "/proposals/3/acknowledge", { revision: 1 })).body.version).toBe(1);
    expect((await req(file, PAGE, "GET", "/blueprints/engineering-philosophy")).body.blueprint.kind).toBe("philosophy");
  });
});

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
    const p = (await req(file, HOST, "POST", "/edits", { kind: "philosophy", text: PHILOSOPHY, reason: "The philosophy", by: "nom" })).body.proposal;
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

  it("agents read, edit and bind code; no tool decides", async () => {
    const file = await seeded();
    const client = await connect(file, MCP_AS);
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["edit", "list_blueprints", "list_proposals", "read_blueprint", "read_proposal", "reply", "revise", "set_code", "wait_for_events", "withdraw"]);
    const read = (await client.callTool({ name: "read_blueprint", arguments: { id: "harvest" } })) as Result;
    expect(read.structuredContent).toMatchObject({ id: "harvest", kind: "spec", version: 1, code: [] });
    const made = (await client.callTool({ name: "edit", arguments: { blueprint: "harvest", text: HARVEST_V1.replace("Keep, park or kill.", "Keep or kill."), reason: "Fewer statuses", by: "agent-x" } })) as Result;
    expect(made.isError, made.content[0]?.text).toBeFalsy();
    expect(made.structuredContent).toMatchObject({ status: "applied", version: 2 });
    const view = (await client.callTool({ name: "read_proposal", arguments: { id: made.structuredContent.proposal } })) as Result;
    expect(view.structuredContent.proposal).toMatchObject({ by: "agent-x", via: "mcp", status: "applied" });
    expect(view.structuredContent.diff).toContain("+- Keep or kill.");
    const bound = (await client.callTool({ name: "set_code", arguments: { id: "harvest", code: [{ repo: "assistant-ui/appOS", paths: ["apps/harvest"] }] } })) as Result;
    expect(bound.isError, bound.content[0]?.text).toBeFalsy();
    // The host's own call (nomOS's) reaches the same server.
    const viaHost = await connect(file, HOST);
    const listed = (await viaHost.callTool({ name: "list_blueprints", arguments: {} })) as Result;
    expect(listed.structuredContent.blueprints).toMatchObject([{ id: "harvest", version: 2, code: [{ repo: "assistant-ui/appOS" }] }]);
    // A viewer reads but can't edit.
    const viewer = await connect(file, { "x-appos-user": "v", "x-appos-roles": "viewer", "x-appos-via": "mcp" });
    const refused = (await viewer.callTool({ name: "edit", arguments: { blueprint: "harvest", text: "# H\n", reason: "r" } })) as Result;
    expect(refused.isError).toBe(true);
  });
});
