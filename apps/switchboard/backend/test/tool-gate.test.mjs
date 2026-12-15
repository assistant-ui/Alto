// node --test apps/switchboard/backend/test/tool-gate.test.mjs
// Which tools agents get (store.ts isOn, RFC-read-only-hints.md): a tool the owner turned off is refused on call and
// left out of the catalog (MCP tools/list), a connection limited to read-only gives only the tools its server marks
// read-only, only the owner changes either, and a file from before the gate opens with it (the migration). Switchboard
// runs on scripts/app-stub.mjs; its connection is seeded in the file's SQLite with its tools as last read, so no MCP
// server is needed: every refusal here comes before one would be asked.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { startStub } from "../../../../scripts/app-stub.mjs";
import { Store } from "../src/store.ts";

const TOOLS = [
  { name: "search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "create", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } },
  { name: "update", inputSchema: { type: "object" } },
];
const EDITOR = { "x-appos-user": "ed", "x-appos-roles": "editor" };

let stub;
before(async () => {
  stub = await startStub("switchboard");
  // Before the first request builds the host: one connected connection, its tools as last read.
  stub.storage.sql.exec(
    `INSERT INTO connections (slug, name, url, connection, status, tools, added_at) VALUES ('crm', 'CRM', 'https://mcp.example.com/mcp', 'conn-1', 'ok', ?, 1)`,
    JSON.stringify(TOOLS),
  );
  await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "tool-gate-test", version: "0" } });
});
after(() => stub?.close());

/** The file's MCP server, as an agent calls it: the JSON-RPC answer's result, or its error. */
let mcpSession;
async function mcp(method, params = {}, headers = {}) {
  const res = await fetch(`${stub.url}/__appos/actor/stub/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(mcpSession && { "mcp-session-id": mcpSession }), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  mcpSession = res.headers.get("mcp-session-id") ?? mcpSession;
  const text = await res.text();
  const json = JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: ")).slice(6));
  return json;
}
const catalog = async () => (await mcp("tools/list")).result.tools.map((t) => t.name).filter((n) => n.startsWith("crm.")).sort();

/** The page's Statewire client on the file, as `headers` says who it is (none: the owner, as the stub's page). */
function page(headers = {}) {
  const client = new StatewireClient({
    transport: StatewireHttp({
      url: `${stub.url}/__appos/actor/stub/sw`,
      fetch: (input, init = {}) => fetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), ...headers } }),
    }),
  });
  return client;
}
const command = async (client, method, input) => {
  await client.until();
  return client.commands[method](input);
};

test("a tool the owner turns off leaves the catalog and is refused on call; on again, it's back", async () => {
  const owner = page();
  try {
    assert.deepEqual(await catalog(), ["crm.create", "crm.search", "crm.update"]);
    assert.deepEqual(await command(owner, "setTool", { connection: "crm", tool: "create", on: false }), { connection: "crm", tool: "create", on: false });
    assert.deepEqual(await catalog(), ["crm.search", "crm.update"]);
    await assert.rejects(command(owner, "call", { connection: "crm", tool: "create", arguments: {} }), (e) => /turned off/.test(e.message));
    const s = await owner.until((st) => st.connections[0]?.tools.find((t) => t.name === "create")?.off === true);
    assert.equal(s.connections[0].tools.find((t) => t.name === "create").on, false);
    await command(owner, "setTool", { connection: "crm", tool: "create", on: true });
    assert.deepEqual(await catalog(), ["crm.create", "crm.search", "crm.update"]);
  } finally {
    owner.dispose();
  }
});

test("read-only gives agents only the tools the server marks read-only; a tool it says nothing of counts as writing", async () => {
  const owner = page();
  try {
    assert.deepEqual(await command(owner, "setLimit", { slug: "crm", limit: "read-only" }), { slug: "crm", limit: "read-only" });
    assert.deepEqual(await catalog(), ["crm.search"]);
    for (const tool of ["create", "update"])
      await assert.rejects(command(owner, "call", { connection: "crm", tool, arguments: {} }), (e) => /read-only/.test(e.message), tool);
    await command(owner, "setLimit", { slug: "crm", limit: null });
    assert.deepEqual(await catalog(), ["crm.create", "crm.search", "crm.update"]);
  } finally {
    owner.dispose();
  }
});

test("only the owner turns tools off or limits a connection", async () => {
  const editor = page(EDITOR);
  try {
    await assert.rejects(command(editor, "setTool", { connection: "crm", tool: "create", on: false }), (e) => /Only the file's owner/.test(e.message));
    await assert.rejects(command(editor, "setLimit", { slug: "crm", limit: "read-only" }), (e) => /Only the file's owner/.test(e.message));
    assert.deepEqual(await catalog(), ["crm.create", "crm.search", "crm.update"]);
  } finally {
    editor.dispose();
  }
});

test("a file from before the gate opens with it: every tool on, nothing limited, and it can be limited", () => {
  const db = new DatabaseSync(":memory:");
  const sql = (q, ...b) => {
    const st = db.prepare(q);
    return st.columns().length ? st.all(...b) : (st.run(...b), []);
  };
  // The file as Switchboard made it before tools_off and read_only.
  sql(`CREATE TABLE connections (slug TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, connection TEXT,
    status TEXT NOT NULL, error TEXT, tools TEXT NOT NULL, added_at INTEGER NOT NULL)`);
  sql(`INSERT INTO connections (slug, name, url, connection, status, tools, added_at) VALUES ('crm', 'CRM', 'https://mcp.example.com/mcp', 'conn-1', 'ok', ?, 1)`, JSON.stringify(TOOLS));
  const store = new Store(sql);
  const [c] = store.connections();
  assert.equal(c.slug, "crm");
  assert.equal(c.limit, undefined);
  assert.equal(store.off().size, 0);
  store.setOff("crm", "create", true);
  store.setLimit("crm", "read-only");
  assert.equal(new Store(sql).connections()[0].limit, "read-only", "kept, and opening it again changes nothing");
  assert.equal(store.isOff("crm", "create"), true);
  store.remove("crm");
  assert.equal(store.off().size, 0, "a removed connection's tools leave tools_off");
});
