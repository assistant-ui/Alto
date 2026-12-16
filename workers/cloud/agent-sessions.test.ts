// node --test workers/cloud/agent-sessions.test.ts
// Agent sessions' pure parts (agent-sessions.ts): which URL is a session's, aliases, and how the lane's rows read as events.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aliasFrom, aliasRefusal, occurrenceFor, rpcAnswerOf, seqOf, sessionOfPath, sessionOfResource, splitTool, type LaneRow } from "./agent-sessions.ts";

const O = "https://appos.example.test";
const ID = "as_AAAAAAAAAAAAAAAAAAAAAA";

test("a session's resource is its MCP URL, in one spelling only", () => {
  assert.equal(sessionOfResource(`${O}/agents/${ID}/mcp`, O), ID);
  for (const bad of [`${O}/agents/${ID}/mcp/`, `${O}/agents/${ID}/mcp?x=1`, `${O}/agents/${ID}`, `https://evil.test/agents/${ID}/mcp`, `${O}/agents/as_short/mcp`, `${O}/Agents/${ID}/mcp`]) {
    assert.equal(sessionOfResource(bad, O), undefined, bad);
  }
  assert.equal(sessionOfPath(`/agents/${ID}/mcp`), ID);
  assert.equal(sessionOfPath(`/agents/${ID}/mcp/x`), undefined);
});

test("aliases: slugged from a name, no dots, never the session's own", () => {
  assert.equal(aliasFrom("Q4 Plan"), "q4-plan");
  assert.equal(aliasFrom("Café notes!"), "cafe-notes");
  assert.equal(aliasFrom("session"), "file");
  assert.equal(aliasFrom("..."), "file");
  assert.equal(aliasRefusal("a.b", new Set()), "An alias is 1 to 32 lower-case letters, digits, - and _, with no dots.");
  assert.match(aliasRefusal("wait_for_events", new Set()), /session's own/);
  assert.match(aliasRefusal("aui", new Set(["aui"])), /open in this session already/);
  assert.equal(aliasRefusal("aui", new Set()), "");
  assert.deepEqual(splitTool("aui.step.done"), { alias: "aui", tool: "step.done" });
  assert.equal(splitTool("aui."), undefined);
});

test("a file's event reads as file.event and as <alias>.<event>, its meta untouched", () => {
  const row: LaneRow = { seq: 7, name: "file.event", alias: "aui", event: "task.assigned", data: JSON.stringify({ file: "aui", event: "task.assigned", data: { key: "AUI-1" } }), meta: JSON.stringify({ signature: { sig: "x" } }), at: "2026-12-15T00:00:00.000Z" };
  assert.deepEqual(occurrenceFor("file.event", row, ID), { eventId: `${ID}.7`, name: "file.event", timestamp: row.at, _meta: { signature: { sig: "x" } }, data: { file: "aui", event: "task.assigned", data: { key: "AUI-1" } } });
  assert.deepEqual(occurrenceFor("aui.task.assigned", row, ID)?.data, { key: "AUI-1" });
  assert.equal(occurrenceFor("life.task.assigned", row, ID), undefined);
  assert.equal(occurrenceFor("session.ended", row, ID), undefined);
});

test("cursors are this session's only", () => {
  assert.equal(seqOf(`${ID}.12`, ID), 12);
  assert.equal(seqOf(`as_other.12`, ID), null);
  assert.equal(seqOf(`${ID}.x`, ID), null);
});

test("an MCP answer from JSON or from an SSE stream", () => {
  assert.deepEqual(rpcAnswerOf(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: 1 } }), "application/json", 1), { jsonrpc: "2.0", id: 1, result: { ok: 1 } });
  const sse = `event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":2}}\n\n`;
  assert.deepEqual(rpcAnswerOf(sse, "text/event-stream", 1)?.result, { ok: 2 });
  assert.equal(rpcAnswerOf("nope", "application/json", 1), undefined);
});
