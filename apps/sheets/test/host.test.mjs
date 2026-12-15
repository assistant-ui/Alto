// node --test apps/sheets/test/*.test.*
// The file's sheet as its people and their agents reach it (backend/src/host.ts on scripts/app-stub.mjs): changes go
// in a cell at a time, so two writers on different cells both keep theirs and the file keeps a row a cell; only the
// owner and editors change it, through the page's commands or the agent tools; an agent reads what the formulas
// compute; and a change past the limits is refused whole.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { startStub } from "../../../scripts/app-stub.mjs";

const EDITOR = { "x-appos-user": "ed", "x-appos-roles": "editor" };
const VIEWER = { "x-appos-user": "vi", "x-appos-roles": "viewer" };

let stub;
before(async () => {
  stub = await startStub("sheets");
});
after(() => stub?.close());

/** A page's Statewire client on the file, as `headers` says who it is (none: the owner, as the stub's page). */
function page(headers = {}) {
  return new StatewireClient({
    transport: StatewireHttp({
      url: `${stub.url}/__appos/actor/stub/sw`,
      fetch: (input, init = {}) => fetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), ...headers } }),
    }),
  });
}

/** An agent's MCP session on the file, as `headers` says who it is: each call answers the tool's result. */
async function agent(headers = {}) {
  let session;
  const rpc = async (method, params = {}) => {
    const res = await fetch(`${stub.url}/__appos/actor/stub/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers, ...(session && { "mcp-session-id": session }) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    session = res.headers.get("mcp-session-id") ?? session;
    const text = await res.text();
    return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: ")).slice(6));
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "sheets-test", version: "0" } });
  return async (name, args = {}) => (await rpc("tools/call", { name, arguments: args })).result;
}

/** The file's rows, as its SQLite keeps them. */
const rows = () => stub.storage.sql.exec(`SELECT cell, input, bold, format FROM cells ORDER BY cell`).toArray();

test("two people writing different cells at once both keep their change, a row a cell in the file", async () => {
  const [owner, editor] = [page(), page(EDITOR)];
  try {
    await Promise.all([owner.until(), editor.until()]);
    await Promise.all([
      owner.commands.write({ A1: { input: "Item" }, A2: { input: "Tea" } }),
      editor.commands.write({ B1: { input: "Price" }, B2: { input: "3.5" } }),
      owner.commands.write({ A3: { input: "Cake" } }),
      editor.commands.write({ B3: { input: "4" } }),
    ]);
    // One sets a cell's bold while the other types into it: each change names only its own fields.
    await Promise.all([owner.commands.write({ B4: { bold: true, format: "currency" } }), editor.commands.write({ B4: { input: "=SUM(B2:B3)" } })]);
    const want = { A1: "Item", A2: "Tea", A3: "Cake", B1: "Price", B2: "3.5", B3: "4", B4: "=SUM(B2:B3)" };
    for (const client of [owner, editor]) {
      const state = await client.until((s) => s.cells.B4?.input === "=SUM(B2:B3)" && s.cells.B4?.bold === true && Object.keys(s.cells).length === 7);
      assert.deepEqual(Object.fromEntries(Object.entries(state.cells).map(([k, c]) => [k, c.input])), want);
    }
    assert.deepEqual(
      rows().map((r) => ({ ...r })),
      Object.entries(want).map(([cell, input]) => ({ cell, input, bold: cell === "B4" ? 1 : 0, format: cell === "B4" ? "currency" : null })),
    );
  } finally {
    owner.dispose();
    editor.dispose();
  }
});

test("an agent reads each cell's input and what it computes, as the page shows it; a page sees the agent's write", async () => {
  const viewer = await agent(VIEWER);
  const read = await viewer("read", { range: "B2:B4" });
  assert.equal(read.isError, undefined);
  assert.deepEqual(read.structuredContent.cells, {
    B2: { input: "3.5", value: 3.5 },
    B3: { input: "4", value: 4 },
    B4: { input: "=SUM(B2:B3)", value: 7.5, text: "$7.50", bold: true, format: "currency" },
  });
  const editor = await agent(EDITOR);
  const wrote = await editor("write", { cells: { C1: "=B4/0", C2: 12, C3: { input: "=C2*2", format: "number" } } });
  assert.deepEqual(wrote.structuredContent, { changed: 3 });
  const owner = page();
  try {
    const state = await owner.until((s) => s.cells.C3?.input === "=C2*2");
    assert.deepEqual(state.cells.C3, { input: "=C2*2", format: "number" });
  } finally {
    owner.dispose();
  }
  const after = (await viewer("read", { range: "C:C" })).structuredContent;
  assert.deepEqual(after.cells.C1, { input: "=B4/0", value: "#DIV/0!", error: "Division by zero." });
  assert.deepEqual(after.cells.C3, { input: "=C2*2", value: 24, text: "24.00", format: "number" });
  assert.equal(after.used, "A1:C4");
});

test("viewers read only: write and clear are refused, by the tools and by the page's commands", async () => {
  const viewer = await agent(VIEWER);
  for (const [tool, args] of [
    ["write", { cells: { A1: "mine" } }],
    ["clear", { range: "A:A" }],
  ]) {
    const result = await viewer(tool, args);
    assert.equal(result.isError, true, tool);
    assert.equal(result.structuredContent.code, "forbidden", tool);
    assert.match(result.content[0].text, /Only the file's owner and editors change the sheet/);
  }
  const client = page(VIEWER);
  try {
    await client.until();
    for (const send of [() => client.commands.write({ A1: { input: "mine" } }), () => client.commands.sort("A2:C4", "B"), () => client.commands.setWidth("A", 200)])
      await assert.rejects(send(), /Only the file's owner and editors change the sheet/);
  } finally {
    client.dispose();
  }
  assert.equal(rows().find((r) => r.cell === "A1").input, "Item", "nothing a viewer sent went in");
  const editor = await agent(EDITOR);
  assert.deepEqual((await editor("clear", { range: "C1:C3" })).structuredContent, { cleared: 3 });
  assert.equal(rows().filter((r) => r.cell.startsWith("C")).length, 0);
});

test("a write past the limits is refused whole, with every problem named", async () => {
  const editor = await agent(EDITOR);
  const result = await editor("write", { cells: { D1: "fine", AA1: "x", D2: "y".repeat(5001) } });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, "invalid");
  assert.equal(result.content[0].text, `2 problems: "AA1" isn't a cell on the sheet: write an address from A1 to Z1000. D2: a cell holds at most 5000 characters; this is 5001.`);
  assert.equal(rows().find((r) => r.cell === "D1"), undefined, "the good cell in it didn't go in either");
  const bad = await editor("read", { range: "A1:B" });
  assert.match(bad.content[0].text, /`range` is a cell \(B3\), a range \(A1:C9\), columns \(A:C\) or rows \(2:5\)/);
});
