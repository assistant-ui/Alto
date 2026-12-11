// Blueprints (apps/blueprints): two kinds of blueprint. An agent's edit to a spec applies at once and waits for the
// owner's look: it looks good, or his comment sends it back to its author. An agent's change to a philosophy, a
// constraint (a record in a blueprint's list, never a line of its text) or a blueprint's removal is a proposal: only
// the owner in person (the page: owner, no x-appos-via, not the host's own call) acknowledges, rejects or comments. A
// revision reads as a diff from the one he last looked at. A change written against an older version merges onto the
// newer one unless both changed the same lines. Diffs (diff.ts) are the `diff` package's. The page's live state is the
// change feed's head, over Statewire.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { backendModules } from "../../cloud/runtime";
import { merge3, unified } from "../../apps/blueprints/backend/src/diff";
import { lineOf } from "../../apps/blueprints/backend/src/reviews";
import { idOf, summaryOf, tidy, titleOf } from "../../apps/blueprints/backend/src/store";

// The page's reads (src/routes.ts) go through appos-client's LiveWorker, here the file itself (setWorker below).
vi.mock("@assistant-ui/appos", () => ({ appos: {}, CloudError: class extends Error {} }));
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

  it("reads a blueprint's title and summary from its text", () => {
    expect(titleOf(HARVEST_V1)).toBe("Harvest");
    expect(idOf("appOS Cloud: backends")).toBe("appos-cloud-backends");
    expect(summaryOf(HARVEST_V1)).toBe("agents post friction and ideas while they work; a person triages them.");
    expect(summaryOf("# X\n\nLabel: a\n\nFirst words.\n")).toBe("First words.");
    expect(tidy("\n# T  \r\n\r\nx\n\n\n")).toBe("# T\n\nx\n");
  });
});

/** What waits for the owner, as the list has it: each change's number. */
const waitingIds = async (file: File) => (await req(file, PAGE, "GET", "/blueprints")).body.waiting.map((p: { id: number }) => p.id);

describe("specs", () => {
  it("an agent's edit applies at once and waits for the owner's look: it looks good, or goes back with his comment", async () => {
    const file = await seeded();
    // The first version, an edit too, waits for his look.
    expect(await waitingIds(file)).toEqual([1]);
    const edit = await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}- Fixed links to its PR.\n`, reason: "Fixed links its PR", by: "gardener" });
    expect(edit.body.proposal).toMatchObject({ status: "applied", version: 2, base: 1, by: "gardener", edit: true });
    const id = edit.body.proposal.id;
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body).toMatchObject({ version: 2, text: `${HARVEST_V1}- Fixed links to its PR.\n` });
    expect(await waitingIds(file)).toEqual([1, id]);
    expect((await req(file, PAGE, "GET", "/blueprints")).body.blueprints).toMatchObject([{ id: "harvest", waiting: 2, back: 0 }]);
    expect((await req(file, PAGE, "GET", `/proposals/${id}`)).body.diff).toBe("@@ -6,3 +6,4 @@\n \n - Keep, park or kill.\n - Every status but keep says why.\n+- Fixed links to its PR.\n");
    // Looks good: only the owner in person, on the revision he read; it leaves what waits for him.
    for (const as of [HOST, CLI, MCP_AS]) expect((await req(file, as, "POST", `/proposals/${id}/acknowledge`, { revision: 1 })).body.error).toBe("owner-only");
    expect((await req(file, PAGE, "POST", `/proposals/${id}/acknowledge`, { revision: 2 })).body.error).toBe("revised");
    expect((await req(file, PAGE, "POST", `/proposals/${id}/acknowledge`, { revision: 1 })).body).toMatchObject({ proposal: { status: "acknowledged", edit: true }, version: 2 });
    expect(await waitingIds(file)).toEqual([1]);
    expect((await req(file, PAGE, "POST", `/proposals/${id}/acknowledge`, { revision: 1 })).body.error).toBe("not-waiting");
    expect((await req(file, PAGE, "POST", `/proposals/${id}/reject`, { revision: 1 })).status).toBe(409);
    // Send back: his comment returns it to its author, who revises it: the next version, at once, and it waits again,
    // its diff only what this revision changed.
    const again = (await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}- Fixed links to its PR.\n- And more.\n`, reason: "More", by: "gardener" })).body.proposal;
    expect((await req(file, HOST, "POST", `/proposals/${again.id}/comment`, { revision: 1, text: "x" })).body.error).toBe("owner-only");
    const back = await req(file, PAGE, "POST", `/proposals/${again.id}/comment`, { revision: 1, text: "Too much detail: cut it." });
    expect(back.body.proposal).toMatchObject({ status: "returned", version: 3 });
    expect((await req(file, PAGE, "GET", "/blueprints")).body).toMatchObject({ waiting: [{ id: 1 }], back: [{ id: again.id, status: "returned" }] });
    expect((await req(file, PAGE, "POST", `/proposals/${again.id}/acknowledge`, { revision: 1 })).body.error).toBe("not-waiting");
    expect((await req(file, HOST, "POST", `/proposals/${again.id}/withdraw`, { by: "gardener" })).body.error).toBe("applied");
    const revised = await req(file, HOST, "POST", `/proposals/${again.id}/revise`, { text: `${HARVEST_V1}- Fixed links to its PR.\n- Less.\n`, reason: "Cut, as Simon asked", by: "gardener" });
    expect(revised.body.proposal).toMatchObject({ status: "applied", version: 4, revision: 2 });
    expect(await waitingIds(file)).toEqual([1, again.id]);
    const view = (await req(file, PAGE, "GET", `/proposals/${again.id}`)).body;
    expect(view).toMatchObject({ seen: 1, diff: "@@ -7,4 +7,4 @@\n - Keep, park or kill.\n - Every status but keep says why.\n - Fixed links to its PR.\n-- And more.\n+- Less.\n" });
    expect(view.since).toBeUndefined();
    // A second comment, answered in words: in effect as it is, and it waits for his look again.
    await req(file, PAGE, "POST", `/proposals/${again.id}/comment`, { revision: 2, text: "Why was it there?" });
    expect((await req(file, HOST, "POST", `/proposals/${again.id}/reply`, { text: "The code had just added it.", by: "gardener" })).status).toBe(200);
    const answered = (await req(file, PAGE, "GET", `/proposals/${again.id}`)).body;
    expect(answered.proposal.status).toBe("applied");
    expect(answered.notes.map((n: { kind: string; who: string }) => `${n.who}:${n.kind}`)).toEqual(["agent:edited", "owner:comment", "agent:revised", "owner:comment", "agent:reply"]);
    expect(await waitingIds(file)).toEqual([1, again.id]);
    expect((await req(file, PAGE, "POST", `/proposals/${again.id}/acknowledge`, { revision: 2 })).body.proposal.status).toBe("acknowledged");
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body.history.map((v: { version: number; by: string }) => `${v.version}:${v.by}`)).toEqual(["4:gardener", "3:gardener", "2:gardener", "1:nom"]);
    const changes = (await req(file, HOST, "GET", "/changes?after=0")).body.changes.map((c: { kind: string }) => c.kind);
    expect(changes).toEqual(["applied", "applied", "acknowledged", "applied", "returned", "applied", "returned", "replied", "acknowledged"]);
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

describe("constraints", () => {
  it("are records only the owner makes: an agent proposes one, and only his acknowledgment makes it", async () => {
    const file = await seeded();
    // A text never holds one: a Constraint: line is refused, a list item too.
    for (const line of ["Constraint: Only the owner triages. Source: Simon, Nov 28.", "- Constraint: Only the owner triages."]) expect((await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}${line}\n`, reason: "r", by: "nom" })).body.error).toBe("constraint-line");
    expect((await req(file, HOST, "POST", "/edits", { kind: "spec", text: "# Ruled\n\nConstraint: x\n", reason: "r" })).body.error).toBe("constraint-line");
    // An agent's is a proposal, with a reason; nothing exists until the owner acknowledges it.
    expect((await req(file, HOST, "POST", "/constraints", { blueprint: "harvest", text: "Only the owner triages." })).body.error).toBe("no-reason");
    const p = (await req(file, HOST, "POST", "/constraints", { blueprint: "harvest", text: "  Only the owner\n triages. ", reason: "Simon said so tonight", by: "nom" })).body.proposal;
    expect(p).toMatchObject({ kind: "constraint", status: "pending", edit: false, rule: "Only the owner triages.", title: "Harvest" });
    expect(p.target).toBeUndefined();
    expect((await req(file, HOST, "POST", "/constraints", { blueprint: "harvest", text: "Only the owner triages.", reason: "again" })).body.error).toBe("duplicate");
    expect((await req(file, HOST, "GET", "/constraints")).body.constraints).toEqual([]);
    expect((await req(file, PAGE, "GET", "/blueprints")).body.waiting.map((w: { id: number }) => w.id)).toContain(p.id);
    expect((await req(file, PAGE, "GET", `/proposals/${p.id}`)).body.diff).toBe("@@ -0,0 +1,1 @@\n+Only the owner triages.\n");
    for (const as of [HOST, CLI, MCP_AS, { "x-appos-user": "ed", "x-appos-roles": "editor" }]) expect((await req(file, as, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).body.error).toBe("owner-only");
    // Sent back and revised: the new revision reads as only what changed since he looked.
    await req(file, PAGE, "POST", `/proposals/${p.id}/comment`, { revision: 1, text: "Say who." });
    expect((await req(file, HOST, "POST", `/proposals/${p.id}/revise`, { text: "Only Simon triages.", reason: "Names him", by: "nom" })).body.proposal).toMatchObject({ status: "pending", revision: 2 });
    expect((await req(file, PAGE, "GET", `/proposals/${p.id}`)).body).toMatchObject({ seen: 1, since: "@@ -1,1 +1,1 @@\n-Only the owner triages.\n+Only Simon triages.\n" });
    const made = (await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 2 })).body;
    expect(made.constraint).toMatchObject({ blueprint: "harvest", text: "Only Simon triages." });
    const rule = made.constraint.id;
    expect((await req(file, HOST, "GET", "/blueprints/harvest")).body).toMatchObject({ version: 1, constraints: [{ id: rule, text: "Only Simon triages." }] });
    // A change to it and its removal are proposals too; one to a constraint that's gone can't be acknowledged.
    const change = (await req(file, HOST, "POST", "/constraints", { blueprint: "harvest", id: rule, text: "Only Simon triages, on the page.", reason: "Where", by: "nom" })).body.proposal;
    const removal = (await req(file, HOST, "POST", "/constraints", { blueprint: "harvest", id: rule, remove: true, reason: "No longer true", by: "nom" })).body.proposal;
    expect(removal).toMatchObject({ target: rule, removal: true });
    expect((await req(file, PAGE, "GET", `/proposals/${change.id}`)).body.diff).toBe("@@ -1,1 +1,1 @@\n-Only Simon triages.\n+Only Simon triages, on the page.\n");
    expect((await req(file, PAGE, "POST", `/proposals/${removal.id}/acknowledge`, { revision: 1 })).body.proposal.status).toBe("acknowledged");
    expect((await req(file, HOST, "GET", "/constraints?blueprint=harvest")).body.constraints).toEqual([]);
    expect((await req(file, PAGE, "GET", `/proposals/${change.id}`)).body.conflict).toBe(true);
    expect((await req(file, PAGE, "POST", `/proposals/${change.id}/acknowledge`, { revision: 1 })).body.error).toBe("conflict");
    expect((await req(file, HOST, "POST", "/constraints", { blueprint: "harvest", id: 999, text: "x", reason: "r" })).body.error).toBe("no-constraint");
    expect((await req(file, HOST, "POST", "/constraints", { blueprint: "nope", text: "x", reason: "r" })).body.error).toBe("not-found");
  });

  it("the owner in person makes, changes and removes one at once; a viewer can't", async () => {
    const file = await seeded();
    const made = (await req(file, PAGE, "POST", "/constraints", { blueprint: "harvest", text: "A webhook answer is at most 2,000 characters." })).body.constraint;
    expect(made).toMatchObject({ blueprint: "harvest", text: "A webhook answer is at most 2,000 characters." });
    expect((await req(file, PAGE, "POST", "/constraints", { blueprint: "harvest", id: made.id, text: "A webhook answer is at most 2,000 characters." })).body.error).toBe("no-change");
    expect((await req(file, PAGE, "POST", "/constraints", { blueprint: "harvest", id: made.id, text: "A webhook answer is short." })).body.constraint.text).toBe("A webhook answer is short.");
    expect((await req(file, { "x-appos-user": "v", "x-appos-roles": "viewer" }, "POST", "/constraints", { blueprint: "harvest", id: made.id, remove: true })).status).toBe(403);
    expect((await req(file, PAGE, "POST", "/constraints", { blueprint: "harvest", id: made.id, remove: true })).body.constraint).toBeNull();
    expect((await req(file, PAGE, "GET", "/constraints")).body.constraints).toEqual([]);
    const kinds = (await req(file, HOST, "GET", "/changes?after=0")).body.changes.map((c: { kind: string }) => c.kind);
    expect(kinds).toEqual(["applied", "constrained", "constrained", "constrained"]);
  });
});

describe("removing a blueprint", () => {
  it("is the owner's: an agent proposes it; acknowledged, it leaves the list, its versions stay, and what was open on it closes", async () => {
    const file = await seeded();
    const later = (await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}- More.\n`, reason: "More", by: "nom" })).body.proposal;
    await req(file, PAGE, "POST", "/constraints", { blueprint: "harvest", text: "Only the owner triages." });
    expect((await req(file, HOST, "POST", "/blueprints/harvest/remove", { by: "nom" })).body.error).toBe("no-reason");
    const p = (await req(file, HOST, "POST", "/blueprints/harvest/remove", { reason: "It describes nothing", by: "nom" })).body.proposal;
    expect(p).toMatchObject({ status: "pending", kind: "spec", removal: true, title: "Harvest", base: 2 });
    expect((await req(file, HOST, "POST", "/blueprints/harvest/remove", { reason: "again" })).body.error).toBe("duplicate");
    expect((await req(file, HOST, "POST", `/proposals/${p.id}/revise`, { text: "# Harvest\n", reason: "r" })).body.error).toBe("removal");
    expect((await req(file, PAGE, "GET", `/proposals/${p.id}`)).body.diff).toMatch(/^@@ -1,9 \+0,0 @@\n-# Harvest\n/);
    expect((await req(file, PAGE, "GET", "/blueprints")).body.blueprints).toHaveLength(1);
    expect((await req(file, PAGE, "POST", `/proposals/${p.id}/acknowledge`, { revision: 1 })).body.version).toBe(3);
    expect((await req(file, PAGE, "GET", "/blueprints")).body).toMatchObject({ blueprints: [], waiting: [] });
    expect((await req(file, HOST, "GET", "/constraints")).body.constraints).toEqual([]);
    const page = (await req(file, PAGE, "GET", "/blueprints/harvest")).body;
    expect(page).toMatchObject({ removed: true, version: 3, text: "", blueprint: { title: "Harvest" } });
    expect(page.history.map((v: { version: number; removed?: boolean }) => `${v.version}${v.removed ? " removed" : ""}`)).toEqual(["3 removed", "2", "1"]);
    expect((await req(file, PAGE, "GET", "/blueprints/harvest?version=1")).body.text).toBe(HARVEST_V1);
    expect((await req(file, PAGE, "GET", `/proposals/${later.id}`)).body.proposal.status).toBe("rejected");
    expect((await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: HARVEST_V1, reason: "Back", by: "nom" })).body.error).toBe("removed");
    expect((await req(file, HOST, "POST", "/blueprints/harvest/remove", { reason: "r" })).body.error).toBe("removed");
  });

  it("the owner in person removes one at once", async () => {
    const file = await seeded();
    expect((await req(file, { "x-appos-user": "v", "x-appos-roles": "viewer" }, "POST", "/blueprints/harvest/remove", {})).status).toBe(403);
    expect((await req(file, PAGE, "POST", "/blueprints/harvest/remove", {})).body.version).toBe(2);
    expect((await req(file, PAGE, "GET", "/blueprints")).body).toMatchObject({ blueprints: [], waiting: [] });
    expect((await req(file, PAGE, "GET", "/blueprints/harvest")).body.history[0]).toMatchObject({ version: 2, by: "Simon", reason: "Removed", removed: true });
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
    // The new revision against the one he looked at: only what changed since.
    expect(view.seen).toBe(1);
    expect(view.since).toBe("@@ -6,5 +6,4 @@\n \n - It works: the goal gets done before anything else.\n - The API surface is minimal. Every new export has to earn its place.\n-- Its size fits what it does.\n-- More detail nobody needs.\n+- Its size fits what it does, and no more.\n");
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

describe("a file from before constraints were records", () => {
  it("moves each Constraint: line to its blueprint's constraints list, in a new version the owner looks at, and keeps its records", async () => {
    const db = new DatabaseSync(":memory:");
    // Blueprints 0.0.6's tables, as a file on it has them.
    db.exec(`CREATE TABLE blueprints (id TEXT PRIMARY KEY, title TEXT NOT NULL, version INTEGER NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, garden TEXT, kind TEXT NOT NULL DEFAULT 'spec', code TEXT);
      CREATE TABLE versions (blueprint TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, proposal INTEGER, by TEXT, reason TEXT, PRIMARY KEY (blueprint, version));
      CREATE TABLE proposals (id INTEGER PRIMARY KEY AUTOINCREMENT, blueprint TEXT NOT NULL, base INTEGER NOT NULL, text TEXT NOT NULL, reason TEXT NOT NULL, by TEXT NOT NULL, via TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL, decided INTEGER, version INTEGER, kind TEXT NOT NULL DEFAULT 'spec');
      CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, proposal INTEGER NOT NULL, who TEXT NOT NULL, by TEXT NOT NULL, kind TEXT NOT NULL, text TEXT, revision INTEGER NOT NULL, at INTEGER NOT NULL);`);
    const V1 = "# Blueprints\n\nGoal: Simon keeps the mental model of his software.\n\n## Constraints\n\n- Changing one is Simon's.\n";
    const V2 = `${V1}- Constraint: Only Simon changes a philosophy or a constraint; agents propose. Source: Simon's review, Nov 28.\n\n## Reading\n\n- Quiet.\n`;
    const put = db.prepare(`INSERT INTO versions VALUES ('blueprints', ?, 'Blueprints', ?, ?, ?, 'nom', 'r')`);
    put.run(1, V1, 1, 1);
    put.run(2, V2, 2, 2);
    db.prepare(`INSERT INTO blueprints (id, title, version, text, created, updated, kind) VALUES ('blueprints', 'Blueprints', 2, ?, 1, 2, 'spec')`).run(V2);
    // #1, an edit in effect; #2, the proposal that brought the constraint, acknowledged; #3, a philosophy waiting, revised.
    db.prepare(`INSERT INTO proposals (blueprint, base, text, reason, by, via, status, revision, created, updated, version, kind) VALUES ('blueprints', 0, ?, 'r', 'nom', 'host', 'applied', 1, 1, 1, 1, 'spec')`).run(V1);
    db.prepare(`INSERT INTO proposals (blueprint, base, text, reason, by, via, status, revision, created, updated, decided, version, kind) VALUES ('blueprints', 1, ?, 'r', 'nom', 'host', 'acknowledged', 1, 2, 2, 2, 2, 'spec')`).run(V2);
    db.prepare(`INSERT INTO proposals (blueprint, base, text, reason, by, via, status, revision, created, updated, kind) VALUES ('engineering-philosophy', 0, ?, 'r', 'nom', 'host', 'pending', 2, 3, 3, 'philosophy')`).run(PHILOSOPHY);
    db.exec(`INSERT INTO notes (proposal, who, by, kind, text, revision, at) VALUES (1, 'agent', 'nom', 'edited', 'r', 1, 1), (2, 'agent', 'nom', 'proposed', 'r', 1, 2), (2, 'owner', 'Simon', 'acknowledged', NULL, 1, 2), (3, 'agent', 'nom', 'proposed', 'r', 1, 3), (3, 'owner', 'Simon', 'comment', 'Shorter.', 1, 3), (3, 'agent', 'nom', 'revised', 'r', 2, 3)`);
    const file = blueprints(db);
    expect((await req(file, HOST, "GET", "/constraints")).body.constraints).toMatchObject([{ blueprint: "blueprints", text: "Only Simon changes a philosophy or a constraint; agents propose." }]);
    const page = (await req(file, PAGE, "GET", "/blueprints/blueprints")).body;
    expect(page.version).toBe(3);
    expect(page.text).toBe("# Blueprints\n\nGoal: Simon keeps the mental model of his software.\n\n## Constraints\n\n- Changing one is Simon's.\n\n## Reading\n\n- Quiet.\n");
    expect(page.history.map((v: { version: number; by: string }) => `${v.version}:${v.by}`)).toEqual(["3:Blueprints", "2:nom", "1:nom"]);
    // Its versions stay as they were; the move is an edit he looks at, as #1 (an edit) still is.
    expect((await req(file, PAGE, "GET", "/blueprints/blueprints?version=2")).body.text).toBe(V2);
    const listed = (await req(file, PAGE, "GET", "/blueprints")).body;
    expect(listed.waiting.map((p: { id: number; edit: boolean; by: string }) => `${p.id}:${p.edit}:${p.by}`)).toEqual(["1:true:nom", "3:false:nom", "4:true:Blueprints"]);
    expect((await req(file, PAGE, "GET", "/proposals/4")).body.diff).toBe("@@ -5,7 +5,6 @@\n ## Constraints\n \n - Changing one is Simon's.\n-- Constraint: Only Simon changes a philosophy or a constraint; agents propose. Source: Simon's review, Nov 28.\n \n ## Reading\n \n");
    expect((await req(file, PAGE, "GET", "/proposals/2")).body.proposal).toMatchObject({ status: "acknowledged", edit: false });
    // Its revisions are kept from now on: the waiting one's newest is, and the next reads against it.
    expect((await req(file, PAGE, "GET", "/proposals/3")).body).toMatchObject({ seen: 1 });
    await req(file, PAGE, "POST", "/proposals/3/comment", { revision: 2, text: "Shorter still." });
    await req(file, HOST, "POST", "/proposals/3/revise", { text: PHILOSOPHY.replace("- Its size fits what it does.\n", ""), reason: "Shorter", by: "nom" });
    expect((await req(file, PAGE, "GET", "/proposals/3")).body.since).toBe("@@ -6,4 +6,3 @@\n \n - It works: the goal gets done before anything else.\n - The API surface is minimal. Every new export has to earn its place.\n-- Its size fits what it does.\n");
    // A second start finds it done.
    blueprints(db);
    expect((await req(blueprints(db), HOST, "GET", "/constraints")).body.constraints).toHaveLength(1);
  });
});

describe("the page's live state", () => {
  it("is the change feed's head over Statewire at /sw: it moves with every change", async () => {
    const file = await seeded();
    const client = new StatewireClient<{ head: number } | undefined>({ transport: StatewireHttp({ url: "https://actor.local/sw", headers: PAGE, fetch: (url, init) => file.fetch(new Request(url, init)) }) });
    try {
      expect((await client.until((s) => s.head > 0)).head).toBe(1);
      await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}- More.\n`, reason: "More", by: "nom" });
      expect((await client.until((s) => s.head > 1)).head).toBe(2);
      await req(file, PAGE, "POST", "/constraints", { blueprint: "harvest", text: "Only the owner triages." });
      expect((await client.until((s) => s.head > 2)).head).toBe(3);
    } finally {
      client.dispose();
    }
    expect((await req(file, {}, "GET", "/sw/stream")).status).toBe(401);
  });
});

describe("the page's reads", () => {
  it("only opening a blueprint counts as a read: re-reading it as the file changes asks for the version on screen", async () => {
    const { setWorker } = await import("../../apps/blueprints/src/page");
    const { liveRead, load } = await import("../../apps/blueprints/src/routes");
    const file = await seeded();
    setWorker({ fetch: (path: string, init?: RequestInit) => file.fetch(new Request(`https://actor.local${path}`, { ...init, headers: { ...PAGE, ...init?.headers } })) } as never);
    const reads = async () => (await req(file, HOST, "GET", "/blueprints")).body.blueprints.find((b: { id: string }) => b.id === "harvest").reads;
    const blueprint = { name: "blueprint", id: "harvest" } as const;
    const opened = await load(blueprint);
    expect(await reads()).toBe(1);
    // A change elsewhere in the file, then a new version of this one: the page reads both in, and neither is a read.
    await req(file, HOST, "POST", "/edits", { kind: "spec", text: "# Board\n\nCards.\n", reason: "Board as it is", by: "nom" });
    const same = await liveRead(opened, blueprint);
    await req(file, HOST, "POST", "/edits", { blueprint: "harvest", text: `${HARVEST_V1}- More.\n`, reason: "More", by: "nom", base: 1 });
    const later = await liveRead(same, blueprint);
    // Its history, opened (a read) and read again (not one).
    const history = await liveRead(await load({ name: "history", id: "harvest" }), { name: "history", id: "harvest" });
    expect(await reads()).toBe(2);
    // The text stays as opened, and the newer version is one tap away.
    expect(same).toMatchObject({ page: { version: 1 } });
    expect(same).not.toHaveProperty("newer");
    expect(later).toMatchObject({ page: { version: 1, text: HARVEST_V1 }, newer: 2 });
    expect(history).toMatchObject({ name: "history", page: { history: [{ version: 2 }, { version: 1 }] } });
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
    { id: "h3", principle: "not in the philosophy", restsOn: "One rule lives in one place", hunch: "The turn rule is written twice.", verdict: "exception", why: "The CLI needs it offline.", philosophy: "An offline client may keep its own copy of a rule." },
  ],
  by: "hunch reviewer",
};

describe("reviews", () => {
  async function withPhilosophy(db?: DatabaseSync) {
    const file = blueprints(db);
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
    expect(filed.body.review.hunches.map((h: { principle: string; unwritten?: boolean; restsOn?: string }) => [h.principle, h.unwritten, h.restsOn])).toEqual([["The API surface is minimal", undefined, undefined], ["Its size fits what it does", undefined, undefined], ["not in the philosophy", true, "One rule lives in one place"]]);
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
    expect(shown.principles).toEqual(["It works", "The API surface is minimal", "Its size fits what it does", "One rule lives in one place"]);
    const kinds = (await req(file, HOST, "GET", "/changes?after=0")).body.changes.map((c: { kind: string; data: { complete?: boolean } }) => `${c.kind}${c.data.complete ? "!" : ""}`);
    expect(kinds).toEqual(["proposed", "acknowledged", "reviewed", "answered", "answered", "answered", "answered!", "missed!"]);
    // The miss picker offers each name a review rests on, even one that opens another of them.
    const both = (await req(file, HOST, "POST", "/reviews", { ...REVIEW, hunches: [REVIEW.hunches[2], { ...REVIEW.hunches[2], id: "h4", restsOn: "One rule" }] })).body.review.id;
    expect((await req(file, PAGE, "GET", `/reviews/${both}`)).body.principles).toEqual(["It works", "The API surface is minimal", "Its size fits what it does", "One rule lives in one place", "One rule"]);
    expect((await req(file, PAGE, "GET", "/blueprints/engineering-philosophy")).body.reviews).toBe(2);
  });

  it("counts trust per principle over its last reviews: hunches the code bore out, and the owner's agreement less misses", async () => {
    const db = new DatabaseSync(":memory:");
    const file = await withPhilosophy(db);
    for (let i = 0; i < 12; i++) {
      // Unwritten hunches count under the name they rest on, in any case.
      const h3 = { ...REVIEW.hunches[2]!, restsOn: i % 2 ? "One rule lives in one place" : "one rule lives in one place." };
      const id = (await req(file, HOST, "POST", "/reviews", { ...REVIEW, subject: { ...REVIEW.subject, number: 700 + i }, hunches: [...REVIEW.hunches.slice(0, 2), h3] })).body.review.id;
      // The newest ten: agreed on h1; the two oldest: disagreed, which falls out of the window.
      await req(file, PAGE, "POST", `/reviews/${id}/answer`, { hunch: "h1", agree: i >= 2 });
    }
    const last = (await req(file, HOST, "GET", "/reviews")).body;
    await req(file, PAGE, "POST", `/reviews/${last.reviews[0].id}/miss`, { text: "Missed a leak", principle: "security" });
    await req(file, PAGE, "POST", `/reviews/${last.reviews[0].id}/miss`, { text: "A third copy", principle: "One rule lives in one place" });
    await req(file, PAGE, "POST", `/reviews/${last.reviews[0].id}/miss`, { text: "Something off" });
    // Reviews as filed before: with the bare marker and no name (unnamed), and from before the marker, the name as its
    // principle (its own row, which a name it rests on joins).
    const refile = (id: number, h3: Record<string, unknown>, at = 2) => {
      const body = JSON.parse((db.prepare("SELECT body FROM reviews WHERE id = ?").get(id) as { body: string }).body);
      body.hunches[at] = { ...body.hunches[at], restsOn: undefined, ...h3 };
      db.prepare("UPDATE reviews SET body = ? WHERE id = ?").run(JSON.stringify(body), id);
    };
    refile(last.reviews[1].id, {});
    refile(last.reviews[2].id, { principle: "One rule lives in one place" });
    // From before filing checked the line: its opening words count under the line; a name that opens none is its own
    // row, not written.
    refile(last.reviews[3].id, { principle: "The API surface" }, 0);
    refile(last.reviews[4].id, { principle: "correctness" }, 1);
    const old = (await req(file, PAGE, "GET", `/reviews/${last.reviews[1].id}`)).body;
    expect(old.principles).toEqual(["It works", "The API surface is minimal", "Its size fits what it does"]);
    const { trust, reviews } = (await req(file, HOST, "GET", "/reviews?blueprint=engineering-philosophy")).body;
    expect(reviews).toHaveLength(12);
    expect(reviews[0]).toMatchObject({ hunches: 3, problems: 1, exceptions: 1, dropped: 1, answered: 1, agreed: 1, misses: 3, waiting: true });
    const api = trust.principles.find((p: { principle: string }) => p.principle === "The API surface is minimal");
    expect(api).toMatchObject({ reviews: 10, hunches: 10, held: 10, dropped: 0, answered: 10, agreed: 10, missed: 0, agreement: 1 });
    expect(trust.principles.some((p: { principle: string }) => p.principle === "The API surface")).toBe(false);
    expect(trust.principles.find((p: { principle: string }) => p.principle === "correctness")).toMatchObject({ unwritten: true, reviews: 1, hunches: 1, dropped: 1 });
    expect(trust.principles.find((p: { principle: string }) => p.principle === "Its size fits what it does")).toMatchObject({ held: 0, dropped: 10, answered: 0, agreement: null });
    expect(trust.principles.find((p: { principle: string }) => p.principle === "One rule lives in one place")).toMatchObject({ unwritten: true, reviews: 10, hunches: 10, missed: 1 });
    expect(trust.principles.find((p: { principle: string }) => p.principle === "unnamed")).toMatchObject({ unwritten: true, reviews: 2, hunches: 1, missed: 1 });
    expect(trust.principles.some((p: { principle: string }) => p.principle === "not in the philosophy")).toBe(false);
    expect(trust.principles.find((p: { principle: string }) => p.principle === "security")).toMatchObject({ unwritten: true, reviews: 1, missed: 1, agreement: 0 });
    expect(trust.overall).toMatchObject({ reviews: 10, hunches: 30, answered: 10, agreed: 10, missed: 3 });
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
    // A hunch quotes the opening words of a line of the philosophy, kept as that line, or is "not in the philosophy":
    // nothing else, so trust counts one name each.
    for (const principle of ["correctness", "API surface", "The API surface is minimal. Every new export", "The API surf"])
      expect(await bad({ hunches: [{ ...REVIEW.hunches[1], found: undefined, principle }] })).toBe(
        'hunches[0].principle opens no one line of engineering-philosophy as it is now. Quote the opening words of one exactly: "It works", "The API surface is minimal", "Its size fits what it does"; or "not in the philosophy" when no line covers it, with a short name of its own as its restsOn.',
      );
    for (const [principle, line] of [["its size fits what it does.", "Its size fits what it does"], ["The API surface", "The API surface is minimal"], ["It", "It works"]])
      expect((await req(file, HOST, "POST", "/reviews", { ...REVIEW, hunches: [{ ...REVIEW.hunches[1], found: undefined, principle }] })).body.review.hunches[0].principle).toBe(line);
    // Opening words of more than one line name none.
    expect(lineOf("It is", ["It is fast", "It is secure"])).toBeUndefined();
    expect(lineOf("Fix at the lowest layer you can reach", ["Fix at the lowest layer you can reach; don't patch around it"])).toBe("Fix at the lowest layer you can reach; don't patch around it");
    // The marker names the principle it rests on, and only the marker does.
    expect(await bad({ hunches: [{ ...REVIEW.hunches[2], restsOn: undefined }] })).toBe('hunches[0] is not in the philosophy: name the principle it rests on in a few words as its restsOn ("Correctness").');
    expect(await bad({ hunches: [{ ...REVIEW.hunches[2], restsOn: "Not in the philosophy" }] })).toMatch(/restsOn is the principle's own name/);
    expect(await bad({ hunches: [{ ...REVIEW.hunches[2], restsOn: "its size" }] })).toBe('hunches[0].restsOn is a line of engineering-philosophy: name "Its size fits what it does" as its principle.');
    for (const restsOn of ["Correctness", "."]) expect(await bad({ hunches: [{ ...REVIEW.hunches[0], restsOn }] })).toMatch(/restsOn goes only with "not in the philosophy"/);
    expect(await bad({ philosophy: { blueprint: "harvest", version: 1 } })).toMatch(/no philosophy here/);
    const range = await req(file, HOST, "POST", "/reviews", { ...REVIEW, subject: { kind: "commits", repo: "assistant-ui/life-hub", range: "9d4b912c8..f6a17b451", title: "Two landings", url: "https://github.com/assistant-ui/life-hub/compare/9d4b912c8...f6a17b451" }, philosophy: { blueprint: "engineering-philosophy", proposal: 3, revision: 1 } });
    expect(range.body.review).toMatchObject({ ref: "assistant-ui/life-hub@9d4b912c8..f6a17b451", philosophy: { version: 0, proposal: 3 } });
  });
});

describe("MCP", () => {
  const cleanups: (() => unknown)[] = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0).reverse()) await c();
  });
  async function connect(file: File, headers: Record<string, string>, sessionId?: string) {
    const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
    await client.connect(new StreamableHTTPClientTransport(new URL("https://actor.local/mcp"), { fetch: (url, init) => file.fetch(new Request(url, init)), requestInit: { headers }, ...(sessionId && { sessionId }) }));
    cleanups.push(() => client.close());
    return client;
  }
  type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };

  it("agents read, edit and bind code; no tool decides", async () => {
    const file = await seeded();
    const client = await connect(file, MCP_AS);
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["edit", "list_blueprints", "list_proposals", "propose_constraint", "read_blueprint", "read_proposal", "remove_blueprint", "reply", "revise", "set_code", "wait_for_events", "withdraw"]);
    const read = (await client.callTool({ name: "read_blueprint", arguments: { id: "harvest" } })) as Result;
    expect(read.structuredContent).toMatchObject({ id: "harvest", kind: "spec", version: 1, code: [], constraints: [] });
    const rule = (await client.callTool({ name: "propose_constraint", arguments: { blueprint: "harvest", text: "Only the owner triages.", reason: "Simon said so", by: "agent-x" } })) as Result;
    expect(rule.isError, rule.content[0]?.text).toBeFalsy();
    expect(rule.structuredContent).toMatchObject({ status: "pending" });
    const gone = (await client.callTool({ name: "remove_blueprint", arguments: { id: "harvest", reason: "Describes nothing", by: "agent-x" } })) as Result;
    expect(gone.structuredContent).toMatchObject({ status: "pending" });
    expect((await req(file, HOST, "GET", "/constraints")).body.constraints).toEqual([]);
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

  it("never tells an agent's MCP session of its own proposals; another session hears them, and both hear the owner decide", async () => {
    const file = blueprints();
    const agent = await connect(file, MCP_AS, "s1");
    const other = await connect(file, MCP_AS, "s2");
    const { cursor } = ((await agent.callTool({ name: "wait_for_events", arguments: { cursor: "x.0" } })) as Result).structuredContent;
    const made = (await agent.callTool({ name: "edit", arguments: { kind: "philosophy", text: PHILOSOPHY, reason: "The philosophy", by: "agent-x" } })) as Result;
    expect(made.structuredContent).toMatchObject({ status: "pending" });
    expect((await req(file, PAGE, "POST", `/proposals/${made.structuredContent.proposal}/acknowledge`, { revision: 1 })).body.version).toBe(1);
    // The first n events a client hears after the cursor: a command's go out a moment after its answer.
    const heard = async (client: Client, n: number) => {
      const got: string[] = [];
      for (let at = cursor; got.length < n; ) {
        const next = ((await client.callTool({ name: "wait_for_events", arguments: { cursor: at } })) as Result).structuredContent;
        got.push(...next.events.map((e: { name: string; data: { kind: string } }) => `${e.name} ${e.data.kind}`));
        at = next.cursor;
      }
      return got;
    };
    expect(await heard(agent, 1)).toEqual(["decided acknowledged"]);
    expect(await heard(other, 2)).toEqual(["proposed proposed", "decided acknowledged"]);
  });

  it("keeps the events of changes made before its host is built, as the host's own: an agent's cursor from before resumes past them", async () => {
    const db = new DatabaseSync(":memory:");
    const before = blueprints(db);
    const agent = await connect(before, MCP_AS);
    const { cursor } = ((await agent.callTool({ name: "wait_for_events", arguments: { cursor: "x.0" } })) as Result).structuredContent;
    // A restart, and then the host's own call (nomOS's) proposes and the owner decides, both over REST, with no page
    // or agent yet to build the host.
    const after = blueprints(db);
    const made = await req(after, HOST, "POST", "/edits", { kind: "philosophy", text: PHILOSOPHY, reason: "The philosophy", by: "nom" });
    expect((await req(after, PAGE, "POST", `/proposals/${made.body.proposal.id}/acknowledge`, { revision: 1 })).body.version).toBe(1);
    const again = await connect(after, MCP_AS);
    const got = ((await again.callTool({ name: "wait_for_events", arguments: { cursor } })) as Result).structuredContent;
    expect(got.events.map((e: { name: string; data: { kind: string } }) => `${e.name} ${e.data.kind}`)).toEqual(["proposed proposed", "decided acknowledged"]);
  });
});
