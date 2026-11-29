// Harvest (apps/harvest): agents post items through the file's MCP server, signed in, a person lists and triages
// them on the page, and the `harvest` CLI posts (with what it can find), lists and marks through those MCP tools with
// the appOS CLI's sign-in (AUI-540). Nobody who isn't signed in to the file posts, reads or triages: there is no
// webhook URL and no URL the file signs.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { backendModules } from "../../cloud/runtime";
import { Items, PREVIEW_CHARS, type Item, type Listed, type Page } from "../../apps/harvest/backend/src/items";
import { LIST_CHARS } from "../../apps/harvest/backend/src/mcp";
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
// Harvest's class as the platform runs it: wrapped by the platform module, which gives it env.appos and hands /mcp
// to onMcp with who calls.
const dir = mkdtempSync(join(tmpdir(), "harvest-unit-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const source = `export { Harvest } from ${JSON.stringify(resolve(import.meta.dirname, "../../apps/harvest/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Harvest"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../apps/harvest/backend/src/index").Harvest;
const { Harvest } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Harvest: Bare };
type HarvestFile = InstanceType<Bare>;

/** A Durable Object's SQL over node:sqlite. */
function memorySql(db = new DatabaseSync(":memory:")) {
  return { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
}

/** A schedule the file asked for (env.appos.schedule): when, and its key. */
type Scheduled = { at: number; key: string };
const schedules = new WeakMap<object, Scheduled[]>();

/** A Harvest file, attached to its platform as appOS attaches it; its schedules in `schedules`. */
function harvest(): HarvestFile {
  const file = new Harvest({ storage: { sql: memorySql() } } as never, {} as never);
  const scheduled: Scheduled[] = [];
  const info = { app: "did:web:appos.example:apps:harvest", owner: "simon", version: "1", instance: { className: "Harvest", name: "h1", owner: "simon" }, origins: ["https://appos.example"] };
  // The platform module's schedule hands it the time in ms.
  const platform = { schedule: async (at: number, _data: unknown, { key }: { key: string }) => void scheduled.push({ at, key }) };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach(platform, info);
  schedules.set(file, scheduled);
  return file;
}

const as = (user: string, role: string) => ({ "x-appos-user": user, "x-appos-roles": role, "x-appos-via": "mcp" });
const asOwner = (path: string, init: RequestInit = {}) =>
  new Request(`https://actor.local${path}`, { ...init, headers: { "x-appos-user": "simon", "x-appos-roles": "owner", ...(init.headers as Record<string, string>) } });

/** One MCP call (2026-07-28, one request), as `headers`' person: its answer's result or error. */
async function mcp(file: HarvestFile, method: string, params: Record<string, unknown>, headers: Record<string, string> = as("simon", "owner")): Promise<{ status: number; result?: any; error?: any }> {
  const res = await file.fetch(
    new Request("https://actor.local/mcp", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(method === "tools/call" && { "mcp-name": String(params.name) }) },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } },
      }),
    }),
  );
  const raw = await res.text();
  if (!res.ok) return { status: res.status };
  const body = (res.headers.get("content-type") ?? "").includes("text/event-stream")
    ? raw
        .split("\n\n")
        .map((block) => block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join(""))
        .filter(Boolean)
        .map((d) => JSON.parse(d) as { id?: number })
        .find((m) => m.id === 1)
    : JSON.parse(raw);
  return { status: res.status, ...(body as object) };
}

/** A tool's structured answer; refused: its error text, as `refused`. */
async function tool(file: HarvestFile, name: string, args: Record<string, unknown> = {}, headers?: Record<string, string>): Promise<any> {
  const { result, error } = await mcp(file, "tools/call", { name, arguments: args }, headers);
  if (error || result?.isError) throw new Error(error?.message ?? result.content[0].text);
  return result.structuredContent;
}
const refusal = (p: Promise<unknown>) => p.then(
  () => "not refused",
  (e: Error) => e.message,
);
const post = async (file: HarvestFile, text: string, more: Record<string, unknown> = {}) => (await tool(file, "post", { text, ...more })).id as string;
const listed = async (file: HarvestFile, args: Record<string, unknown> = {}) => (await tool(file, "list", args)).items as Listed[];

describe("a Harvest file", () => {
  it("takes a post through MCP, lists it newest first on the page, and triages it there", async () => {
    const file = harvest();
    const id = await post(file, "Board: the step list jumps\nwhen a run ends", { card: "AUI-392", repo: "assistant-ui/board", cwd: "/x", commit: "abc1234", nonsense: "dropped" });
    await post(file, "raw log line 1\nline 2");

    const page = (await (await file.fetch(asOwner("/items?state=new"))).json()) as Page;
    expect(page.items.map((i) => i.text)).toEqual(["raw log line 1\nline 2", "Board: the step list jumps\nwhen a run ends"]);
    expect(page.items[1]!.from).toEqual({ card: "AUI-392", repo: "assistant-ui/board", cwd: "/x", commit: "abc1234" });
    expect(page.counts).toEqual({ new: 2, "in-progress": 0, snoozed: 0, park: 0, kill: 0, fixed: 0, invalid: 0, "needs-owner": 0 });

    const set = await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "park", note: "Later." }) }));
    expect(await set.json()).toEqual({ id, state: "park" });
    const parked = (await (await file.fetch(asOwner("/items?state=park"))).json()) as Page;
    expect(parked.items.map((i) => i.id)).toEqual([id]);
    expect((await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "maybe" }) }))).status).toBe(400);
  });

  it("asks the page for a reason on every triage, and shows it with the item", async () => {
    const file = harvest();
    const id = await post(file, "Search is slow");
    const triage = async (body: object) => {
      const res = await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const item = async () => (await (await file.fetch(asOwner(`/items/${id}`))).json()) as Item;

    // No reason: refused, and nothing changes.
    for (const state of ["park", "kill", "new", "invalid", "needs-owner"])
      for (const body of [{ state }, { state, note: "   " }])
        expect(await triage(body), JSON.stringify(body)).toEqual({ status: 400, body: { error: "bad-mark", message: "Say why in a note: every status but in-progress needs one." } });
    expect(await triage({ state: "fixed", note: "Done." })).toMatchObject({ status: 400, body: { message: "fixed needs a link: the PR, commit or card." } });
    expect(await item()).toMatchObject({ state: "new" });
    expect((await item()).mark).toBeUndefined();

    // With one: the state, and the reason under the item.
    expect(await triage({ state: "park", note: " Not this month. " })).toEqual({ status: 200, body: { id, state: "park" } });
    expect((await item()).mark).toEqual({ state: "park", note: "Not this month.", links: [], at: expect.any(Number) });
    // The next reason replaces it; so does putting it back in New.
    expect((await triage({ state: "kill", note: "Not worth it." })).status).toBe(200);
    expect((await item()).mark).toMatchObject({ state: "kill", note: "Not worth it." });
    expect((await triage({ state: "new", note: "Pressed Kill by mistake." })).status).toBe(200);
    expect(await item()).toMatchObject({ state: "new", mark: { state: "new", note: "Pressed Kill by mistake." } });
    // Keep is gone: refused, with what to send instead.
    expect(await triage({ state: "keep" })).toEqual({ status: 400, body: { error: "bad-mark", message: "Keep is gone: mark it park if it can wait, or in-progress if you're working on it." } });
  });

  it("lists a long item cut short on the page, and gives it whole by id", async () => {
    const file = harvest();
    const text = `A long log\n${"y".repeat(PREVIEW_CHARS * 2)}`;
    const id = await post(file, text);
    const [item] = ((await (await file.fetch(asOwner("/items"))).json()) as Page).items;
    expect(item!.text).toHaveLength(PREVIEW_CHARS);
    expect(item!.size).toBe(text.length);
    expect(((await (await file.fetch(asOwner(`/items/${id}`))).json()) as Item).text).toBe(text);
  });

  it("refuses every post, read and triage from anyone not signed in to the file: no webhook, no URL it signs", async () => {
    const file = harvest();
    const id = await post(file, "hi");
    const nobody = { "content-type": "application/json" };
    // The page's routes, signed out.
    expect((await file.fetch(new Request("https://actor.local/items"))).status).toBe(401);
    expect((await file.fetch(new Request(`https://actor.local/items/${id}`))).status).toBe(401);
    expect((await file.fetch(new Request(`https://actor.local/items/${id}`, { method: "POST", headers: nobody, body: JSON.stringify({ state: "kill", note: "Spam." }) }))).status).toBe(401);
    // MCP, signed out: no post, no list, no mark.
    for (const [name, args] of [
      ["post", { text: "From nobody" }],
      ["list", {}],
      ["mark", { id, status: "kill", note: "Spam." }],
    ] as const)
      expect((await mcp(file, "tools/call", { name, arguments: args }, {})).status, name).toBe(401);
    // No webhook door: the platform answers a delivery 404 when the backend has no onWebhook.
    expect("onWebhook" in file).toBe(false);
    // Nor the routes it had: the webhook URL, and the reads at a URL it signed.
    expect((await file.fetch(asOwner("/url"))).status).toBe(404);
    expect((await file.fetch(asOwner("/read/e30"))).status).toBe(404);
    expect((await file.fetch(new Request("https://actor.local/read/e30"))).status).toBe(401);
    // A viewer reads but doesn't triage, on the page or through MCP.
    const viewer = new Request(`https://actor.local/items/${id}`, { method: "POST", headers: { "x-appos-user": "v", "x-appos-roles": "viewer" }, body: JSON.stringify({ state: "kill", note: "Spam." }) });
    expect((await file.fetch(viewer)).status).toBe(403);
    expect(await refusal(tool(file, "mark", { id, status: "kill", note: "Spam." }, as("v", "viewer")))).toBe("Only the file's owner and editors triage.");
    expect(await refusal(tool(file, "post", { text: "Mine" }, as("v", "viewer")))).toBe("Only the file's owner and editors post here.");
    expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items.map((i) => i.text)).toEqual(["hi"]);
  });

  it("says when and by whom each status last changed, and lists what changed since", async () => {
    const file = harvest();
    const [a, b, c] = [await post(file, "One"), await post(file, "Two"), await post(file, "Three")];
    expect((await listed(file)).every((i) => i.changed === undefined && i.changedBy === undefined)).toBe(true);

    const before = Date.now();
    await tool(file, "mark", { id: a, status: "invalid", note: "Can't reproduce." });
    await file.fetch(asOwner(`/items/${b}`, { method: "POST", body: JSON.stringify({ state: "kill", note: "Spam." }) }));
    // A CLI's token through REST is an agent, not the page.
    await file.fetch(new Request(`https://actor.local/items/${c}`, { method: "POST", headers: { "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-via": "cli" }, body: JSON.stringify({ state: "park", note: "Later." }) }));
    const changed = await listed(file, { changedSince: new Date(before).toISOString() });
    expect(changed.map((i) => [i.id, i.status, i.changedBy])).toEqual([
      [c, "park", "agent"],
      [b, "kill", "page"],
      [a, "invalid", "agent"],
    ]);
    expect(Date.parse(changed[0]!.changed!)).toBeGreaterThanOrEqual(before);
    expect(await listed(file, { changedSince: new Date(Date.now() + 60_000).toISOString() })).toEqual([]);
  });

  it("puts an item in progress or snoozes it, and puts it back in New by itself: an hour with no mark, or the snooze's end", async () => {
    const t0 = Date.UTC(2026, 10, 28, 12);
    vi.useFakeTimers({ toFake: ["Date"], now: t0 });
    try {
      const file = harvest();
      const scheduled = schedules.get(file)!;
      const mark = (args: Record<string, unknown>) => tool(file, "mark", args);
      const one = async (id: string) => (await listed(file, { id }))[0]!;
      const at = (ms: number) => vi.setSystemTime(t0 + ms);
      const iso = (ms: number) => new Date(t0 + ms).toISOString();
      const [a, b, c] = [await post(file, "One"), await post(file, "Two"), await post(file, "Three")];
      const H = 3600_000;

      // In progress needs no note, and is back in an hour.
      expect(await mark({ id: a, status: "in-progress" })).toEqual({ id: a, status: "in-progress" });
      expect(await one(a)).toMatchObject({ status: "in-progress", changedBy: "agent", until: iso(H) });
      // Snoozed needs a note and an until in the next year, and nothing else takes an until.
      for (const [bad, message] of [
        [{ status: "snoozed", note: "After the release." }, "snoozed needs until: when it comes back to New, within a year."],
        [{ status: "snoozed", note: "After the release.", until: iso(-1) }, "snoozed needs until: when it comes back to New, within a year."],
        [{ status: "snoozed", note: "After the release.", until: iso(400 * 24 * H) }, "snoozed needs until: when it comes back to New, within a year."],
        [{ status: "snoozed", note: "After the release.", until: "tomorrow" }, "until is 30m, 2h, 3d, 1w or a date (2026-12-01), not tomorrow."],
        [{ status: "snoozed", until: "3h" }, "Say why in a note: every status but in-progress needs one."],
        [{ status: "park", note: "Later.", until: "3h" }, "until is for snoozed only."],
      ] as const)
        expect(await refusal(mark({ id: b, ...bad })), JSON.stringify(bad)).toBe(message);
      expect(await mark({ id: b, status: "snoozed", note: "After the release.", until: "3h" })).toEqual({ id: b, status: "snoozed" });
      expect(await one(b)).toMatchObject({ status: "snoozed", note: "After the release.", until: iso(3 * H) });
      // One schedule, at the soonest return.
      expect(scheduled.at(-1)).toEqual({ at: t0 + H, key: "back" });

      // Marked again, it stays: an hour from then.
      at(H / 2);
      await mark({ id: a, status: "in-progress", note: "Still on it." });
      expect(scheduled.at(-1)).toEqual({ at: t0 + 1.5 * H, key: "back" });
      // A status that isn't in-progress or snoozed ends it.
      await mark({ id: c, status: "in-progress" });
      await mark({ id: c, status: "fixed", note: "Done.", links: ["AUI-527"] });
      expect((await one(c)).until).toBeUndefined();

      // The schedule's turn early: nothing is due, and it waits for the next.
      const onSchedule = () => (file as unknown as { onSchedule(): Promise<void> }).onSchedule();
      at(H);
      await onSchedule();
      expect((await one(a)).status).toBe("in-progress");
      expect(scheduled.at(-1)).toEqual({ at: t0 + 1.5 * H, key: "back" });
      at(1.5 * H);
      await onSchedule();
      expect(await one(a)).toMatchObject({ status: "new", changedBy: "harvest", changed: iso(1.5 * H), note: "An hour in progress with no mark." });
      expect((await one(a)).until).toBeUndefined();
      expect(scheduled.at(-1)).toEqual({ at: t0 + 3 * H, key: "back" });
      at(3 * H);
      const count = scheduled.length;
      await onSchedule();
      expect(await one(b)).toMatchObject({ status: "new", changedBy: "harvest", note: "Its snooze ended." });
      // Nothing left to come back; a second turn changes nothing.
      expect(scheduled.length).toBe(count);
      await onSchedule();
      expect((await one(b)).changed).toBe(iso(3 * H));
      // The page shows it back in New, with why.
      const page = (await (await file.fetch(asOwner("/items?state=new"))).json()) as Page;
      expect(page.items.map((i) => [i.id, i.mark?.state, i.mark?.note])).toEqual([
        [b, "new", "Its snooze ended."],
        [a, "new", "An hour in progress with no mark."],
      ]);
    } finally {
      vi.useRealTimers();
    }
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

  it("adds the mark, state_by and back_at columns to a file from before triage, once, and keeps its items", () => {
    const sql = memorySql();
    const exec = (q: string, ...b: unknown[]) => sql.exec(q, ...b).toArray();
    // A file as build 2 made it: kept on the page (state_at, nobody recorded).
    exec(`CREATE TABLE items (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, text TEXT NOT NULL, src TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new', state_at INTEGER)`);
    exec(`INSERT INTO items (id, at, text, src, state, state_at) VALUES ('h_old123', 1, 'from before', '{"card":"AUI-1"}', 'keep', 2)`);
    exec(`INSERT INTO items (id, at, text, src, state, state_at) VALUES ('h_old456', 3, 'also from before', '{}', 'keep', 4)`);
    const items = new Items(exec);
    // Kept items go back to New, by Harvest itself.
    expect(items.get("h_old456")).toEqual({ id: "h_old456", at: 3, state: "new", text: "also from before", size: 16, from: {}, mark: { state: "new", note: "Was kept (Keep is gone).", links: [], at: expect.any(Number) }, changed: expect.any(Number), changedBy: "harvest" });
    expect(items.mark("h_old123", { state: "fixed", note: "done", links: ["AUI-1"] }, "agent", 5)).toBe("new");
    expect(items.mark("h_nothing", { state: "park", note: "x", links: [] }, "agent", 5)).toBeUndefined();
    // Its next start: the columns are there already.
    const again = new Items(exec);
    expect(again.get("h_old123")).toEqual({ id: "h_old123", at: 1, state: "fixed", text: "from before", size: 11, from: { card: "AUI-1" }, mark: { state: "fixed", note: "done", links: ["AUI-1"], at: 5 }, changed: 5, changedBy: "agent" });
  });

  it("puts every kept item back in New on its first start since Keep went, keeping its note and links", () => {
    const sql = memorySql();
    const exec = (q: string, ...b: unknown[]) => sql.exec(q, ...b).toArray();
    const items = new Items(exec);
    for (const id of ["h_noted1", "h_bare12", "h_parked", "h_odd123", "h_going1", "h_other1"]) exec(`INSERT INTO items (id, at, text, src) VALUES (?, 1, ?, '{}')`, id, id);
    // As build 10 left them: an agent's keep with a note, a keep with no mark, a keep that kept a park's reason, a keep
    // whose mark isn't JSON, and an item in progress (no note) that kept a keep's mark.
    exec(`UPDATE items SET state = 'keep', state_by = 'agent', state_at = 2, mark = ? WHERE id = 'h_noted1'`, JSON.stringify({ state: "keep", note: "Follow-up on AUI-1.", links: ["AUI-1"], at: 2 }));
    exec(`UPDATE items SET state = 'keep', state_by = 'page', state_at = 2 WHERE id = 'h_bare12'`);
    exec(`UPDATE items SET state = 'keep', state_by = 'page', state_at = 3, mark = ? WHERE id = 'h_parked'`, JSON.stringify({ state: "park", note: "Not this month.", links: [], at: 2 }));
    exec(`UPDATE items SET state = 'keep', state_at = 2, mark = 'not json' WHERE id = 'h_odd123'`);
    exec(`UPDATE items SET state = 'in-progress', state_by = 'agent', state_at = 3, back_at = 99, mark = ? WHERE id = 'h_going1'`, JSON.stringify({ state: "keep", note: "Worth doing.", links: ["AUI-9"], at: 2 }));
    items.mark("h_other1", { state: "park", note: "Later.", links: [] }, "page", 2);

    const before = Date.now();
    const again = new Items(exec);
    const back = { state: "new", changedBy: "harvest", changed: expect.any(Number) };
    expect(again.get("h_noted1")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone): Follow-up on AUI-1.", links: ["AUI-1"] } });
    expect(again.get("h_bare12")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone).", links: [] } });
    expect(again.get("h_parked")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone): Not this month." } });
    expect(again.get("h_odd123")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone).", links: [] } });
    expect(again.get("h_noted1")!.changed).toBeGreaterThanOrEqual(before);
    // The item in progress stays as it is, with the keep's note under its own status.
    expect(again.get("h_going1")).toMatchObject({ state: "in-progress", changed: 3, changedBy: "agent", until: 99, mark: { state: "in-progress", note: "Was kept (Keep is gone): Worth doing.", links: ["AUI-9"] } });
    // Nothing else moves, and nothing is kept.
    expect(again.get("h_other1")).toMatchObject({ state: "park", changed: 2, changedBy: "page" });
    expect(again.list().counts).toEqual({ new: 4, "in-progress": 1, snoozed: 0, park: 1, kill: 0, fixed: 0, invalid: 0, "needs-owner": 0 });
    expect(exec(`SELECT count(*) AS n FROM items WHERE state = 'keep' OR mark LIKE '%"keep"%'`)).toEqual([{ n: 0 }]);
  });

});

// --- The CLI

const CLI = join(import.meta.dirname, "../../apps/harvest/cli/harvest.ts");
const DID = "did:web:appos.example:apps:harvest";
/** The app token the stub's appOS takes for the file (what /api/cloud/cli/token would have traded). */
const TOKEN = "app-token-for-harvest";

/**
 * A Harvest file behind a local HTTP server, as appOS cloud's CLI route reaches it: its MCP server at
 * `<file's CLI URL>/mcp`, for a request with the file's app token only (as the platform checks it), handed to the file
 * as its owner, with a CLI's via. `calls`: each tool call that got through.
 */
async function serve(file: HarvestFile) {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  let refused = 0;
  const path = `/api/cloud/cli/app/${encodeURIComponent(DID)}/actor/h1/mcp`;
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (new URL(req.url ?? "/", "http://x").pathname !== path) return void res.writeHead(404).end();
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      refused++;
      return void res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "signed-out" }));
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    if (body.length) {
      const message = JSON.parse(body.toString("utf8")) as { method?: string; params?: { name: string; arguments: Record<string, unknown> } };
      if (message.method === "tools/call") calls.push({ name: message.params!.name, arguments: message.params!.arguments });
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string" && k !== "authorization" && k !== "host") headers.set(k, v);
    for (const [k, v] of Object.entries({ "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-via": "cli" })) headers.set(k, v);
    const answer = await file.fetch(new Request("https://actor.local/mcp", { method: req.method, headers, ...(body.length && { body }) }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    if (answer.body) for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;
  return { origin, url: `${origin}${path.replace(/\/mcp$/, "")}`, calls, refused: () => refused, close: () => server.close() };
}

/**
 * A machine for the CLI: its config folder, with the file it posts to (as harvest login saves it) and, `signedIn`,
 * the app token the appOS CLI's sign-in caches for it (~/.config/appos/tokens.json); the host is its own provider.
 */
function machine(at: { origin: string; url: string }, { signedIn = true, token = TOKEN, saved = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), "harvest-cli-"));
  mkdirSync(join(home, "harvest"), { recursive: true });
  mkdirSync(join(home, "appos"), { recursive: true });
  if (saved) writeFileSync(join(home, "harvest", "config.json"), JSON.stringify({ file: at.url }));
  writeFileSync(join(home, "appos", "hosts.json"), JSON.stringify({ [at.origin]: { issuer: at.origin } }));
  if (signedIn) writeFileSync(join(home, "appos", "tokens.json"), JSON.stringify({ [at.url]: { token, expiresAt: Date.now() + 3600_000 } }));
  return home;
}

function run(home: string, args: string[], env: Record<string, string> = {}, stdin?: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: home, ...env }, cwd: join(import.meta.dirname, "../..") });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => done({ code: code ?? -1, out, err }));
    p.stdin.end(stdin ?? "");
  });
}

/** A CLI on a machine signed in to a served Harvest file. */
async function signedIn() {
  const file = harvest();
  const at = await serve(file);
  const home = machine(at);
  return { file, at, home, run: (args: string[], env?: Record<string, string>, stdin?: string) => run(home, args, env, stdin), close: () => (at.close(), rmSync(home, { recursive: true, force: true })) };
}

// Each test runs the CLI a dozen times or more, each a Node process: more than vitest's 5 s on a busy runner.
describe("the harvest CLI", { timeout: 60_000 }, () => {
  it("posts its text with provenance through the file's MCP post, signed in, and prints the item's id", async () => {
    const t = await signedIn();
    try {
      const posted = await t.run(["The board's search is slow", "--card", "AUI-392"], { CLAUDE_CODE_SESSION_ID: "sess-1" });
      expect(posted.err).toBe("");
      expect(posted.code).toBe(0);
      const id = posted.out.trim();
      expect(id).toMatch(/^h_[A-Za-z0-9_-]{12}$/);
      expect(t.at.calls[0]).toMatchObject({ name: "post", arguments: { text: "The board's search is slow", card: "AUI-392", run: "sess-1", cwd: join(import.meta.dirname, "../..") } });
      expect(t.at.calls[0]!.arguments.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(t.at.calls[0]!.arguments.repo).toBeTruthy();

      const piped = await t.run(["-"], {}, "a whole log\nline two\n");
      expect(piped.code).toBe(0);
      const page = (await (await t.file.fetch(asOwner("/items"))).json()) as Page;
      expect(page.items.map((i) => [i.id, i.text, i.from.card])).toEqual([
        [piped.out.trim(), "a whole log\nline two\n", undefined],
        [id, "The board's search is slow", "AUI-392"],
      ]);
      expect(await t.run(["-"], {}, "x".repeat(1024 * 1024 + 1))).toMatchObject({ code: 1, out: "" });
    } finally {
      t.close();
    }
  });

  it("refuses to post, list, show or mark without a sign-in, and says what its owner runs", async () => {
    const file = harvest();
    const at = await serve(file);
    const id = await post(file, "Already here");
    // No sign-in on this machine; a token appOS refuses (expired, revoked); no file saved yet.
    const out = machine(at, { signedIn: false });
    const stale = machine(at, { token: "revoked" });
    const fresh = machine(at, { saved: false });
    try {
      const signInFirst = `Not signed in to Harvest at ${at.origin}. Ask your owner to run this at their own terminal: harvest login ${at.url}\n`;
      for (const home of [out, stale])
        for (const argv of [["Posted while signed out"], ["list"], ["show", id], ["mark", id, "kill", "--note", "Spam."]])
          expect(await run(home, argv), `${home === out ? "signed out" : "refused"}: ${argv.join(" ")}`).toEqual({ code: 1, out: "", err: signInFirst });
      // The refused token went no further than appOS's door, and is forgotten.
      expect(at.refused()).toBeGreaterThan(0);
      expect(JSON.parse(readFileSync(join(stale, "appos", "tokens.json"), "utf8"))).toEqual({});
      expect(await run(fresh, ["Posted with no file"])).toEqual({
        code: 1,
        out: "",
        err: "Harvest needs a sign-in, and the file to post to: harvest login <its link> (Share in appOS, Copy link). Harvest has no URL that takes posts without one.\n",
      });
      // An agent's shell (no terminal) never starts a device login: it says what its owner runs, and saves nothing.
      expect(await run(out, ["login", at.url])).toEqual({ code: 1, out: "", err: `Not signed in to Harvest at ${at.origin}. Ask your owner to run this at their own terminal: harvest login ${at.url}\n` });
      expect(at.calls).toEqual([]);
      expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items.map((i) => [i.text, i.state])).toEqual([["Already here", "new"]]);
    } finally {
      at.close();
      for (const home of [out, stale, fresh]) rmSync(home, { recursive: true, force: true });
    }
  });

  it("logs in to a file by its link: checks it's a Harvest, and saves it readable by its user only", async () => {
    const file = harvest();
    const at = await serve(file);
    const home = machine(at, { saved: false });
    try {
      const login = await run(home, ["login", at.url]);
      expect(login).toEqual({ code: 0, out: `Signed in: harvest posts to ${at.url}.\n`, err: "" });
      const saved = join(home, "harvest", "config.json");
      expect(JSON.parse(readFileSync(saved, "utf8"))).toEqual({ file: at.url });
      expect(statSync(saved).mode & 0o777).toBe(0o600);
      expect((await run(home, ["Hello from a test"])).code).toBe(0);
      expect((await run(home, ["login", "not a url"])).code).toBe(2);
    } finally {
      at.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("lists and marks: post, list, mark, list again, in Harvest's words", async () => {
    const t = await signedIn();
    try {
      const id = (await t.run(["The step list jumps when a run ends", "--card", "AUI-392"])).out.trim();
      const other = (await t.run(["-"], {}, `A whole log\n${"x".repeat(5000)}\n`)).out.trim();
      const listedNew = await t.run(["list", "--status", "new", "--json"]);
      expect(listedNew.err).toBe("");
      const items = JSON.parse(listedNew.out) as Listed[];
      expect(items.map((i) => [i.id, i.status, i.card])).toEqual([
        [other, "new", undefined],
        [id, "new", "AUI-392"],
      ]);
      expect(items[0]!.text).toBe(`A whole log\n${"x".repeat(5000)}\n`);
      expect((await t.run(["list", "--card", "AUI-392", "--since", "1h", "--json"])).out).toContain(id);

      const marked = await t.run(["mark", id, "fixed", "--note", "Fixed in the step list.", "--link", "https://github.com/assistant-ui/board/pull/7", "--link=AUI-392"]);
      expect(marked).toEqual({ code: 0, out: `${id} fixed\n`, err: "" });
      expect((await t.run(["mark", other, "invalid", "--note", "Not a bug: the log is from a stale build."])).code).toBe(0);
      const fixed = await t.run(["list", "--status", "fixed"]);
      expect(fixed.out).toBe(`${id}  fixed  AUI-392  ${items[1]!.created.slice(0, 16).replace("T", " ")}\n  The step list jumps when a run ends\n  -> fixed: Fixed in the step list. (https://github.com/assistant-ui/board/pull/7, AUI-392)\n\n`);
      expect((await t.run(["list", "--status", "new"])).err).toBe("No items.\n");
      const changed = JSON.parse((await t.run(["list", "--changed-since", "1h", "--json"])).out) as Listed[];
      expect(changed.map((i) => [i.id, i.status, i.changedBy])).toEqual([
        [other, "invalid", "agent"],
        [id, "fixed", "agent"],
      ]);

      // What Harvest refuses comes back in its own words.
      expect(await t.run(["mark", id, "fixed", "--note", "again"])).toEqual({ code: 1, out: "", err: "fixed needs a link: the PR, commit or card.\n" });
      expect(await t.run(["mark", id, "park"])).toEqual({ code: 1, out: "", err: "Say why in a note: every status but in-progress needs one.\n" });
      expect((await t.run(["mark", id, "keep"])).code).toBe(1);
      expect((await t.run(["list", "--since", "soon"])).err).toMatch(/^since is 30m, 2h/);
      // What the CLI can tell, before it sends.
      expect((await t.run(["list", "--note", "x"])).code).toBe(2);
      expect((await t.run(["Hello", "--status", "new"])).code).toBe(2);
      // Posts that start with these words are still posts.
      expect((await t.run(["list view is slow"])).code).toBe(0);
      expect((await t.run(["--", "mark", "these", "two", "words"])).code).toBe(0);
      expect((await t.run(["The", "board", "is", "slow"])).code).toBe(0);
      expect(((await (await t.file.fetch(asOwner("/items?state=new"))).json()) as Page).items.map((i) => i.text)).toEqual(["The board is slow", "mark these two words", "list view is slow"]);
    } finally {
      t.close();
    }
  });

  it("puts an item in progress with no note, and snoozes one --until a time", async () => {
    const t = await signedIn();
    try {
      const [id, other] = [await post(t.file, "The step list jumps"), await post(t.file, "Dark mode")];
      expect(await t.run(["mark", id, "in-progress"])).toEqual({ code: 0, out: `${id} in-progress\n`, err: "" });
      expect((await t.run(["mark", other, "snoozed", "--note", "After the release."])).err).toBe("snoozed needs until: when it comes back to New, within a year.\n");
      const before = Date.now();
      expect(await t.run(["mark", other, "snoozed", "--until", "2d", "--note", "After the release."])).toEqual({ code: 0, out: `${other} snoozed\n`, err: "" });
      const until = Date.parse((await listed(t.file, { id: other }))[0]!.until!);
      expect(until - before).toBeGreaterThanOrEqual(2 * 86_400_000 - 1000);
      const snoozed = await t.run(["list", "--status", "snoozed"]);
      expect(snoozed.out).toContain(`${other}  snoozed  until ${new Date(until).toISOString().slice(0, 16).replace("T", " ")}`);
      expect(snoozed.out).toContain("-> snoozed: After the release.");
    } finally {
      t.close();
    }
  });

  it("shows one item by id, whole, with its mark, in one list call", async () => {
    const t = await signedIn();
    try {
      const text = `A whole log\n${"x".repeat(5000)}\n`;
      const id = (await t.run(["-", "--card", "AUI-458"], {}, text)).out.trim();
      for (let i = 0; i < 20; i++) await post(t.file, `Item ${i}: ${"words ".repeat(40)}`);
      await t.run(["mark", id, "fixed", "--note", "Fixed in the step list.", "--link", "AUI-458"]);

      const before = t.at.calls.length;
      const shown = JSON.parse((await t.run(["show", id, "--json"])).out) as Listed;
      expect(shown).toEqual({ id, created: expect.any(String), status: "fixed", card: "AUI-458", repo: expect.any(String), text, size: text.length, note: "Fixed in the step list.", links: ["AUI-458"], changed: expect.any(String), changedBy: "agent" });
      expect(t.at.calls.slice(before)).toEqual([{ name: "list", arguments: { id } }]);
      const printed = await t.run(["show", id]);
      expect(printed.err).toBe("");
      expect(printed.out).toBe(`${id}  fixed  AUI-458  ${shown.created.slice(0, 16).replace("T", " ")}\n  A whole log\n  ${"x".repeat(5000)}\n  -> fixed: Fixed in the step list. (AUI-458)\n\n`);

      expect(await t.run(["show", "h_nothing1"])).toEqual({ code: 1, out: "", err: "No item h_nothing1 in this Harvest.\n" });
      expect((await t.run(["show", "not an id!"])).code).toBe(2);
      expect((await t.run(["show"])).code).toBe(2);
    } finally {
      t.close();
    }
  });

  it("lists a long Harvest page by page, an item longer than a page cut", async () => {
    const t = await signedIn();
    try {
      const huge = `A huge log\n${"y".repeat(LIST_CHARS * 2)}`;
      const hugeId = await post(t.file, huge);
      for (let i = 0; i < 5; i++) await post(t.file, `${i}`.repeat(30_000));
      const before = t.at.calls.length;
      const all = JSON.parse((await t.run(["list", "--json"])).out) as Listed[];
      expect(all.map((i) => i.size)).toEqual([...Array(5).fill(30_000), huge.length]);
      expect(t.at.calls.length - before).toBeGreaterThan(1);
      const printed = (await t.run(["show", hugeId])).out;
      expect(printed.endsWith(`${"y".repeat(100)}\n  [… cut: ${huge.length} characters in all]\n\n`)).toBe(true);
    } finally {
      t.close();
    }
  });

  it("refuses a first word that reads like a command instead of posting it", async () => {
    const t = await signedIn();
    try {
      expect(await t.run(["show", "h_x"])).toMatchObject({ code: 2, out: "" });
      const get = await t.run(["get", "h_x"]);
      expect(get).toMatchObject({ code: 2, out: "" });
      expect(get.err).toBe(`harvest has no command "get" (it has list, show, mark, login), so this wasn't posted. To post it, quote the whole text: harvest "get h_x" (or harvest -- get h_x).\n`);
      // The webhook's address command is gone: not a post either.
      for (const argv of [["status"], ["mark", "h_x"], ["mark", "h_x", "keep", "now"], ["list", "new"], ["url"], ["url", "https://example.com/hook"], ["login"], ["triage", "h_x", "keep"], ["flaky"]])
        expect((await t.run(argv)).code, argv.join(" ")).toBe(2);
      expect(t.at.calls).toEqual([]);
      // Quoted, or after --, it's text.
      expect((await t.run(["show h_x is missing"])).code).toBe(0);
      expect((await t.run(["--", "flaky"])).code).toBe(0);
      expect(((await (await t.file.fetch(asOwner("/items"))).json()) as Page).items.map((i) => i.text)).toEqual(["flaky", "show h_x is missing"]);
    } finally {
      t.close();
    }
  });

  it("stops quietly when its reader does (harvest list | head)", async () => {
    const t = await signedIn();
    try {
      for (let i = 0; i < 40; i++) await post(t.file, `item ${i}\n${"some text ".repeat(50)}`);
      const done = await new Promise<{ code: number | null; err: string }>((finish) => {
        const p = spawn(process.execPath, [CLI, "list"], { env: { PATH: process.env.PATH ?? "", HOME: t.home, XDG_CONFIG_HOME: t.home } });
        let err = "";
        p.stderr.on("data", (d) => (err += d));
        // Like head: read the first chunk, then go.
        p.stdout.once("data", () => p.stdout.destroy());
        p.on("close", (code) => finish({ code, err }));
      });
      expect(done).toEqual({ code: 0, err: "" });
    } finally {
      t.close();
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
