// Harvest (apps/harvest): agents post items to a file's webhook URL, a person
// lists and triages them, an agent triages them through the same URL, and the
// `harvest` CLI posts (with what it can find), lists and marks.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { ANSWER_CHARS, Items, PREVIEW_CHARS, parsePost, type Item, type Listed, type Page } from "../../apps/harvest/backend/src/items";
import { keysFromDidDocument, updateFeedsFromDidDocument } from "../../src/lib/swbn/identity";
import { parseSignedBundle, verifySignatures } from "../../src/lib/swbn/integrity";
import { readManifest } from "../../src/lib/swbn/manifest";
import { verifyDeploy } from "../../cloud/deploy";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const { Harvest } = await import("../../apps/harvest/backend/src/index");

/** A Durable Object's SQL over node:sqlite. */
function memorySql() {
  const db = new DatabaseSync(":memory:");
  return { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
}

function harvest(webhookUrl = "https://hooks.example/h/abc") {
  const ctx = { storage: { sql: memorySql() } };
  return new Harvest(ctx as never, { appos: { webhookUrl: async () => webhookUrl } } as never);
}

const asOwner = (path: string, init: RequestInit = {}) =>
  new Request(`https://actor.local${path}`, { ...init, headers: { "x-appos-user": "simon", "x-appos-roles": "owner", ...(init.headers as Record<string, string>) } });
const hook = (body: string, type = "application/json") => new Request("https://actor.local/_webhook", { method: "POST", headers: { "content-type": type }, body });

describe("a Harvest file", () => {
  it("takes a post, lists it newest first, and triages it", async () => {
    const file = harvest();
    const first = await file.onWebhook(hook(JSON.stringify({ text: "Board: the step list jumps\nwhen a run ends", card: "AUI-392", repo: "assistant-ui/board", cwd: "/x", commit: "abc1234", nonsense: "dropped" })));
    expect(first.status).toBe(201);
    const { id } = (await first.json()) as { id: string };
    // Anything that isn't a JSON object with text is the text itself (a whole log is fine).
    expect((await file.onWebhook(hook("raw log line 1\nline 2", "text/plain"))).status).toBe(201);

    const page = (await (await file.fetch(asOwner("/items?state=new"))).json()) as Page;
    expect(page.items.map((i) => i.text)).toEqual(["raw log line 1\nline 2", "Board: the step list jumps\nwhen a run ends"]);
    expect(page.items[1]!.from).toEqual({ card: "AUI-392", repo: "assistant-ui/board", cwd: "/x", commit: "abc1234" });
    expect(page.counts).toEqual({ new: 2, keep: 0, park: 0, kill: 0, fixed: 0, invalid: 0, "needs-owner": 0 });

    const set = await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "keep" }) }));
    expect(await set.json()).toEqual({ id, state: "keep" });
    const kept = (await (await file.fetch(asOwner("/items?state=keep"))).json()) as Page;
    expect(kept.items.map((i) => i.id)).toEqual([id]);
    expect(kept.counts).toEqual({ new: 1, keep: 1, park: 0, kill: 0, fixed: 0, invalid: 0, "needs-owner": 0 });
    expect((await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "maybe" }) }))).status).toBe(400);
  });

  it("asks the page for a reason on every triage but keep, and shows it with the item", async () => {
    const file = harvest();
    const { id } = (await (await file.onWebhook(hook("Search is slow", "text/plain"))).json()) as { id: string };
    const triage = async (body: object) => {
      const res = await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const item = async () => ((await (await file.fetch(asOwner(`/items/${id}`))).json()) as Item);

    // No reason: refused, and nothing changes.
    for (const state of ["park", "kill", "new", "invalid", "needs-owner"])
      for (const body of [{ state }, { state, note: "   " }])
        expect(await triage(body), JSON.stringify(body)).toEqual({ status: 400, body: { error: "bad-mark", message: "Say why in a note: every status but keep needs one." } });
    expect(await triage({ state: "fixed", note: "Done." })).toMatchObject({ status: 400, body: { message: "fixed needs a link: the PR, commit or card." } });
    expect(await item()).toMatchObject({ state: "new" });
    expect((await item()).mark).toBeUndefined();

    // With one: the state, and the reason under the item.
    expect(await triage({ state: "park", note: " Not this month. " })).toEqual({ status: 200, body: { id, state: "park" } });
    expect((await item()).mark).toEqual({ state: "park", note: "Not this month.", links: [], at: expect.any(Number) });
    // Keep needs none, and keeps the reason it had.
    expect(await triage({ state: "keep" })).toEqual({ status: 200, body: { id, state: "keep" } });
    expect(await item()).toMatchObject({ state: "keep", mark: { state: "park", note: "Not this month." } });
    // A keep that says why replaces it; so does putting it back in New.
    expect((await triage({ state: "keep", note: "Worth doing after the board ships." })).status).toBe(200);
    expect((await item()).mark).toMatchObject({ state: "keep", note: "Worth doing after the board ships." });
    expect((await triage({ state: "new", note: "Pressed Keep by mistake." })).status).toBe(200);
    expect(await item()).toMatchObject({ state: "new", mark: { state: "new", note: "Pressed Keep by mistake." } });
  });

  it("keeps a client's id, so a repeated delivery is one item", async () => {
    const file = harvest();
    const body = JSON.stringify({ id: "h_client123", text: "once" });
    expect((await file.onWebhook(hook(body))).status).toBe(201);
    const again = await file.onWebhook(hook(body));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ id: "h_client123" });
    expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items).toHaveLength(1);
  });

  it("refuses an empty post and one over 1 MB", async () => {
    const file = harvest();
    expect((await file.onWebhook(hook("   ", "text/plain"))).status).toBe(400);
    expect((await file.onWebhook(hook("x".repeat(1024 * 1024 + 1), "text/plain"))).status).toBe(413);
  });

  it("lists a long item cut short, and gives it whole by id", async () => {
    const file = harvest();
    const text = `A long log\n${"y".repeat(PREVIEW_CHARS * 2)}`;
    const { id } = (await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string };
    const [listed] = ((await (await file.fetch(asOwner("/items"))).json()) as Page).items;
    expect(listed!.text).toHaveLength(PREVIEW_CHARS);
    expect(listed!.size).toBe(text.length);
    expect(((await (await file.fetch(asOwner(`/items/${id}`))).json()) as Item).text).toBe(text);
  });

  it("answers its reads only through appOS, and triage only to owners and editors", async () => {
    const file = harvest();
    const { id } = (await (await file.onWebhook(hook("hi", "text/plain"))).json()) as { id: string };
    expect((await file.fetch(new Request("https://actor.local/items"))).status).toBe(401);
    const viewer = new Request(`https://actor.local/items/${id}`, { method: "POST", headers: { "x-appos-user": "v", "x-appos-roles": "viewer" }, body: JSON.stringify({ state: "kill", note: "Spam." }) });
    expect((await file.fetch(viewer)).status).toBe(403);
    expect(await (await file.fetch(asOwner("/url"))).json()).toEqual({ url: "https://hooks.example/h/abc" });
  });

  it("pages older items", () => {
    const sql = memorySql();
    const many = new Items((q, ...b) => sql.exec(q, ...b).toArray());
    expect(many.list().items).toEqual([]);
    for (let i = 0; i < 105; i++) many.add({ text: `item ${i}` }, i);
    const first = many.list();
    expect(first.items).toHaveLength(100);
    expect(first.items[0]!.text).toBe("item 104");
    const rest = many.list({ before: first.next });
    expect(rest.items.map((i) => i.text)).toEqual(["item 4", "item 3", "item 2", "item 1", "item 0"]);
    expect(rest.next).toBeUndefined();
  });

  it("lets an agent list, filter and mark items through the webhook URL, with a note and links", async () => {
    const file = harvest();
    const post = async (o: object) => ((await (await file.onWebhook(hook(JSON.stringify(o)))).json()) as { id: string }).id;
    const a = await post({ text: "Board: the step list jumps\nwhen a run ends", card: "AUI-392", repo: "assistant-ui/board" });
    const b = await post({ text: "Search is slow", card: "AUI-400" });
    const c = await post({ text: "Add dark mode" });
    const call = async (o: object) => {
      const res = await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })));
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const list = async (o: object = {}) => ((await call({ op: "list", ...o })).body as { items: Listed[] }).items;

    const all = await list();
    expect(all.map((i) => i.id)).toEqual([c, b, a]);
    expect(all[2]).toEqual({ id: a, created: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), status: "new", card: "AUI-392", repo: "assistant-ui/board", text: "Board: the step list jumps\nwhen a run ends", size: 42 });
    expect((await list({ card: "AUI-400" })).map((i) => i.id)).toEqual([b]);
    expect(await list({ since: Date.now() + 60_000 })).toEqual([]);
    // One by id (harvest show).
    expect((await list({ id: b })).map((i) => i.id)).toEqual([b]);
    expect(await list({ id: "h_nothing" })).toEqual([]);

    expect(await call({ op: "mark", id: a, status: "fixed", note: "Fixed the jump.", links: ["https://github.com/assistant-ui/appOS/pull/120", "AUI-421"] })).toEqual({ status: 200, body: { id: a, status: "fixed" } });
    expect((await call({ op: "mark", id: b, status: "invalid", note: "Can't reproduce: 40 ms on 5k cards." })).status).toBe(200);
    expect((await call({ op: "mark", id: c, status: "needs-owner", note: "A design call: which palette?", links: ["assistant-ui/appOS#99"] })).status).toBe(200);
    expect(await list({ status: "fixed" })).toEqual([expect.objectContaining({ id: a, status: "fixed", note: "Fixed the jump.", links: ["https://github.com/assistant-ui/appOS/pull/120", "AUI-421"] })]);
    expect(await list({ status: "new" })).toEqual([]);

    // The page sees each mark, counts the new states, and its own triage overrides the state but keeps the mark.
    const page = (await (await file.fetch(asOwner("/items"))).json()) as Page;
    expect(page.counts).toEqual({ new: 0, keep: 0, park: 0, kill: 0, fixed: 1, invalid: 1, "needs-owner": 1 });
    expect(page.items.find((i) => i.id === c)!.mark).toEqual({ state: "needs-owner", note: "A design call: which palette?", links: ["assistant-ui/appOS#99"], at: expect.any(Number) });
    await file.fetch(asOwner(`/items/${c}`, { method: "POST", body: JSON.stringify({ state: "keep" }) }));
    const kept = ((await (await file.fetch(asOwner("/items?state=keep"))).json()) as Page).items;
    expect(kept.map((i) => [i.id, i.state, i.mark?.state])).toEqual([[c, "keep", "needs-owner"]]);
    expect((await (await file.fetch(asOwner("/items?state=needs-owner"))).json()) as Page).toMatchObject({ items: [] });

    // Refused: no note (on every status but keep), fixed with no link, a state that isn't one, a link that isn't one, too many, an unknown id or op.
    for (const bad of [
      { op: "mark", id: b, status: "invalid" },
      { op: "mark", id: b, status: "park", note: " " },
      { op: "mark", id: b, status: "kill" },
      { op: "mark", id: b, status: "new" },
      { op: "mark", id: b, status: "needs-owner" },
      { op: "mark", id: b, status: "fixed", links: ["AUI-1"] },
      { op: "mark", id: b, status: "fixed", note: "done" },
      { op: "mark", id: b, status: "maybe", note: "hmm" },
      { op: "mark", id: b, status: "keep", note: "x", links: ["javascript:alert(1)"] },
      { op: "mark", id: b, status: "keep", note: "x", links: ["AUI-1", "AUI-2", "AUI-3", "AUI-4"] },
      { op: "mark", id: b, status: "keep", note: "x".repeat(501) },
      { op: "list", status: "maybe" },
      { op: "list", since: "yesterday" },
      { op: "list", id: 7 },
      { op: "nope" },
    ])
      expect((await call(bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await call({ op: "mark", id: b, status: "park" })).body).toEqual({ error: "bad-mark", message: "Say why in a note: every status but keep needs one." });
    expect((await list({ id: b }))[0]).toMatchObject({ status: "invalid", note: "Can't reproduce: 40 ms on 5k cards." });
    // Keep needs no note, and keeps the one it had.
    expect(await call({ op: "mark", id: b, status: "keep" })).toEqual({ status: 200, body: { id: b, status: "keep" } });
    expect((await list({ id: b }))[0]).toMatchObject({ status: "keep", note: "Can't reproduce: 40 ms on 5k cards." });
    expect((await call({ op: "mark", id: "h_nothing", status: "keep", note: "x" })).status).toBe(404);
    expect((await call({ op: "get", id: "h_nothing" })).status).toBe(404);
    // None of these became an item.
    expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items).toHaveLength(3);
  });

  it("answers an agent in pages that fit a webhook's 2,000 characters, and a long text in parts", async () => {
    const file = harvest();
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.unshift(((await (await file.onWebhook(hook(`Item ${i}: ${"words ".repeat(i * 3)}`, "text/plain"))).json()) as { id: string }).id);
    // Quotes, newlines and emoji: escaped JSON is longer than its text, and an emoji is two UTF-16 units.
    const long = `A long log\n${'"quoted" 🙂 line\n'.repeat(400)}`;
    const big = ((await (await file.onWebhook(hook(long, "text/plain"))).json()) as { id: string }).id;
    ids.unshift(big);

    const call = async (o: object) => {
      const text = await (await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })))).text();
      expect(text.length).toBeLessThanOrEqual(ANSWER_CHARS);
      return JSON.parse(text);
    };
    const seen: Listed[] = [];
    let before: number | undefined;
    let pages = 0;
    do {
      const page = (await call({ op: "list", before })) as { items: Listed[]; next?: number };
      seen.push(...page.items);
      before = page.next;
      pages++;
    } while (before !== undefined);
    expect(seen.map((i) => i.id)).toEqual(ids);
    expect(pages).toBeGreaterThan(3);
    // The long one came alone and cut; get gives the rest by character, emoji and all.
    const first = seen[0]!;
    expect(first.size).toBe([...long].length);
    expect([...first.text].length).toBeLessThan(first.size);
    let text = first.text;
    while ([...text].length < first.size) text += ((await call({ op: "get", id: big, from: [...text].length })) as { text: string }).text;
    expect(text).toBe(long);
    expect(seen.slice(1).every((i) => [...i.text].length === i.size)).toBe(true);
  });

  it("adds the mark and state_by columns to a file from before triage, once, and keeps its items", () => {
    const sql = memorySql();
    const exec = (q: string, ...b: unknown[]) => sql.exec(q, ...b).toArray();
    // A file as build 2 made it: kept on the page (state_at, nobody recorded).
    exec(`CREATE TABLE items (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, text TEXT NOT NULL, src TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new', state_at INTEGER)`);
    exec(`INSERT INTO items (id, at, text, src, state, state_at) VALUES ('h_old123', 1, 'from before', '{"card":"AUI-1"}', 'keep', 2)`);
    exec(`INSERT INTO items (id, at, text, src, state, state_at) VALUES ('h_old456', 3, 'also from before', '{}', 'keep', 4)`);
    const items = new Items(exec);
    expect(items.get("h_old456")).toEqual({ id: "h_old456", at: 3, state: "keep", text: "also from before", size: 16, from: {}, changed: 4 });
    expect(items.mark("h_old123", { state: "fixed", note: "done", links: ["AUI-1"] }, "agent", 5)).toBe(true);
    // Its next start: the columns are there already.
    const again = new Items(exec);
    expect(again.get("h_old123")).toEqual({ id: "h_old123", at: 1, state: "fixed", text: "from before", size: 11, from: { card: "AUI-1" }, mark: { state: "fixed", note: "done", links: ["AUI-1"], at: 5 }, changed: 5, changedBy: "agent" });
  });

  it("says when and by whom each status last changed, and lists what changed since", async () => {
    const file = harvest();
    const post = async (text: string) => ((await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string }).id;
    const call = async (o: object) => (await (await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })))).json()) as { items: Listed[] };
    const [a, b, c] = [await post("One"), await post("Two"), await post("Three")];
    expect((await call({ op: "list" })).items.every((i) => i.changed === undefined && i.changedBy === undefined)).toBe(true);

    const before = Date.now();
    await call({ op: "mark", id: a, status: "invalid", note: "Can't reproduce." });
    await file.fetch(asOwner(`/items/${b}`, { method: "POST", body: JSON.stringify({ state: "keep" }) }));
    // A CLI's token through REST is an agent, not the page.
    await file.fetch(new Request(`https://actor.local/items/${c}`, { method: "POST", headers: { "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-via": "cli" }, body: JSON.stringify({ state: "park", note: "Later." }) }));
    const changed = (await call({ op: "list", changedSince: before })).items;
    expect(changed.map((i) => [i.id, i.status, i.changedBy])).toEqual([
      [c, "park", "agent"],
      [b, "keep", "page"],
      [a, "invalid", "agent"],
    ]);
    expect(Date.parse(changed[0]!.changed!)).toBeGreaterThanOrEqual(before);
    expect((await call({ op: "list", changedSince: Date.now() + 60_000 })).items).toEqual([]);
    expect((await file.onWebhook(hook(JSON.stringify({ op: "list", changedSince: "today", text: "" })))).status).toBe(400);
  });

  it("a triage call to a Harvest from before triage is refused, not kept as an item", () => {
    // What an older build's parsePost made of the CLI's calls: they carry `text: ""` for this.
    expect(parsePost("application/json", JSON.stringify({ op: "list", text: "" }))).toEqual({ error: expect.any(String) });
  });

  it("parses a post's provenance and drops what it doesn't know", () => {
    expect(parsePost("application/json", JSON.stringify({ text: "t", run: "r", id: "bad id!" }))).toEqual({ text: "t", from: { run: "r" } });
    expect(parsePost("application/json", "[1,2]")).toEqual({ text: "[1,2]", from: {} });
  });
});

// --- The CLI

const CLI = join(import.meta.dirname, "../../apps/harvest/cli/harvest.mjs");

function run(args: string[], env: Record<string, string>, stdin?: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? "", HOME: env.XDG_CONFIG_HOME ?? tmpdir(), ...env }, cwd: join(import.meta.dirname, "../..") });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => resolve({ code: code ?? -1, out, err }));
    p.stdin.end(stdin ?? "");
  });
}

/**
 * A Harvest file behind a local HTTP server, as its webhook URL reaches it: POSTs only, the answer cut at 2,000
 * characters. `listIgnoresId`: list as Harvest's build 3 does, every item whatever `id` says.
 */
async function serve(file: InstanceType<typeof Harvest>, { listIgnoresId = false } = {}) {
  const seen: Record<string, unknown>[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    if (req.method !== "POST") return void res.writeHead(405).end();
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body = Buffer.concat(chunks).toString("utf8");
    const call = JSON.parse(body) as Record<string, unknown>;
    seen.push(call);
    if (listIgnoresId && call.op === "list") body = JSON.stringify({ ...call, id: undefined });
    const answer = await file.onWebhook(new Request("https://actor.local/_webhook", { method: "POST", headers: { "content-type": req.headers["content-type"] ?? "" }, body }));
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end((await answer.text()).slice(0, 2000));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}/hook`, seen, close: () => server.close() };
}

describe("the harvest CLI", () => {
  it("posts its text with provenance and prints the item's id", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const posted = await run(["The board's search is slow", "--card", "AUI-392"], { HARVEST_URL: at.url, CLAUDE_CODE_SESSION_ID: "sess-1" });
      expect(posted.err).toBe("");
      expect(posted.code).toBe(0);
      const id = posted.out.trim();
      expect(id).toMatch(/^h_[A-Za-z0-9_-]{12}$/);
      expect(at.seen[0]).toMatchObject({ id, text: "The board's search is slow", card: "AUI-392", run: "sess-1", cwd: join(import.meta.dirname, "../..") });
      expect(at.seen[0]!.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(at.seen[0]!.repo).toBeTruthy();

      const piped = await run(["-"], { HARVEST_URL: at.url }, "a whole log\nline two\n");
      expect(piped.code).toBe(0);
      const page = (await (await file.fetch(asOwner("/items"))).json()) as Page;
      expect(page.items.map((i) => [i.id, i.text])).toEqual([
        [piped.out.trim(), "a whole log\nline two\n"],
        [id, "The board's search is slow"],
      ]);
    } finally {
      at.close();
    }
  });

  it("lists and marks: post, list, mark, list again", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      const id = (await run(["The step list jumps when a run ends", "--card", "AUI-392"], env)).out.trim();
      const other = (await run(["-"], env, `A whole log\n${"x".repeat(5000)}\n`)).out.trim();
      const listed = await run(["list", "--status", "new", "--json"], env);
      expect(listed.err).toBe("");
      const items = JSON.parse(listed.out) as Listed[];
      expect(items.map((i) => [i.id, i.status, i.card])).toEqual([
        [other, "new", undefined],
        [id, "new", "AUI-392"],
      ]);
      // Whole, though the log is longer than one answer.
      expect(items[0]!.text).toBe(`A whole log\n${"x".repeat(5000)}\n`);
      expect((await run(["list", "--card", "AUI-392", "--since", "1h", "--json"], env)).out).toContain(id);

      const marked = await run(["mark", id, "fixed", "--note", "Fixed in the step list.", "--link", "https://github.com/assistant-ui/board/pull/7", "--link=AUI-392"], env);
      expect(marked).toEqual({ code: 0, out: `${id} fixed\n`, err: "" });
      expect((await run(["mark", other, "invalid", "--note", "Not a bug: the log is from a stale build."], env)).code).toBe(0);
      const fixed = await run(["list", "--status", "fixed"], env);
      expect(fixed.out).toBe(`${id}  fixed  AUI-392  ${items[1]!.created.slice(0, 16).replace("T", " ")}\n  The step list jumps when a run ends\n  -> fixed: Fixed in the step list. (https://github.com/assistant-ui/board/pull/7, AUI-392)\n\n`);
      expect((await run(["list", "--status", "new"], env)).err).toBe("No items.\n");

      // What Harvest refuses comes back as its own words; what the CLI can tell, before it sends.
      expect(await run(["mark", id, "fixed", "--note", "again"], env)).toMatchObject({ code: 1, err: "Harvest answered 400: fixed needs a link: the PR, commit or card.\n" });
      expect((await run(["mark", id, "fixed"], env)).code).toBe(2);
      expect((await run(["list", "--note", "x"], env)).code).toBe(2);
      expect((await run(["list", "--since", "soon"], env)).code).toBe(2);
      expect((await run(["Hello", "--status", "new"], env)).code).toBe(2);
      // Posts that start with these words are still posts.
      expect((await run(["list view is slow"], env)).code).toBe(0);
      expect((await run(["--", "mark", "these", "two", "words"], env)).code).toBe(0);
      expect((await run(["The", "board", "is", "slow"], env)).code).toBe(0);
      expect(((await (await file.fetch(asOwner("/items?state=new"))).json()) as Page).items.map((i) => i.text)).toEqual(["The board is slow", "mark these two words", "list view is slow"]);
    } finally {
      at.close();
    }
  });

  it("marks with a note for every status but keep, and lists what changed since", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      const post = async (text: string) => ((await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string }).id;
      const [id, other] = [await post("The step list jumps"), await post("A stale log")];
      // Every status but keep says why, before anything is sent.
      for (const status of ["park", "kill", "new", "invalid", "needs-owner"])
        expect(await run(["mark", other, status, "--note", " "], env), status).toEqual({ code: 2, out: "", err: `harvest mark ${status} needs --note "<why>": every status but keep says why.\n` });
      expect(at.seen).toEqual([]);
      expect((await run(["mark", other, "invalid", "--note", "Not a bug: the log is from a stale build."], env)).code).toBe(0);
      expect(await run(["mark", id, "keep"], env)).toEqual({ code: 0, out: `${id} keep\n`, err: "" });

      const changed = JSON.parse((await run(["list", "--changed-since", "1h", "--json"], env)).out) as Listed[];
      expect(changed.map((i) => [i.id, i.status, i.note, i.changedBy])).toEqual([
        [other, "invalid", "Not a bug: the log is from a stale build.", "agent"],
        [id, "keep", undefined, "agent"],
      ]);
      expect((await run(["list", "--changed-since", "soon"], env)).err).toMatch(/^--changed-since is 30m/);
    } finally {
      at.close();
    }
  });

  it("shows one item by id, whole, with its mark", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      const text = `A whole log\n${"x".repeat(5000)}\n`;
      const id = (await run(["-", "--card", "AUI-458"], env, text)).out.trim();
      for (let i = 0; i < 20; i++) await file.onWebhook(hook(`Item ${i}: ${"words ".repeat(40)}`, "text/plain"));
      await run(["mark", id, "fixed", "--note", "Fixed in the step list.", "--link", "AUI-458"], env);

      const before = at.seen.length;
      const shown = JSON.parse((await run(["show", id, "--json"], env)).out) as Listed;
      expect(shown).toEqual({ id, created: expect.any(String), status: "fixed", card: "AUI-458", repo: expect.any(String), text, size: text.length, note: "Fixed in the step list.", links: ["AUI-458"], changed: expect.any(String), changedBy: "agent" });
      // One list call for it (by id), then its text's parts.
      expect(at.seen.slice(before).map((c) => [c.op, c.id])).toEqual([["list", id], ...Array.from({ length: at.seen.length - before - 1 }, () => ["get", id])]);
      const printed = await run(["show", id], env);
      expect(printed.err).toBe("");
      expect(printed.out).toBe(`${id}  fixed  AUI-458  ${shown.created.slice(0, 16).replace("T", " ")}\n  A whole log\n  ${"x".repeat(5000)}\n  -> fixed: Fixed in the step list. (AUI-458)\n\n`);

      expect(await run(["show", "h_nothing1"], env)).toEqual({ code: 1, out: "", err: "No item h_nothing1 in this Harvest.\n" });
      expect((await run(["show", "not an id!"], env)).code).toBe(2);
      expect((await run(["show"], env)).code).toBe(2);
    } finally {
      at.close();
    }
  });

  it("finds an item by paging when the Harvest's list doesn't take an id yet (build 3)", async () => {
    const file = harvest();
    const at = await serve(file, { listIgnoresId: true });
    try {
      const env = { HARVEST_URL: at.url };
      const id = (await run(["The oldest item"], env)).out.trim();
      for (let i = 0; i < 30; i++) await file.onWebhook(hook(`Item ${i}: ${"words ".repeat(40)}`, "text/plain"));
      const shown = await run(["show", id, "--json"], env);
      expect(shown.err).toBe("");
      expect(JSON.parse(shown.out)).toMatchObject({ id, text: "The oldest item" });
    } finally {
      at.close();
    }
  });

  it("refuses a first word that reads like a command instead of posting it", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      expect(await run(["show", "h_x"], env)).toMatchObject({ code: 2, out: "" });
      const get = await run(["get", "h_x"], env);
      expect(get).toMatchObject({ code: 2, out: "" });
      expect(get.err).toBe(`harvest has no command "get" (it has list, show, mark, url), so this wasn't posted. To post it, quote the whole text: harvest "get h_x" (or harvest -- get h_x).\n`);
      for (const argv of [["status"], ["mark", "h_x"], ["mark", "h_x", "keep", "now"], ["list", "new"], ["url", "a", "b"], ["triage", "h_x", "keep"], ["flaky"]])
        expect((await run(argv, env)).code, argv.join(" ")).toBe(2);
      expect(at.seen).toEqual([]);
      // Quoted, or after --, it's text.
      expect((await run(["show h_x is missing"], env)).code).toBe(0);
      expect((await run(["--", "flaky"], env)).code).toBe(0);
      expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items.map((i) => i.text)).toEqual(["flaky", "show h_x is missing"]);
    } finally {
      at.close();
    }
  });

  it("stops quietly when its reader does (harvest list | head)", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      for (let i = 0; i < 40; i++) await file.onWebhook(hook(`item ${i}\n${"some text ".repeat(50)}`, "text/plain"));
      const done = await new Promise<{ code: number | null; err: string }>((resolve) => {
        const p = spawn(process.execPath, [CLI, "list"], { env: { PATH: process.env.PATH ?? "", HOME: tmpdir(), HARVEST_URL: at.url } });
        let err = "";
        p.stderr.on("data", (d) => (err += d));
        // Like head: read the first chunk, then go.
        p.stdout.once("data", () => p.stdout.destroy());
        p.on("close", (code) => resolve({ code, err }));
      });
      expect(done).toEqual({ code: 0, err: "" });
    } finally {
      at.close();
    }
  });

  it("saves its address for later posts, readable by its user only", async () => {
    const file = harvest();
    const at = await serve(file);
    const config = mkdtempSync(join(tmpdir(), "harvest-cli-"));
    try {
      expect((await run(["Hello from a test"], { XDG_CONFIG_HOME: config })).code).toBe(1);
      expect((await run(["url", at.url], { XDG_CONFIG_HOME: config })).code).toBe(0);
      const saved = join(config, "harvest/config.json");
      expect(JSON.parse(readFileSync(saved, "utf8"))).toEqual({ url: at.url });
      expect(statSync(saved).mode & 0o777).toBe(0o600);
      expect((await run(["url"], { XDG_CONFIG_HOME: config })).out.trim()).toBe(at.url);
      const posted = await run(["Hello from a test"], { XDG_CONFIG_HOME: config });
      expect(posted.code).toBe(0);
      expect(at.seen).toHaveLength(1);
    } finally {
      at.close();
    }
  });
});

describe("the published app (public/apps/harvest)", () => {
  const DID = "did:web:appos.assistant-ui.workers.dev:apps:harvest";
  const FEED = "https://appos.assistant-ui.workers.dev/apps/harvest/updates.json";
  const dir = join(import.meta.dirname, "../../public/apps/harvest");
  const doc = JSON.parse(readFileSync(join(dir, "did.json"), "utf8"));

  it("its DID document lists one key and the feed", () => {
    expect(doc.id).toBe(DID);
    expect(keysFromDidDocument(doc, DID)).toHaveLength(1);
    expect(updateFeedsFromDidDocument(doc, DID)).toEqual([FEED]);
  });

  it("every build is signed as its DID by that key", async () => {
    const feed = JSON.parse(readFileSync(join(dir, "updates.json"), "utf8")) as { versions: { version: string; build: number; src: string }[] };
    expect(feed.versions.length).toBeGreaterThan(0);
    for (const { version, build, src } of feed.versions) {
      const signed = parseSignedBundle(new Uint8Array(readFileSync(join(dir, src))));
      expect(signed.webBundleId).toBe(DID);
      expect(await verifySignatures(signed)).toEqual(keysFromDidDocument(doc, DID));
      expect(readManifest(signed.bundle)).toMatchObject({ version, build, did: DID, update: FEED, home: true });
    }
  });

  it("its newest build passes a host's deploy checks, with its Harvest LiveWorker", async () => {
    const verified = await verifyDeploy(new Uint8Array(readFileSync(join(dir, "harvest.swbn"))), undefined, { fetcher: async () => Response.json(doc) });
    expect(verified.record.did).toBe(DID);
    expect(verified.record.backend?.classes).toEqual(["Harvest"]);
  });
});
