// Harvest's MCP server (apps/harvest/backend/src/mcp.ts) at the file's /mcp, through the LiveWorker's fetch() as appOS
// reaches it (the platform's x-appos-* headers, and the platform module, cloud/runtime.ts, that hands /mcp to
// onMcp with who calls): the official MCP client (SDK v2, negotiating 2026-07-28) lists the
// tools, posts, lists and marks as a member; a viewer reads but can't write, and nobody gets in without the platform's
// user; `posted` reaches wait_for_events and events/stream for each new item, except in the MCP session whose post or
// mark it was; a restart keeps the events and their cursors (the file's SQLite).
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
import { PREVIEW_CHARS, type Listed, type Marked, type Page } from "../../apps/harvest/backend/src/items";
import { LIST_CHARS, sinceOf, untilOf } from "../../apps/harvest/backend/src/mcp";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
// Harvest's class as the platform runs it: wrapped by the platform module, which gives it env.appos.
const dir = mkdtempSync(join(tmpdir(), "harvest-mcp-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const source = `export { Harvest } from ${JSON.stringify(resolve(import.meta.dirname, "../../apps/harvest/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Harvest"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../apps/harvest/backend/src/index").Harvest;
const { Harvest } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Harvest: Bare };

const MCP = "https://actor.local/mcp";
type HarvestFile = InstanceType<Bare>;

function harvest(db = new DatabaseSync(":memory:")): HarvestFile {
  const sql = { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
  const file = new Harvest({ storage: { sql } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:harvest", owner: "simon", version: "1", instance: { className: "Harvest", name: "h1", owner: "simon" }, origins: ["https://appos.example"] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach({ schedule: async () => "s1" }, info);
  return file;
}

const as = (user: string, role: string) => ({ "x-appos-user": user, "x-appos-roles": role, "x-appos-via": "mcp" });

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** An MCP client acting as `headers`' person, through the LiveWorker's fetch(); in MCP session `sessionId` when given. */
async function connect(file: HarvestFile, headers: Record<string, string>, sessionId?: string) {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL(MCP), { fetch: (url, init) => file.fetch(new Request(url, init)), requestInit: { headers }, ...(sessionId && { sessionId }) }));
  cleanups.push(() => client.close());
  return client;
}

type Result = { content: unknown; isError?: boolean; structuredContent?: any };
const text = (r: Result) => (r.content as { type: string; text: string }[])[0]!.text;
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
const ok = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await call(client, name, args);
  expect(r.isError, text(r)).toBeFalsy();
  return r.structuredContent;
};
const refused = async (client: Client, name: string, args: Record<string, unknown>) => {
  const r = await call(client, name, args);
  expect(r.isError).toBe(true);
  return text(r);
};

/** A raw MCP request (2026-07-28): events/list and events/stream aren't in the client yet. */
function rpc(file: HarvestFile, headers: Record<string, string>, method: string, params: Record<string, unknown>, o: { name?: string; signal?: AbortSignal } = {}) {
  return file.fetch(
    new Request(MCP, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(o.name && { "mcp-name": o.name }) },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": { extensions: { "io.modelcontextprotocol/events": {} } } } },
      }),
      ...(o.signal && { signal: o.signal }),
    }),
  );
}

/** An events/stream subscription to `posted`: each event notification's params, one at a time. */
async function subscribe(file: HarvestFile, headers: Record<string, string>) {
  const abort = new AbortController();
  cleanups.push(() => abort.abort());
  const res = await rpc(file, headers, "events/stream", { name: "posted", arguments: {} }, { name: "posted", signal: abort.signal });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  const next = async (): Promise<any> => {
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end !== -1) {
        const data = buffer.slice(0, end).split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("");
        buffer = buffer.slice(end + 2);
        if (data) return JSON.parse(data);
        continue;
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += value;
    }
  };
  return {
    /** The next event notification (heartbeats and the opening `active` skipped). */
    event: async () => {
      for (;;) {
        const m = await next();
        if (!m || m.method === "notifications/events/event") return m?.params;
      }
    },
  };
}

describe("Harvest's MCP server", () => {
  it("lists post, list, mark and wait_for_events, and the posted event, negotiating 2026-07-28", async () => {
    const file = harvest();
    const client = await connect(file, as("simon", "owner"));
    expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
    expect(client.getServerVersion()?.name).toBe("harvest");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["post", "list", "mark", "wait_for_events"]);
    // The note is checked by status: every one but in-progress needs it (items.ts parseMark).
    expect(tools.find((t) => t.name === "mark")!.inputSchema.required).toEqual(["id", "status"]);
    expect(tools.find((t) => t.name === "list")!.annotations?.readOnlyHint).toBe(true);
    const events = (await (await rpc(file, as("simon", "owner"), "events/list", {})).json()) as { result: { events: { name: string }[] } };
    expect(events.result.events.map((e) => e.name)).toEqual(["posted", "marked"]);
  });

  it("posts, lists with whole texts and filters, and marks; the page sees the same items", async () => {
    const file = harvest();
    const client = await connect(file, as("simon", "owner"));
    const log = `A long log\n${"line of the log\n".repeat(400)}`;
    // Where it came from, as the CLI would find it: the caller says.
    const origin = { repo: "assistant-ui/board", commit: "a".repeat(40), run: "sess-1", cwd: "/w/board" };
    const { id } = await ok(client, "post", { text: "The step list jumps when a run ends", card: " AUI-392 ", ...origin });
    expect(id).toMatch(/^h_/);
    const { id: logId } = await ok(client, "post", { text: log });
    // Another member's, as the harvest CLI posts it.
    const hooked = await ok(await connect(file, as("harry", "editor")), "post", { text: "From the CLI", card: "AUI-420", repo: "assistant-ui/appOS" });

    const all = (await ok(client, "list")) as { items: Listed[]; next?: number };
    expect(all.next).toBeUndefined();
    expect(all.items.map((i) => [i.id, i.status, i.card, i.repo])).toEqual([
      [hooked.id, "new", "AUI-420", "assistant-ui/appOS"],
      [logId, "new", undefined, undefined],
      [id, "new", "AUI-392", "assistant-ui/board"],
    ]);
    // Whole: longer than a page's preview.
    expect(all.items[1]!.text).toBe(log);
    expect(all.items[1]!.size).toBe(log.length);
    expect((await ok(client, "list", { card: "AUI-392" })).items.map((i: Listed) => i.id)).toEqual([id]);
    expect((await ok(client, "list", { since: "1h" })).items).toHaveLength(3);
    expect((await ok(client, "list", { since: "2999-01-01" })).items).toEqual([]);

    expect(await ok(client, "mark", { id, status: "fixed", note: "Fixed in the step list.", links: ["https://github.com/assistant-ui/board/pull/7", "AUI-392"] })).toEqual({ id, status: "fixed" });
    expect(await ok(client, "mark", { id: logId, status: "invalid", note: "A stale build's log." })).toEqual({ id: logId, status: "invalid" });
    const fixed = (await ok(client, "list", { status: "fixed" })).items as Listed[];
    expect(fixed).toEqual([expect.objectContaining({ id, status: "fixed", note: "Fixed in the step list.", links: ["https://github.com/assistant-ui/board/pull/7", "AUI-392"] })]);

    // The page: the counts and the mark under its item.
    const page = (await (await file.fetch(new Request("https://actor.local/items", { headers: as("simon", "owner") }))).json()) as Page;
    expect(page.counts).toMatchObject({ new: 1, fixed: 1, invalid: 1 });
    expect(page.items.find((i) => i.id === id)).toMatchObject({ state: "fixed", from: { card: "AUI-392", ...origin }, mark: { state: "fixed", note: "Fixed in the step list." } });
    // Only what the CLI records, each cut short; nothing else the caller sends.
    const { id: odd } = await ok(client, "post", { text: "Odd", repo: "r".repeat(2000), cwd: "" });
    expect((await (await file.fetch(new Request(`https://actor.local/items/${odd}`, { headers: as("simon", "owner") }))).json()).from).toEqual({ repo: "r".repeat(1000) });
    // One by id (harvest show), whole, with its mark.
    const one = (await ok(client, "list", { id: logId })).items as Listed[];
    expect(one.map((i) => [i.id, i.note, i.text])).toEqual([[logId, "A stale build's log.", log]]);
    expect((await ok(client, "list", { id: "h_nothing" })).items).toEqual([]);
  });

  it("refuses what the CLI refuses, in the tool's error", async () => {
    const file = harvest();
    const client = await connect(file, as("simon", "owner"));
    const { id } = await ok(client, "post", { text: "An idea" });
    expect(await refused(client, "post", { text: "   " })).toBe("Send some text.");
    expect(await refused(client, "post", { text: "x", card: "A".repeat(101) })).toMatch(/card is a card's key/);
    expect(await refused(client, "post", { text: "x".repeat(1024 * 1024 + 1) })).toBe("An item is at most 1 MB.");
    expect(await refused(client, "mark", { id, status: "fixed", note: "Done." })).toBe("fixed needs a link: the PR, commit or card.");
    for (const status of ["park", "kill", "invalid", "needs-owner", "new"]) {
      expect(await refused(client, "mark", { id, status })).toBe("Say why in a note: every status but in-progress needs one.");
      expect(await refused(client, "mark", { id, status, note: " " })).toBe("Say why in a note: every status but in-progress needs one.");
    }
    expect(await refused(client, "mark", { id, status: "fixed", links: ["AUI-1"] })).toBe("Say why in a note: every status but in-progress needs one.");
    expect(await refused(client, "mark", { id, status: "park", note: "Good.", links: ["not a link"] })).toMatch(/^links:/);
    expect(await refused(client, "mark", { id: "h_nothing", status: "park", note: "Good." })).toBe("No such item.");
    expect(await refused(client, "mark", { id, status: "maybe", note: "Good." })).toMatch(/"status" must be one of new, in-progress, snoozed, park, kill, fixed, invalid, needs-owner/);
    // Keep is gone: the schema refuses it, and its message names what to use.
    expect(await refused(client, "mark", { id, status: "keep" })).toMatch(/"status" must be one of new, in-progress, snoozed, park, kill, fixed, invalid, needs-owner/);
    expect(await refused(client, "list", { since: "yesterday-ish" })).toMatch(/^since is 30m, 2h, 3d, 1w or a date/);
    expect(await refused(client, "list", { before: -1 })).toBe("before is a page's next.");
  });

  it("lets a viewer list but not post or mark, and nobody in without the platform's user", async () => {
    const file = harvest();
    const { id } = await ok(await connect(file, as("simon", "owner")), "post", { text: "Posted by the CLI" });
    const vera = await connect(file, as("vera", "viewer"));
    expect((await ok(vera, "list")).items.map((i: Listed) => i.id)).toEqual([id]);
    expect(await refused(vera, "post", { text: "Mine" })).toBe("Only the file's owner and editors post here.");
    expect(await refused(vera, "mark", { id, status: "park", note: "Good." })).toBe("Only the file's owner and editors triage.");
    const harry = await connect(file, as("harry", "editor"));
    expect(await ok(harry, "mark", { id, status: "park", note: "Good." })).toEqual({ id, status: "park" });

    const anon = await file.fetch(new Request(MCP, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" }));
    expect(anon.status).toBe(401);
    // A page's request from another origin than the shell's.
    const foreign = await rpc(file, { ...as("simon", "owner"), origin: "https://evil.example" }, "tools/list", {});
    expect(foreign.status).toBe(403);
  });

  it("pages a long list by LIST_CHARS, and cuts an item longer than a page", async () => {
    const file = harvest();
    const client = await connect(file, as("simon", "owner"));
    const texts = Array.from({ length: 5 }, (_, i) => `${i}`.repeat(30_000));
    for (const t of texts) await ok(client, "post", { text: t });
    const huge = "z".repeat(LIST_CHARS * 2);
    await ok(client, "post", { text: huge });

    const seen: Listed[] = [];
    let before: number | undefined;
    let pages = 0;
    do {
      const page = (await ok(client, "list", before === undefined ? {} : { before })) as { items: Listed[]; next?: number };
      expect(JSON.stringify(page).length).toBeLessThanOrEqual(LIST_CHARS);
      seen.push(...page.items);
      before = page.next;
      pages++;
    } while (before !== undefined);
    // The huge one alone and cut, then two whole 30,000-character items a page.
    expect(seen[0]!.size).toBe(huge.length);
    expect(seen[0]!.text.length).toBeLessThan(LIST_CHARS);
    expect(seen.slice(1).map((i) => i.text)).toEqual([...texts].reverse());
    expect(pages).toBe(4);
  });

  it("tells wait_for_events and events/stream of each new item", async () => {
    const file = harvest();
    const client = await connect(file, as("simon", "owner"));
    const stream = await subscribe(file, as("harry", "editor"));

    // Waiting: another member's post wakes it.
    const waiting = ok(client, "wait_for_events", { names: ["posted"] });
    await new Promise((r) => setTimeout(r, 20));
    const long = `From the CLI\n${"x".repeat(PREVIEW_CHARS + 10)}`;
    const hooked = await ok(await connect(file, as("harry", "editor")), "post", { text: long, card: "AUI-420" });
    const first = (await waiting) as { events: { name: string; data: Listed }[]; cursor: string };
    expect(first.events.map((e) => e.name)).toEqual(["posted"]);
    expect(first.events[0]!.data).toMatchObject({ id: hooked.id, status: "new", card: "AUI-420", size: long.length });
    expect(first.events[0]!.data.text).toBe(long.slice(0, PREVIEW_CHARS));

    // From its cursor: the next one.
    const { id } = await ok(client, "post", { text: "From an agent" });
    const second = (await ok(client, "wait_for_events", { cursor: first.cursor })) as { events: { data: Listed }[] };
    expect(second.events.map((e) => e.data.id)).toEqual([id]);

    // The stream, as another member: both, in order.
    expect((await stream.event()).data).toMatchObject({ id: hooked.id, text: long.slice(0, PREVIEW_CHARS) });
    expect((await stream.event()).data).toMatchObject({ id, text: "From an agent" });
  });

  it("tells wait_for_events of each triage, through any door, with who set it; list takes changedSince", async () => {
    const file = harvest();
    const client = await connect(file, as("simon", "owner"));
    const { id: a } = await ok(client, "post", { text: "One" });
    const { id: b } = await ok(client, "post", { text: "Two" });
    const { id: c } = await ok(client, "post", { text: "Three" });
    type Got = { events: { name: string; data: Listed }[]; cursor: string };

    // The page (no via), another member's mark, and this one's.
    const waiting = ok(client, "wait_for_events", { names: ["marked"] });
    await new Promise((r) => setTimeout(r, 20));
    await file.fetch(new Request(`https://actor.local/items/${a}`, { method: "POST", headers: { "x-appos-user": "simon", "x-appos-roles": "owner" }, body: JSON.stringify({ state: "kill", note: "Spam." }) }));
    const first = (await waiting) as Got;
    await ok(await connect(file, as("harry", "editor")), "mark", { id: b, status: "in-progress" });
    await ok(client, "mark", { id: c, status: "park", note: "Later." });
    // A refused mark tells nobody.
    await call(client, "mark", { id: c, status: "kill" });
    const got = { events: [...first.events], cursor: first.cursor };
    while (got.events.length < 3) {
      const next = (await ok(client, "wait_for_events", { names: ["marked"], cursor: got.cursor })) as Got;
      got.events.push(...next.events);
      got.cursor = next.cursor;
    }
    expect(got.events.map((e) => [e.name, e.data.id, e.data.status, (e.data as Marked).from, e.data.changedBy, e.data.note])).toEqual([
      ["marked", a, "kill", "new", "page", "Spam."],
      ["marked", b, "in-progress", "new", "agent", undefined],
      ["marked", c, "park", "new", "agent", "Later."],
    ]);
    expect(got.events.every((e) => typeof e.data.changed === "string")).toBe(true);

    expect((await ok(client, "list", { changedSince: "1h" })).items.map((i: Listed) => i.id)).toEqual([c, b, a]);
    expect((await ok(client, "list", { changedSince: "2999-01-01" })).items).toEqual([]);
    expect(await refused(client, "list", { changedSince: "lately" })).toMatch(/^changedSince is 30m, 2h/);
  });

  it("marks in-progress and snoozed until a time, and tells marked when Harvest puts one back in New", async () => {
    const file = harvest();
    const client = await connect(file, as("simon", "owner"));
    const { id: a } = await ok(client, "post", { text: "One" });
    const { id: b } = await ok(client, "post", { text: "Two" });
    const { cursor } = (await ok(client, "wait_for_events", { names: ["marked"], cursor: "x.0" })) as { cursor: string };

    expect(await ok(client, "mark", { id: a, status: "in-progress" })).toEqual({ id: a, status: "in-progress" });
    expect(await refused(client, "mark", { id: b, status: "snoozed", note: "Later.", until: "someday" })).toMatch(/^until is 30m, 2h/);
    expect(await refused(client, "mark", { id: b, status: "snoozed", note: "Later." })).toBe("snoozed needs until: when it comes back to New, within a year.");
    const before = Date.now();
    expect(await ok(client, "mark", { id: b, status: "snoozed", note: "After the release.", until: "2h" })).toEqual({ id: b, status: "snoozed" });
    const snoozed = ((await ok(client, "list", { status: "snoozed" })).items as Listed[])[0]!;
    expect(Date.parse(snoozed.until!) - before).toBeGreaterThanOrEqual(2 * 3600_000);

    type Got = { events: { name: string; data: Marked }[]; cursor: string };
    const got: Got["events"] = [];
    let at = cursor;
    const until = async (n: number) => {
      while (got.length < n) {
        const next = (await ok(client, "wait_for_events", { names: ["marked"], cursor: at })) as Got;
        got.push(...next.events);
        at = next.cursor;
      }
    };
    await until(2);
    // The hour is over: Harvest puts it back, and says so.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3600_000);
    try {
      await (file as unknown as { onSchedule(): Promise<void> }).onSchedule();
    } finally {
      vi.restoreAllMocks();
    }
    await until(3);
    expect(got.map((e) => [e.data.id, e.data.from, e.data.status, e.data.changedBy])).toEqual([
      [a, "new", "in-progress", "agent"],
      [b, "new", "snoozed", "agent"],
      [a, "in-progress", "new", "harvest"],
    ]);
    expect(got[2]!.data.note).toBe("An hour in progress with no mark.");
  });
});

describe("Harvest's MCP events and who caused them", () => {
  type Got = { events: { name: string; data: Listed }[]; cursor: string; truncated?: true };
  const seen = (got: Got) => got.events.map((e) => [e.name, e.data.text, e.data.status]);
  /** The first `n` events `client` hears after `cursor`: a command's events go out a moment after its answer, so it waits for them. One it shouldn't hear, made before the last of them, shows up among them. */
  const heard = async (client: Client, cursor: string, n: number): Promise<Got> => {
    const got: Got = { events: [], cursor };
    while (got.events.length < n) {
      const next = (await ok(client, "wait_for_events", { cursor: got.cursor })) as Got;
      got.events.push(...next.events);
      got.cursor = next.cursor;
      if (next.truncated) got.truncated = true;
    }
    return got;
  };
  const page = (file: HarvestFile, id: string, state: string, note: string) =>
    file.fetch(new Request(`https://actor.local/items/${id}`, { method: "POST", headers: { "x-appos-user": "simon", "x-appos-roles": "owner" }, body: JSON.stringify({ state, note }) }));

  it("never tells an MCP session of its own posts and marks; other sessions hear them, and everyone hears the page", async () => {
    const file = harvest();
    const nom = await connect(file, as("simon", "owner"), "s1");
    const other = await connect(file, as("simon", "owner"), "s2");
    const plain = await connect(file, as("simon", "owner"));
    const { cursor } = (await ok(nom, "wait_for_events", { cursor: "x.0" })) as Got;

    const { id: mine } = await ok(nom, "post", { text: "Mine" });
    const { id: theirs } = await ok(other, "post", { text: "Theirs" });
    await ok(plain, "post", { text: "Hooked" });
    await ok(nom, "mark", { id: theirs, status: "park", note: "Later." });
    await page(file, mine, "kill", "Spam.");

    expect(seen(await heard(nom, cursor, 3))).toEqual([
      ["posted", "Theirs", "new"],
      ["posted", "Hooked", "new"],
      ["marked", "Mine", "kill"],
    ]);
    expect(seen(await heard(other, cursor, 4))).toEqual([
      ["posted", "Mine", "new"],
      ["posted", "Hooked", "new"],
      ["marked", "Theirs", "park"],
      ["marked", "Mine", "kill"],
    ]);
    // A client that names no session hears everything, its own calls too.
    const { id: own } = await ok(plain, "post", { text: "Own" });
    expect(seen(await heard(plain, cursor, 6)).map(([name, text]) => `${name} ${text}`)).toEqual(["posted Mine", "posted Theirs", "posted Hooked", "marked Theirs", "marked Mine", "posted Own"]);
    expect(own).toMatch(/^h_/);
  });

  it("keeps its events in the file across a restart: a cursor resumes there, and a session still doesn't hear its own", async () => {
    const db = new DatabaseSync(":memory:");
    const before = harvest(db);
    const nom = await connect(before, as("simon", "owner"), "s1");
    const { cursor } = (await ok(nom, "wait_for_events", { cursor: "x.0" })) as Got;
    await ok(nom, "post", { text: "Mine" });
    await ok(await connect(before, as("simon", "owner"), "s3"), "post", { text: "Hooked" });
    // Both are kept once they went out: the session hears the other's, which goes out after its own post.
    expect(seen(await heard(nom, cursor, 1))).toEqual([["posted", "Hooked", "new"]]);

    // The LiveWorker starts again on the same SQLite: a new instance, a new MCP server.
    const after = harvest(db);
    const again = await connect(after, as("simon", "owner"), "s1");
    const resumed = await heard(again, cursor, 1);
    expect(resumed.truncated).toBeUndefined();
    expect(seen(resumed)).toEqual([["posted", "Hooked", "new"]]);
    const other = await connect(after, as("simon", "owner"), "s2");
    expect(seen(await heard(other, cursor, 2)).map(([, text]) => text)).toEqual(["Mine", "Hooked"]);
    // Its numbering goes on from there.
    await ok(other, "post", { text: "Next" });
    expect(seen(await heard(again, resumed.cursor, 1))).toEqual([["posted", "Next", "new"]]);
  });

  it("tells what changed while no MCP server listened once one does, in order: a kept item put back in New, a page's mark, a return to New", async () => {
    const db = new DatabaseSync(":memory:");
    const before = harvest(db);
    const nom = await connect(before, as("simon", "owner"), "s1");
    const { cursor } = (await ok(nom, "wait_for_events", { cursor: "x.0" })) as Got;
    const { id: going } = await ok(nom, "post", { text: "Going" });
    await ok(nom, "mark", { id: going, status: "in-progress" });
    const { id: kept } = await ok(nom, "post", { text: "Kept" });
    const { id: lapsed } = await ok(nom, "post", { text: "Lapsed" });
    await ok(nom, "mark", { id: lapsed, status: "in-progress" });
    // As build 10 left it, kept.
    db.prepare(`UPDATE items SET state = 'keep', mark = ? WHERE id = ?`).run(JSON.stringify({ state: "keep", note: "Worth doing.", links: [], at: 1 }), kept);
    db.prepare(`UPDATE items SET back_at = 1 WHERE id = ?`).run(lapsed);

    // The LiveWorker starts again on the same SQLite, as an upgrade does: no MCP server until the first MCP request. The
    // old one is gone by then, its commands' events kept (they go out a moment after each answer).
    await new Promise((r) => setTimeout(r, 20));
    const after = harvest(db);
    await after.fetch(new Request(`https://actor.local/items/${going}`, { method: "POST", headers: { "x-appos-user": "simon", "x-appos-roles": "owner" }, body: JSON.stringify({ state: "park", note: "Later." }) }));
    await after.onSchedule();
    // Kept in the file as the server keeps its events, before any server is built (appos-statewire's fileEvents).
    const marked = () => db.prepare(`SELECT json_extract(data, '$.text') AS text FROM mcp_events WHERE name = 'marked' ORDER BY seq`).all().map((r) => r.text);
    expect(marked().slice(-3)).toEqual(["Kept", "Going", "Lapsed"]);
    const told = marked().length;

    const again = await connect(after, as("simon", "owner"), "s1");
    const got = await heard(again, cursor, 3);
    expect(got.events.map((e) => [e.name, e.data.text, e.data.status, (e.data as Marked).from, e.data.changedBy, e.data.note])).toEqual([
      ["marked", "Kept", "new", "keep", "harvest", "Was kept (Keep is gone): Worth doing."],
      ["marked", "Going", "park", "in-progress", "page", "Later."],
      ["marked", "Lapsed", "new", "in-progress", "harvest", "An hour in progress with no mark."],
    ]);
    // Told once, and a later change goes out as it happens.
    expect(marked()).toHaveLength(told);
    await ok(await connect(after, as("simon", "owner"), "s2"), "post", { text: "Live" });
    expect(seen(await heard(again, got.cursor, 1))).toEqual([["posted", "Live", "new"]]);
  });

  it("keeps the newest 1,000 changes while no MCP server listens, as many as the server keeps of an event", async () => {
    const db = new DatabaseSync(":memory:");
    const file = harvest(db);
    // An item from before; then 1,001 marks on the page, with no MCP server built.
    db.prepare(`INSERT INTO items (id, at, text, src) VALUES ('h_old123', 1, 'Old', '{}')`).run();
    for (let i = 0; i < 1001; i++) await page(file, "h_old123", "park", `note ${i}`);
    const rows = db.prepare(`SELECT json_extract(data, '$.note') AS note FROM mcp_events WHERE name = 'marked' ORDER BY seq`).all().map((r) => r.note);
    expect([rows.length, rows[0], rows.at(-1)]).toEqual([1000, "note 1", "note 1000"]);
    // The server, once built, numbers on from there, and a cursor from before the oldest kept one reads as truncated.
    const nom = await connect(file, as("simon", "owner"));
    const { id } = await ok(nom, "post", { text: "After" });
    await new Promise((r) => setTimeout(r, 20));
    expect(db.prepare(`SELECT seq, json_extract(data, '$.id') AS id FROM mcp_events ORDER BY seq DESC LIMIT 1`).all()).toEqual([{ seq: 1002, id }]);
  });

  it("moves what waited in build 14's untold table into the file's events, in order, and drops the table", async () => {
    const db = new DatabaseSync(":memory:");
    harvest(db);
    db.prepare(`CREATE TABLE untold (seq INTEGER PRIMARY KEY AUTOINCREMENT, told TEXT NOT NULL)`).run();
    for (const text of ["First", "Second"]) db.prepare(`INSERT INTO untold (told) VALUES (?)`).run(JSON.stringify({ event: "posted", item: { id: `h_${text}`, created: "2026-11-29T00:00:00.000Z", status: "new", text, size: text.length } }));
    const file = harvest(db);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'untold'`).all()).toEqual([]);
    const got = (await ok(await connect(file, as("simon", "owner")), "wait_for_events", { cursor: `${String((db.prepare(`SELECT value FROM mcp_events_kept WHERE key = 'epoch'`).get() as { value: string }).value)}.0` })) as Got;
    expect(seen(got)).toEqual([
      ["posted", "First", "new"],
      ["posted", "Second", "new"],
    ]);
  });
});

describe("the page's live state", () => {
  it("is the file's head over Statewire at /sw, from the same host as the MCP server: it moves with every change", async () => {
    const db = new DatabaseSync(":memory:");
    db.prepare(`CREATE TABLE items (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, text TEXT NOT NULL, src TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new', state_at INTEGER)`).run();
    db.prepare(`INSERT INTO items (id, at, text, src) VALUES ('h_old123', 5, 'Old', '{}')`).run();
    const file = harvest(db);
    const PAGE = { "x-appos-user": "simon", "x-appos-roles": "owner", origin: "https://appos.example" };
    const client = new StatewireClient<{ head: number } | undefined>({ transport: StatewireHttp({ url: "https://actor.local/sw", headers: PAGE, fetch: (url, init) => file.fetch(new Request(url, init)) }) });
    try {
      // When the file last changed: its newest item, before anything happens here.
      const first = (await client.until((s) => s.head > 0)).head;
      expect(first).toBe(5);
      const agent = await connect(file, as("simon", "owner"));
      await ok(agent, "post", { text: "From an agent" });
      const posted = (await client.until((s) => s.head > first)).head;
      await file.fetch(new Request("https://actor.local/items/h_old123", { method: "POST", headers: { "x-appos-user": "simon", "x-appos-roles": "owner" }, body: JSON.stringify({ state: "park", note: "Later" }) }));
      expect((await client.until((s) => s.head > posted)).head).toBeGreaterThan(posted);
    } finally {
      client.dispose();
    }
    // The page's door needs the platform's user, as every other does; and another origin than the shell's is refused.
    expect((await file.fetch(new Request("https://actor.local/sw/stream"))).status).toBe(401);
    expect((await file.fetch(new Request("https://actor.local/sw/stream?client=c1", { headers: { ...PAGE, origin: "https://evil.example" } }))).status).toBe(403);
  });
});

describe("until", () => {
  it("reads the CLI's words forward, and dates", () => {
    const now = Date.UTC(2026, 10, 27, 12);
    expect(untilOf("30m", now)).toBe(now + 30 * 60e3);
    expect(untilOf("3d", now)).toBe(now + 3 * 86400e3);
    expect(untilOf("2026-12-01", now)).toBe(Date.UTC(2026, 11, 1));
    expect(untilOf("soon", now)).toBeUndefined();
  });
});

describe("since", () => {
  it("reads the CLI's words and dates", () => {
    const now = Date.UTC(2026, 10, 27, 12);
    expect(sinceOf("30m", now)).toBe(now - 30 * 60e3);
    expect(sinceOf("2h", now)).toBe(now - 2 * 3600e3);
    expect(sinceOf("3d", now)).toBe(now - 3 * 86400e3);
    expect(sinceOf("1w", now)).toBe(now - 604800e3);
    expect(sinceOf("2026-11-20", now)).toBe(Date.UTC(2026, 10, 20));
    expect(sinceOf("soon", now)).toBeUndefined();
  });
});
