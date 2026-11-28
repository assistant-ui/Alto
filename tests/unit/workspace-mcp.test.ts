// The workspace's MCP server (cloud/workspace-mcp.ts) and its pure parts (cloud/workspace.ts): the MCP TypeScript SDK's
// client against it, both eras, over files that are real MCP servers (the SDK's own, in memory, reached through
// openFileServer as the cloud reaches a file's /mcp). Tools are <file>.<tool> plus list_files, describe and call;
// a file not handed to the server is never there; a file that refuses is an error, not a crash. The cloud suite
// (tests/cloud/workspace-mcp.spec.ts) runs the same through appOS's sign-in and each file's runner.
import { describe, expect, it } from "vitest";
import { Client, StreamableHTTPClientTransport, type CallToolResult } from "@modelcontextprotocol/client";
import { McpServer, createMcpHandler, fromJsonSchema } from "@modelcontextprotocol/server";
import { Unreachable, openFileServer, workspaceMcp, type FileServer, type WorkspaceDeps, type WorkspaceFile } from "../../cloud/workspace-mcp";
import { WORKSPACE_LIMITS, WorkspaceFiles, parseWorkspaceResource, slugFor, splitToolName, toolName, workspaceCovers, workspacePath } from "../../cloud/workspace";
import { AgentGrants, type Kv } from "../../cloud/agents";

const ORIGIN = "https://appos.example";

function memoryKv(): Kv & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: <T>(k: string) => map.get(k) as T | undefined,
    put: (k, v) => void map.set(k, structuredClone(v)),
    delete: (k) => map.delete(k),
    *list<T>({ prefix }: { prefix: string }) {
      for (const [k, v] of map) if (k.startsWith(prefix)) yield [k, v as T] as [string, T];
    },
  };
}

/** A file's own MCP server, as an app writes it (the SDK's), with the calls it got. */
function notesFile(note: string) {
  const calls: string[] = [];
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "notes", version: "1.0.0" });
    server.registerTool("read", { description: "The note", annotations: { readOnlyHint: true } }, async () => {
      calls.push("read");
      return { content: [{ type: "text", text: note }] };
    });
    server.registerTool("write", { description: "Sets the note", inputSchema: fromJsonSchema<{ text: string }>({ type: "object", properties: { text: { type: "string" } }, required: ["text"] }) }, async ({ text }) => {
      calls.push(`write ${text}`);
      note = text;
      return { content: [{ type: "text", text: "ok" }], structuredContent: { note } };
    });
    return server;
  });
  return { calls, fetch: (input: string | URL | Request, init?: RequestInit) => handler.fetch(new Request(input, init)) };
}

const FILES: WorkspaceFile[] = [
  { file: "plan", name: "Plan", app: "did:web:notes.example", kind: "Notes", role: "editor" },
  { file: "inbox", name: "Inbox", app: "did:web:harvest.example", kind: "Harvest", role: "owner" },
];

/** The workspace over these files: each one's server through openFileServer, as the cloud opens a file's /mcp. */
function workspace(servers: Record<string, ReturnType<typeof notesFile>>, files = FILES, refuse = new Set<string>()) {
  const opened: string[] = [];
  const deps: WorkspaceDeps = {
    files: async () => files,
    open: async (f) => {
      opened.push(f.file);
      if (refuse.has(f.file)) throw new Unreachable(f.file);
      const s = servers[f.file];
      if (!s) throw new Error(`no server for ${f.file}`);
      return openFileServer(s.fetch);
    },
  };
  const fetch = (input: string | URL | Request, init?: RequestInit) => workspaceMcp(new Request(input, init), deps);
  return { deps, opened, fetch };
}

async function client(fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>, mode: "auto" | "legacy" = "auto") {
  const c = new Client({ name: "test-agent", version: "1.0.0" }, { versionNegotiation: { mode } });
  await c.connect(new StreamableHTTPClientTransport(new URL("https://appos.example/simon/mcp"), { fetch }));
  return c;
}

const text = (r: CallToolResult) => (r.content as { type: string; text: string }[])[0]!.text;

describe("the workspace's MCP server", () => {
  for (const mode of ["auto", "legacy"] as const) {
    it(`lists every file's tools as <file>.<tool>, with list_files, describe and call (${mode === "auto" ? "2026-07-28" : "2025's handshake"})`, async () => {
      const plan = notesFile("ship it");
      const inbox = notesFile("triage");
      const ws = workspace({ plan, inbox });
      const c = await client(ws.fetch, mode);
      const tools = (await c.listTools()).tools;
      expect(tools.map((t) => t.name)).toEqual(["list_files", "describe", "call", "plan.read", "plan.write", "inbox.read", "inbox.write"]);
      // The file's schema and annotations as the file gives them.
      expect(tools.find((t) => t.name === "plan.write")!.inputSchema).toMatchObject({ type: "object", properties: { text: { type: "string" } }, required: ["text"] });
      expect(tools.find((t) => t.name === "plan.read")!.annotations).toMatchObject({ readOnlyHint: true });

      expect(text((await c.callTool({ name: "plan.read", arguments: {} })) as CallToolResult)).toBe("ship it");
      const wrote = (await c.callTool({ name: "inbox.write", arguments: { text: "done" } })) as CallToolResult;
      expect(wrote.structuredContent).toEqual({ note: "done" });
      expect(inbox.calls).toEqual(["write done"]);
      expect(plan.calls).toEqual(["read"]);

      const listed = (await c.callTool({ name: "list_files", arguments: {} })) as CallToolResult;
      expect(listed.structuredContent).toEqual({ files: FILES });
      const described = (await c.callTool({ name: "describe", arguments: { file: "inbox" } })) as CallToolResult;
      expect((described.structuredContent as { file: WorkspaceFile; tools: { name: string; tool: string }[] }).file).toEqual(FILES[1]);
      expect((described.structuredContent as { tools: { name: string; tool: string }[] }).tools.map((t) => [t.name, t.tool])).toEqual([
        ["inbox.read", "read"],
        ["inbox.write", "write"],
      ]);
      const called = (await c.callTool({ name: "call", arguments: { file: "plan", tool: "write", arguments: { text: "later" } } })) as CallToolResult;
      expect(called.structuredContent).toEqual({ note: "later" });
      expect(plan.calls).toEqual(["read", "write later"]);
      await c.close();
    });
  }

  it("never reaches a file it wasn't handed: an unknown file or tool is an error, and nothing is opened for it", async () => {
    const ws = workspace({ plan: notesFile("a"), inbox: notesFile("b") });
    const c = await client(ws.fetch);
    const unknown = (await c.callTool({ name: "secret.read", arguments: {} })) as CallToolResult;
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain('No file "secret"');
    expect((await c.callTool({ name: "call", arguments: { file: "secret", tool: "read" } })).isError).toBe(true);
    expect((await c.callTool({ name: "describe", arguments: { file: "secret" } })).isError).toBe(true);
    expect((await c.callTool({ name: "nothing", arguments: {} })).isError).toBe(true);
    expect((await c.callTool({ name: "call", arguments: { file: "plan" } })).isError).toBe(true);
    expect((await c.callTool({ name: "call", arguments: { file: "plan", tool: "read", arguments: [1] } })).isError).toBe(true);
    expect(ws.opened).toEqual([]);
    await c.close();
  });

  it("a file that refuses is left out of tools/list, and calling it says it is no longer reachable", async () => {
    const ws = workspace({ plan: notesFile("a"), inbox: notesFile("b") }, FILES, new Set(["inbox"]));
    const c = await client(ws.fetch);
    expect((await c.listTools()).tools.map((t) => t.name)).toEqual(["list_files", "describe", "call", "plan.read", "plan.write"]);
    const refused = (await c.callTool({ name: "inbox.read", arguments: {} })) as CallToolResult;
    expect(refused).toMatchObject({ isError: true });
    expect(text(refused)).toBe("inbox is no longer reachable from your workspace.");
    await c.close();
  });

  it("with no files, it is the three meta tools", async () => {
    const ws = workspace({}, []);
    const c = await client(ws.fetch);
    expect((await c.listTools()).tools.map((t) => t.name)).toEqual(["list_files", "describe", "call"]);
    expect(((await c.callTool({ name: "list_files", arguments: {} })) as CallToolResult).structuredContent).toEqual({ files: [] });
    await c.close();
  });

  it("refuses a body over 1 MB before reading it", async () => {
    const ws = workspace({});
    const res = await ws.fetch("https://appos.example/simon/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "content-length": String(2 * 1024 * 1024) },
      body: "x".repeat(2 * 1024 * 1024),
    });
    expect(res.status).toBe(413);
  });
});

describe("a FileServer", () => {
  it("is closed after each use, so no client lingers", async () => {
    let closed = 0;
    const server: FileServer = { tools: async () => [], call: async () => ({ content: [] }), close: async () => void closed++ };
    const deps: WorkspaceDeps = { files: async () => FILES, open: async () => server };
    const c = await client((input, init) => workspaceMcp(new Request(input, init), deps));
    await c.listTools();
    await c.callTool({ name: "plan.read", arguments: {} });
    expect(closed).toBe(3);
    await c.close();
  });
});

describe("the workspace's resource and paths", () => {
  it("is <origin>/<handle> or <origin>/<handle>/mcp, nothing deeper", () => {
    expect(parseWorkspaceResource(`${ORIGIN}/simon`, ORIGIN)).toEqual({ handle: "simon", mcp: false, url: `${ORIGIN}/simon` });
    expect(parseWorkspaceResource(`${ORIGIN}/simon/`, ORIGIN)).toEqual({ handle: "simon", mcp: false, url: `${ORIGIN}/simon` });
    expect(parseWorkspaceResource(`${ORIGIN}/simon/mcp`, ORIGIN)).toEqual({ handle: "simon", mcp: true, url: `${ORIGIN}/simon/mcp` });
    expect(parseWorkspaceResource(`${ORIGIN}/simon/MCP`, ORIGIN)).toEqual({ handle: "simon", mcp: true, url: `${ORIGIN}/simon/mcp` });
    expect(parseWorkspaceResource(`${ORIGIN}/simon/%6dcp`, ORIGIN)?.url).toBe(`${ORIGIN}/simon/mcp`);
    for (const bad of [
      `${ORIGIN}/simon/notes`,
      `${ORIGIN}/simon/notes/mcp`,
      `${ORIGIN}/simon/mcp/mcp`,
      `${ORIGIN}/Simon/mcp`,
      `${ORIGIN}/settings/mcp`,
      `${ORIGIN}/simon/mcp?x=1`,
      `${ORIGIN}/simon#mcp`,
      `https://elsewhere.example/simon/mcp`,
      `${ORIGIN}/`,
      "",
      42,
    ]) {
      expect(parseWorkspaceResource(bad, ORIGIN), String(bad)).toBeUndefined();
    }
  });

  it("serves /<handle>/mcp and /<handle>/agent spelled exactly, and a token for the MCP server covers that alone", () => {
    expect(workspacePath("/simon/mcp")).toEqual({ handle: "simon", at: "mcp" });
    expect(workspacePath("/simon/agent")).toEqual({ handle: "simon", at: "agent" });
    for (const bad of ["/simon/MCP", "/simon/mcp/", "/simon/mcp/x", "/simon", "/Simon/mcp", "/simon/%6dcp", "/api/mcp", "/simon/notes"]) expect(workspacePath(bad), bad).toBeUndefined();
    const ws = parseWorkspaceResource(`${ORIGIN}/simon`, ORIGIN)!;
    const mcp = parseWorkspaceResource(`${ORIGIN}/simon/mcp`, ORIGIN)!;
    expect([workspaceCovers(ws, "mcp"), workspaceCovers(ws, "agent"), workspaceCovers(mcp, "mcp"), workspaceCovers(mcp, "agent")]).toEqual([true, true, true, false]);
  });
});

describe("attachments and names", () => {
  it("names a file by its name, unique in the workspace", () => {
    expect(slugFor("Q4 Plan", new Set())).toBe("q4-plan");
    expect(slugFor("Café Notes!", new Set())).toBe("cafe-notes");
    expect(slugFor("Q4 Plan", new Set(["q4-plan"]))).toBe("q4-plan-2");
    expect(slugFor("Q4 Plan", new Set(["q4-plan", "q4-plan-2"]))).toBe("q4-plan-3");
    expect(slugFor("日本語", new Set())).toBe("file");
    expect(slugFor("x".repeat(80), new Set()).length).toBe(WORKSPACE_LIMITS.slugChars);
    expect(slugFor("x".repeat(80), new Set(["x".repeat(32)]))).toBe(`${"x".repeat(30)}-2`);
    expect(toolName("q4-plan", "read")).toBe("q4-plan.read");
    expect(splitToolName("q4-plan.read")).toEqual({ slug: "q4-plan", tool: "read" });
    expect(splitToolName("q4-plan.a.b")).toEqual({ slug: "q4-plan", tool: "a.b" });
    for (const bad of ["list_files", ".read", "plan."]) expect(splitToolName(bad)).toBeUndefined();
  });

  it("keeps one entry per file per agent, its name in the workspace stable, at most WORKSPACE_LIMITS.files", () => {
    const files = new WorkspaceFiles(memoryKv(), () => 5);
    const a = files.attach("g1", { app: "did:a", id: "cloud-Notes-1", kind: "Notes", grant: "l1", role: "editor", name: "Plan" });
    expect(a).toEqual({ app: "did:a", id: "cloud-Notes-1", kind: "Notes", grant: "l1", role: "editor", name: "Plan", slug: "plan", at: 5 });
    const b = files.attach("g1", { app: "did:b", id: "cloud-Board-2", kind: "Board", grant: "l2", role: "owner", name: "Plan" });
    expect(b).toMatchObject({ slug: "plan-2" });
    // Again: the same name here, the grant and role as they are now.
    expect(files.attach("g1", { app: "did:a", id: "cloud-Notes-1", kind: "Notes", grant: "l3", role: "viewer", name: "Renamed" })).toMatchObject({ slug: "plan", grant: "l3", role: "viewer" });
    expect(files.list("g1").map((f) => f.slug)).toEqual(["plan", "plan-2"]);
    expect(files.list("g2")).toEqual([]);
    expect(files.detach("g1", "did:b", "cloud-Board-2")).toMatchObject({ slug: "plan-2" });
    expect(files.detach("g1", "did:b", "cloud-Board-2")).toBeUndefined();
    for (let i = 0; i < WORKSPACE_LIMITS.files - 1; i++) files.attach("g1", { app: "did:c", id: `cloud-X-${i}`, kind: "X", grant: `x${i}`, role: "owner", name: `F${i}` });
    expect(files.attach("g1", { app: "did:c", id: "cloud-X-over", kind: "X", grant: "over", role: "owner", name: "Over" })).toMatchObject({ error: "too-many" });
    expect(files.drop("g1")).toHaveLength(WORKSPACE_LIMITS.files);
    expect(files.list("g1")).toEqual([]);
  });
});

describe("a grant linked from a workspace (cloud/agents.ts)", () => {
  const input = { user: "simon", client: "https://agent.example/client.json", name: "Agent", kind: "cimd" as const, role: "editor" as const, resource: `${ORIGIN}/simon/mcp`, workspace: "w1" };

  it("is listed, lives until revoked, and only the workspace's forward for that workspace grant uses it", () => {
    const grants = new AgentGrants(memoryKv(), () => 1000);
    const { grant } = grants.link(input);
    expect(grant).toMatchObject({ user: "simon", via: "mcp", role: "editor", workspace: "w1" });
    expect(grants.list()).toEqual([expect.objectContaining({ id: grant.id, workspace: true })]);
    expect(grants.check(grant.id, "simon", input.client, input.resource, "w1")?.id).toBe(grant.id);
    // A file token naming it (no workspace), another workspace grant, another person or client: never.
    expect(grants.check(grant.id, "simon", input.client, input.resource)).toBeUndefined();
    expect(grants.check(grant.id, "simon", input.client, input.resource, "w2")).toBeUndefined();
    expect(grants.check(grant.id, "ada", input.client, input.resource, "w1")).toBeUndefined();
    expect(grants.check(grant.id, "simon", "https://other.example/c.json", input.resource, "w1")).toBeUndefined();
    // The same workspace grant again: the same grant, its role brought up to date.
    expect(grants.link({ ...input, role: "viewer" }).grant).toMatchObject({ id: grant.id, role: "viewer" });
    expect(grants.revoke(grant.id)?.id).toBe(grant.id);
    expect(grants.check(grant.id, "simon", input.client, input.resource, "w1")).toBeUndefined();
  });

  it("can't be redeemed or refreshed: no token is ever issued for it", async () => {
    const grants = new AgentGrants(memoryKv());
    const { grant } = grants.link(input);
    const secret = "A".repeat(43);
    expect(await grants.redeem({ grant: grant.id, secret, client: input.client, redirect: "x", verifier: "v".repeat(43), roleOf: () => "owner" })).toMatchObject({ error: "invalid_grant" });
    expect(await grants.refresh({ grant: grant.id, secret, client: input.client, roleOf: () => "owner" })).toMatchObject({ error: "invalid_grant" });
    expect(await grants.revokeWith(grant.id, input.client, { secret })).toBeUndefined();
  });

  it("a redeemed grant of a file's own still needs no workspace, and passes without one", async () => {
    const grants = new AgentGrants(memoryKv());
    const verifier = "v".repeat(43);
    const challenge = Buffer.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))).toString("base64url");
    const made = await grants.consent({ user: "simon", client: input.client, name: "Agent", kind: "cimd", via: "mcp", role: "owner", resource: `${ORIGIN}/simon/plan`, challenge, redirect: "x" });
    expect(await grants.redeem({ grant: made.grant, secret: made.secret, client: input.client, redirect: "x", verifier, roleOf: () => "owner" })).toMatchObject({ role: "owner" });
    expect(grants.check(made.grant, "simon", input.client, `${ORIGIN}/simon/plan`)?.id).toBe(made.grant);
    expect(grants.check(made.grant, "simon", input.client, `${ORIGIN}/simon/plan`, "w1")).toBeUndefined();
  });
});
