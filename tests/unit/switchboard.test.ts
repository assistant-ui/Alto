// Switchboard (apps/switchboard): one MCP endpoint over every connection in the file. Stand-in remote MCP servers (the
// MCP SDK's server, reached through a stubbed global fetch) play the connections: `alpha` needs no key, `beta` takes
// one as a bearer token. A stand-in platform plays appOS's connections: it holds each connection's host and key, and
// is the only thing that calls the stubbed fetch. The file runs as the platform runs it (cloud/runtime.ts's module),
// and agents reach it with the official MCP client through its fetch().
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Server, createMcpHandler } from "@modelcontextprotocol/server";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backendModules } from "../../cloud/runtime";
import type { Commands, State } from "../../apps/switchboard/backend/src/host";
import { slugFor, parseConnectionUrl } from "../../apps/switchboard/backend/src/store";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const repo = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "switchboard-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const source = `export { Switchboard } from ${JSON.stringify(join(repo, "apps/switchboard/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Switchboard"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../apps/switchboard/backend/src/index").Switchboard;
const { Switchboard } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Switchboard: Bare };
type File = InstanceType<Bare>;

const SHELL = "https://appos.example";
function switchboard(db = new DatabaseSync(":memory:")): File {
  const sql = { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
  const file = new Switchboard({ storage: { sql } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:switchboard", owner: "simon", version: "1", instance: { className: "Switchboard", name: "s1", owner: "simon" }, origins: [SHELL] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach(platform, info);
  return file;
}

// --- The stand-in platform: appOS's connections

/** The connections appOS holds for the file: each one's host, and its key when it has one. */
const held = new Map<string, { host: string; key?: string }>();
/** The ticket the supervisor stamps on a request it verified; the platform makes no call without one. */
const TICKET = "ticket-0123456789abcdef";
/** Every adopt the platform got. */
const adopted: { url: string; key: string; label?: string }[] = [];

/** appOS's dialog, as the person completes it: a connection to `host`, with the key they typed there. Answers its id. */
function connect(host: string, key?: string): string {
  const id = `c${held.size + 1}-${host}`;
  held.set(id, { host, ...(key && { key }) });
  return id;
}

type FetchInput = { id: string; request: { method: string; url: string; headers: Record<string, string>; body: string | null } };
const platform = {
  async connections(ticket: string | null, op: "fetch" | "list" | "adopt", input: unknown) {
    if (ticket !== TICKET) return { refused: "no-caller", message: "No person stands behind this call." };
    if (op === "adopt") {
      const { url, key, label } = input as { url: string; key: string; label?: string };
      if (new URL(url).host === "refuses.test") return { refused: "bad-request", message: "appOS takes no key for refuses.test." };
      adopted.push({ url, key, ...(label && { label }) });
      return { id: connect(new URL(url).host, key) };
    }
    if (op === "list") return { list: [...held].map(([id, c]) => ({ id, provider: "custom", label: c.host, scopes: [], url: `https://${c.host}/` })) };
    const { id, request } = input as FetchInput;
    const c = held.get(id);
    if (!c) return { refused: "not-found", message: "No such connection for this file." };
    if (new URL(request.url).host !== c.host) return { refused: "host", message: `This connection is for ${c.host}, not ${new URL(request.url).host}.` };
    const headers = new Headers(request.headers);
    if (c.key) headers.set("authorization", `Bearer ${c.key}`);
    let res: Response;
    try {
      res = await fetch(request.url, { method: request.method, headers, body: request.body, redirect: "manual" });
    } catch {
      return { refused: "unavailable", message: `appOS couldn't reach ${c.host}.` };
    }
    return { ok: { status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() } };
  },
};

// --- The stand-in connections

const KEY = "test-key-not-real";
/** Every request a stand-in got: its URL and Authorization. */
const seen: { url: string; authorization: string | null }[] = [];

function standIn(name: string, tools: Record<string, (args: Record<string, unknown>) => unknown>, needsKey?: string) {
  const handler = createMcpHandler(
    () => {
      const server = new Server({ name, version: "1.0.0" }, { capabilities: { tools: {} } });
      server.setRequestHandler("tools/list", async () => ({
        tools: Object.keys(tools).map((t) => ({ name: t, description: `${name}'s ${t}`, inputSchema: { type: "object" as const, properties: { text: { type: "string" } } }, ...(t === "read" && { annotations: { readOnlyHint: true } }) })),
      }));
      server.setRequestHandler("tools/call", async (request) => tools[request.params.name]!((request.params.arguments ?? {}) as Record<string, unknown>) as never);
      return server;
    },
    { legacy: "stateless", responseMode: "auto", keepAliveMs: 0 },
  );
  return async (request: Request) => {
    if (needsKey && request.headers.get("authorization") !== `Bearer ${needsKey}`) return new Response("no", { status: 401 });
    return handler.fetch(request);
  };
}

const servers: Record<string, (request: Request) => Promise<Response>> = {
  "alpha.test": standIn("alpha", {
    echo: ({ text }) => ({ content: [{ type: "text", text: `echo: ${text}` }], structuredContent: { echoed: text } }),
    read: () => ({ content: [{ type: "text", text: "read" }] }),
    fail: () => ({ content: [{ type: "text", text: "it broke" }], isError: true }),
  }),
  "beta.test": standIn("beta", { whoami: () => ({ content: [{ type: "text", text: "beta" }] }) }, KEY),
  "moved.test": async () => new Response(null, { status: 302, headers: { location: "https://elsewhere.test/mcp" } }),
};

beforeEach(() => {
  seen.length = 0;
  held.clear();
  adopted.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    seen.push({ url: request.url, authorization: request.headers.get("authorization") });
    const server = servers[url.host];
    if (!server) throw new TypeError("fetch failed");
    return server(request);
  });
});

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  vi.unstubAllGlobals();
});

// --- The file's doors, as the platform stamps them

const PAGE = { "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-ticket": TICKET, origin: SHELL };
const pageAs = (user: string, role: string) => ({ "x-appos-user": user, "x-appos-roles": role, "x-appos-ticket": TICKET, origin: SHELL });
const agentOf = (user: string, role: string) => ({ "x-appos-user": user, "x-appos-roles": role, "x-appos-via": "mcp", "x-appos-ticket": TICKET });

function page(file: File, headers: Record<string, string> = PAGE) {
  const client = new StatewireClient<State | undefined, Commands>({ transport: StatewireHttp({ url: "https://actor.local/sw", headers, fetch: (url, init) => globalFetch(file, url, init) }) });
  cleanups.push(() => client.dispose());
  return client;
}

/** The file's own fetch: never the stubbed global one, which plays the internet. */
const globalFetch = (file: File, url: RequestInfo | URL, init?: RequestInit) => file.fetch(new Request(url, init));

async function agent(file: File, headers: Record<string, string>) {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://actor.local/mcp"), { fetch: (url, init) => globalFetch(file, url, init), requestInit: { headers } }));
  cleanups.push(() => client.close());
  return client;
}

type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
const names = async (client: Client) => (await client.listTools()).tools.map((t) => t.name).sort();

/** Every cell of every table in the file's SQLite, as one string. */
const everything = (db: DatabaseSync) =>
  JSON.stringify((db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((t) => [t.name, db.prepare(`SELECT * FROM "${t.name}"`).all()]));
const columns = (db: DatabaseSync) => (db.prepare(`PRAGMA table_info(connections)`).all() as { name: string }[]).map((c) => c.name);
const toBeta = () => seen.filter((r) => r.url.startsWith("https://beta.test/"));

describe("switchboard", () => {
  it("lists every connection's tools as <connection>.<tool>, calls through, and logs each call", async () => {
    const file = switchboard();
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    expect(await p.commands.add({ name: "Alpha", url: "https://alpha.test/mcp", connection: connect("alpha.test") })).toEqual({ slug: "alpha", tools: 3 });
    expect(await p.commands.add({ name: "Beta CRM", url: "https://beta.test/mcp", connection: connect("beta.test", KEY) })).toEqual({ slug: "beta-crm", tools: 1 });

    const a = await agent(file, agentOf("simon", "owner"));
    expect(await names(a)).toEqual(["alpha.echo", "alpha.fail", "alpha.read", "beta-crm.whoami", "switchboard.connect", "wait_for_events"]);
    const listed = (await a.listTools()).tools.find((t) => t.name === "alpha.read")!;
    expect([listed.description, listed.annotations?.readOnlyHint]).toEqual(["[alpha] alpha's read", true]);

    // Results pass through as the connection answered.
    const echoed = await call(a, "alpha.echo", { text: "hi" });
    expect([echoed.content[0]!.text, echoed.structuredContent, echoed.isError]).toEqual(["echo: hi", { echoed: "hi" }, undefined]);
    const failed = await call(a, "alpha.fail");
    expect([failed.isError, failed.content[0]!.text]).toEqual([true, "it broke"]);
    expect((await call(a, "beta-crm.whoami")).content[0]!.text).toBe("beta");

    // The key went to its own connection only, as a bearer token.
    expect(toBeta().length).toBeGreaterThan(0);
    expect(toBeta().every((r) => r.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(seen.filter((r) => r.url.startsWith("https://alpha.test/")).every((r) => r.authorization === null)).toBe(true);

    const s = await p.until((x) => x.log.length === 3);
    expect(s.log.map((e) => [e.connection, e.name, e.by, e.ok])).toEqual([
      ["beta-crm", "whoami", "simon", true],
      ["alpha", "fail", "simon", false],
      ["alpha", "echo", "simon", true],
    ]);
    expect(s.log[2]!.detail).toBe('{"text":"hi"}');
    expect(s.log[1]!.detail).toContain("it broke");
  });

  it("holds no key: not in its SQLite, the page's state, a tool list or the log", async () => {
    const db = new DatabaseSync(":memory:");
    const file = switchboard(db);
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    const id = connect("beta.test", KEY);
    await p.commands.add({ name: "Beta", url: "https://beta.test/mcp", connection: id });
    const a = await agent(file, agentOf("simon", "owner"));
    expect((await call(a, "beta.whoami", { text: "x" })).content[0]!.text).toBe("beta");
    const s = await p.until((x) => x.log.length === 1);
    expect(JSON.stringify(s)).not.toContain(KEY);
    expect(s.connections[0]).toMatchObject({ slug: "beta", connection: id, heldKey: false, status: "ok" });
    expect(JSON.stringify((await a.listTools()).tools)).not.toContain(KEY);
    expect(everything(db)).toContain("beta.test");
    expect(everything(db)).not.toContain(KEY);
    expect(columns(db)).toContain("connection");
    expect(columns(db)).not.toContain("key");
  });

  it("a call goes only through its own connection", async () => {
    const file = switchboard();
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    const beta = connect("beta.test", KEY);
    await p.commands.add({ name: "Beta", url: "https://beta.test/mcp", connection: beta });
    const a = await agent(file, agentOf("simon", "owner"));
    await call(a, "beta.whoami");
    // Every request to beta carries the bearer only the platform has: none went out by the file's own fetch.
    expect(toBeta().length).toBeGreaterThan(0);
    expect(toBeta().every((r) => r.authorization === `Bearer ${KEY}`)).toBe(true);

    // Beta's connection is for beta's server only: it reaches no other host, with or without its key.
    seen.length = 0;
    const crossed = await p.commands.add({ name: "Crossed", url: "https://alpha.test/mcp", connection: beta });
    expect(crossed).toMatchObject({ slug: "crossed", tools: 0, error: expect.stringContaining("is for beta.test") });
    expect(seen).toEqual([]);
    expect(await names(a)).toEqual(["beta.whoami", "switchboard.connect", "wait_for_events"]);
  });

  it("a removed connection stops working at once", async () => {
    const file = switchboard();
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    const id = connect("beta.test", KEY);
    await p.commands.add({ name: "Beta", url: "https://beta.test/mcp", connection: id });
    const a = await agent(file, agentOf("simon", "owner"));
    expect((await call(a, "beta.whoami")).content[0]!.text).toBe("beta");

    held.delete(id);
    seen.length = 0;
    const refused = await call(a, "beta.whoami");
    expect([refused.isError, refused.content[0]!.text]).toEqual([true, expect.stringContaining("removed in appOS")]);
    expect(seen).toEqual([]);
    expect((await p.until((s) => s.log.length === 2)).log[0]).toMatchObject({ ok: false, detail: expect.stringContaining("removed in appOS") });
  });

  it("says when a connection isn't connected, and reads its tools once it is; a new URL clears the connection", async () => {
    const file = switchboard();
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    const first = await p.commands.add({ name: "Beta", url: "https://beta.test/mcp" });
    expect(first).toMatchObject({ slug: "beta", tools: 0, error: expect.stringContaining("isn't connected yet") });
    expect(seen).toEqual([]);
    const a = await agent(file, agentOf("simon", "owner"));
    expect(await names(a)).toEqual(["switchboard.connect", "wait_for_events"]);

    // A connection the server refuses (no key where it needs one) says so.
    const keyless = connect("beta.test");
    expect(await p.commands.change({ slug: "beta", connection: keyless })).toMatchObject({ tools: 0, error: expect.stringContaining("refused this connection's key or sign-in (401)") });

    const keyed = connect("beta.test", KEY);
    expect(await p.commands.change({ slug: "beta", connection: keyed })).toEqual({ slug: "beta", tools: 1, replaced: keyless });
    expect(await names(a)).toEqual(["beta.whoami", "switchboard.connect", "wait_for_events"]);

    expect(await p.commands.change({ slug: "beta", url: "https://beta.test/v2/mcp" })).toMatchObject({ tools: 0, error: expect.stringContaining("isn't connected yet"), replaced: keyed });
    const s = await p.until((x) => x.connections[0]?.url === "https://beta.test/v2/mcp");
    expect([s.connections[0]!.connection, s.connections[0]!.status]).toEqual([undefined, "error"]);
    expect(await names(a)).toEqual(["switchboard.connect", "wait_for_events"]);
    expect(await p.commands.remove({ slug: "beta" })).toEqual({ removed: "beta" });
  });

  it("refuses redirects, unreachable servers and bad addresses, and keeps the key off a redirect", async () => {
    const file = switchboard();
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    expect(await p.commands.add({ name: "Moved", url: "https://moved.test/mcp", connection: connect("moved.test", KEY) })).toMatchObject({ tools: 0, error: expect.stringContaining("redirect") });
    expect(seen.some((r) => r.url.startsWith("https://moved.test/") && r.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(seen.some((r) => r.url.startsWith("https://elsewhere.test"))).toBe(false);
    expect(await p.commands.add({ name: "Gone", url: "https://gone.test/mcp", connection: connect("gone.test") })).toMatchObject({ tools: 0, error: expect.stringContaining("couldn't reach gone.test") });
    for (const url of ["http://alpha.test/mcp", "ftp://x.test/", "https://user:pw@alpha.test/mcp", "not a url"]) {
      await expect(p.commands.add({ name: "Bad", url }), url).rejects.toThrow(/https URL/);
    }
    await expect(p.commands.add({ name: "Bad", url: "https://alpha.test/mcp", connection: "" })).rejects.toThrow(/id appOS gave/);
  });

  it("lets only the owner change connections; editors call, viewers don't", async () => {
    const file = switchboard();
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    const id = connect("alpha.test");
    await p.commands.add({ name: "Alpha", url: "https://alpha.test/mcp", connection: id });

    const editorPage = page(file, pageAs("ada", "editor"));
    await editorPage.until((s) => s.connections?.length === 1);
    await expect(editorPage.commands.add({ name: "Mine", url: "https://alpha.test/mcp" })).rejects.toThrow(/owner/);
    await expect(editorPage.commands.change({ slug: "alpha", connection: connect("alpha.test") })).rejects.toThrow(/owner/);
    await expect(editorPage.commands.remove({ slug: "alpha" })).rejects.toThrow(/owner/);
    await expect(editorPage.commands.dropKeys({})).rejects.toThrow(/owner/);

    const editor = await agent(file, agentOf("ada", "editor"));
    expect((await call(editor, "alpha.echo", { text: "e" })).content[0]!.text).toBe("echo: e");
    const viewer = await agent(file, agentOf("bo", "viewer"));
    const refused = await call(viewer, "alpha.echo", { text: "v" });
    expect([refused.isError, refused.content[0]!.text]).toEqual([true, expect.stringContaining("owner and editors")]);
    expect((await p.until((s) => s.log.length === 1)).log[0]!.by).toBe("ada");
    expect(await p.commands.remove({ slug: "alpha" })).toEqual({ removed: "alpha", connection: id });
  });

  it("keeps connections and the log in the file across a restart; remove takes a connection's tools away", async () => {
    const db = new DatabaseSync(":memory:");
    const p = page(switchboard(db));
    await p.until((s) => Array.isArray(s.connections));
    await p.commands.add({ name: "Beta", url: "https://beta.test/mcp", connection: connect("beta.test", KEY) });
    await call(await agent(switchboard(db), agentOf("simon", "owner")), "beta.whoami");

    const again = switchboard(db);
    const a = await agent(again, agentOf("simon", "owner"));
    expect((await call(a, "beta.whoami")).content[0]!.text).toBe("beta");
    const p2 = page(again);
    expect((await p2.until((s) => s.log?.length === 2)).log.map((e) => e.name)).toEqual(["whoami", "whoami"]);
    await p2.commands.remove({ slug: "beta" });
    expect(await names(a)).toEqual(["switchboard.connect", "wait_for_events"]);
  });

  it("raises called for each call, which agents wait for", async () => {
    const file = switchboard();
    const p = page(file);
    await p.until((s) => Array.isArray(s.connections));
    await p.commands.add({ name: "Alpha", url: "https://alpha.test/mcp", connection: connect("alpha.test") });
    const watcher = await agent(file, agentOf("simon", "owner"));
    const waiting = call(watcher, "wait_for_events", { names: ["called"] });
    await new Promise((r) => setTimeout(r, 20));
    await call(await agent(file, agentOf("ada", "editor")), "alpha.echo", { text: "x" });
    const { events } = (await waiting).structuredContent as { events: { name: string; data: { connection: string; name: string; by: string } }[] };
    expect(events.map((e) => [e.name, e.data.connection, e.data.name, e.data.by])).toEqual([["called", "alpha", "echo", "ada"]]);
  });
});

describe("switchboard: a file from before, which kept keys itself", () => {
  /** A file as Switchboard made it when it kept keys: beta with its key and its tools as last read, alpha without a key. */
  function before(): DatabaseSync {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE connections (
      slug TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, key TEXT,
      status TEXT NOT NULL, error TEXT, tools TEXT NOT NULL, read_at INTEGER, added_at INTEGER NOT NULL)`);
    const add = db.prepare(`INSERT INTO connections (slug, name, url, key, status, tools, read_at, added_at) VALUES (?, ?, ?, ?, 'ok', ?, 1, ?)`);
    add.run("beta", "Beta", "https://beta.test/mcp", KEY, JSON.stringify([{ name: "whoami", inputSchema: { type: "object" } }]), 1);
    add.run("alpha", "Alpha", "https://alpha.test/mcp", null, JSON.stringify([{ name: "echo", inputSchema: { type: "object" } }]), 2);
    return db;
  }
  const rowOf = (db: DatabaseSync, slug: string) => db.prepare(`SELECT * FROM connections WHERE slug = ?`).get(slug) as { key?: string | null; connection: string | null };

  it("starts with its keys where they were, sends them nowhere, and moves them to appOS only when its owner says", async () => {
    const db = before();
    const file = switchboard(db);
    const p = page(file);
    const s = await p.until((x) => Array.isArray(x.connections));
    expect(s.connections.map((c) => [c.slug, c.heldKey, c.connection, c.status])).toEqual([
      ["beta", true, undefined, "error"],
      ["alpha", false, undefined, "error"],
    ]);
    expect(s.connections[0]!.error).toContain("still kept in this file from before");
    expect(s.connections[1]!.error).toContain("isn't connected yet");
    expect(JSON.stringify(s)).not.toContain(KEY);

    // Neither answers a call until it is connected, and nothing left the file.
    const a = await agent(file, agentOf("simon", "owner"));
    expect(await names(a)).toEqual(["switchboard.connect", "wait_for_events"]);
    await expect(p.commands.call({ connection: "beta", tool: "whoami" })).rejects.toThrow(/still kept in this file/);
    expect(await p.commands.refresh({ slug: "beta" })).toMatchObject({ tools: 0, error: expect.stringContaining("still kept in this file") });
    expect(rowOf(db, "beta").key).toBe(KEY);
    expect([seen, adopted, held.size]).toEqual([[], [], 0]);

    const editorPage = page(file, pageAs("ada", "editor"));
    await editorPage.until((x) => Array.isArray(x.connections));
    await expect(editorPage.commands.moveKeys({})).rejects.toThrow(/owner/);
    expect([rowOf(db, "beta").key, adopted]).toEqual([KEY, []]);

    expect(await p.commands.moveKeys({})).toEqual({ moved: 1, failed: [] });
    expect(adopted).toEqual([{ url: "https://beta.test/mcp", key: KEY, label: "Beta" }]);
    const row = rowOf(db, "beta");
    expect([row.key, held.get(row.connection!)]).toEqual([null, { host: "beta.test", key: KEY }]);
    expect(everything(db)).not.toContain(KEY);
    const moved = await p.until((x) => x.connections[0]?.status === "ok");
    expect(moved.connections[0]).toMatchObject({ slug: "beta", heldKey: false, connection: row.connection });
    expect((await call(a, "beta.whoami")).content[0]!.text).toBe("beta");
    expect(toBeta().length).toBeGreaterThan(0);
    expect(toBeta().every((r) => r.authorization === `Bearer ${KEY}`)).toBe(true);

    expect(columns(db)).toContain("key");
    expect(await p.commands.dropKeys({})).toEqual({ dropped: 0 });
    expect(columns(db)).not.toContain("key");
    // The file works the same without the column, and after a restart.
    expect((await call(a, "beta.whoami")).content[0]!.text).toBe("beta");
    expect((await call(await agent(switchboard(db), agentOf("simon", "owner")), "beta.whoami")).content[0]!.text).toBe("beta");
  });

  it("keeps a key that appOS didn't take", async () => {
    const db = before();
    db.prepare(`UPDATE connections SET url = 'https://refuses.test/mcp' WHERE slug = 'beta'`).run();
    const p = page(switchboard(db));
    await p.until((x) => Array.isArray(x.connections));
    expect(await p.commands.moveKeys({})).toEqual({ moved: 0, failed: [{ slug: "beta", error: "appOS takes no key for refuses.test." }] });
    expect(rowOf(db, "beta")).toMatchObject({ key: KEY, connection: null });
    expect((await p.until((x) => Array.isArray(x.connections))).connections[0]).toMatchObject({ slug: "beta", heldKey: true });
  });

  it("deletes its keys when the owner says, and the connection then waits to be connected", async () => {
    const db = before();
    const file = switchboard(db);
    const p = page(file);
    await p.until((x) => Array.isArray(x.connections));
    expect(await p.commands.dropKeys({})).toEqual({ dropped: 1 });
    expect(columns(db)).not.toContain("key");
    expect(everything(db)).not.toContain(KEY);
    const s = await p.until((x) => x.connections[0]?.heldKey === false);
    expect(s.connections[0]).toMatchObject({ slug: "beta", status: "error", error: expect.stringContaining("isn't connected yet") });
    expect([seen, adopted]).toEqual([[], []]);

    // Connecting it in appOS brings it back.
    expect(await p.commands.change({ slug: "beta", connection: connect("beta.test", KEY) })).toEqual({ slug: "beta", tools: 1 });
  });
});

describe("switchboard.connect", () => {
  it("lets the owner's agent add a connection, which waits for the owner to connect it on the page", async () => {
    const file = switchboard();
    const owner = await agent(file, agentOf("simon", "owner"));
    const added = await call(owner, "switchboard.connect", { name: "Alpha", url: "https://alpha.test/mcp" });
    expect(added.structuredContent).toEqual({ slug: "alpha", tools: 0, error: expect.stringContaining("isn't connected yet"), next: expect.stringContaining("Switchboard's page in appOS") });
    expect(seen).toEqual([]);
    expect(await names(owner)).toEqual(["switchboard.connect", "wait_for_events"]);
    // The tool takes no key and no connection: only a name and an address.
    const tool = (await owner.listTools()).tools.find((t) => t.name === "switchboard.connect")!;
    expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual(["name", "url"]);

    // The owner connects it on the page, and its tools list.
    const p = page(file);
    await p.until((s) => s.connections?.length === 1);
    expect(await p.commands.change({ slug: "alpha", connection: connect("alpha.test") })).toEqual({ slug: "alpha", tools: 3 });
    expect(await names(owner)).toContain("alpha.echo");
    // A connection named switchboard gets another slug: the name is Switchboard's own.
    expect((await call(owner, "switchboard.connect", { name: "Switchboard", url: "https://alpha.test/mcp" })).structuredContent).toMatchObject({ slug: "switchboard-2" });

    const editor = await agent(file, agentOf("ada", "editor"));
    const refused = await call(editor, "switchboard.connect", { name: "Mine", url: "https://alpha.test/mcp" });
    expect([refused.isError, refused.content[0]!.text]).toEqual([true, expect.stringContaining("owner")]);
  });
});

describe("switchboard rules", () => {
  it("slugs connection names as appOS's workspace does", () => {
    expect(slugFor("Twenty CRM", new Set())).toBe("twenty-crm");
    expect(slugFor("Twenty CRM", new Set(["twenty-crm"]))).toBe("twenty-crm-2");
    expect(slugFor("Ünïcode!", new Set())).toBe("unicode");
    expect(slugFor("???", new Set())).toBe("connection");
  });

  it("takes https addresses only", () => {
    expect(parseConnectionUrl(" https://mcp.example.com/mcp ")).toBe("https://mcp.example.com/mcp");
    for (const bad of ["http://mcp.example.com/mcp", "https://a:b@mcp.example.com/", "https://mcp.example.com/#x", "", 5]) expect(parseConnectionUrl(bad)).toBeUndefined();
  });
});
