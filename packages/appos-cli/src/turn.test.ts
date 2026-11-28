// `board tasks`' line for a Backlog task (AUI-169): the Backlog is off the board, but a task put back there keeps its
// work going, so its agent reads what holds it: not started, or started and what holds its work now.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DocumentResponse, Task } from "./protocol.js";
import { turn } from "./text.js";

const NOW = Date.parse("2026-11-25T12:00:00.000Z");
const AT = "2026-11-25T08:00:00.000Z";
const doc = {
  members: [{ id: "u_ada", firstName: "Ada" }],
  agents: [{ id: "nom", owner: "u_ada", name: "nom", kind: "named", lastSeenAt: new Date(NOW - 1000).toISOString() }],
} as unknown as DocumentResponse;
const task = (phase: Task["phase"], steps: unknown[] = []) => ({ key: "TEAM-1", title: "Port the importer", description: "", phase, rank: 1, createdAt: AT, claimedBy: "u_ada", agent: "nom", steps }) as unknown as Task;
const step = (type: string, state: string, data: Record<string, unknown>) => ({ id: `s_${type}`, type, state, after: [], createdAt: AT, data });

test("a Backlog task: not started with no step; started, with what holds its work, once it had some", () => {
  assert.equal(turn(task("backlog"), doc, NOW), "not started");
  assert.equal(turn(task("backlog", [step("agent.run", "doing", { brief: "Port it" })]), doc, NOW), "started: agent working");
  assert.equal(turn(task("backlog", [step("user.ask", "open", { question: "Keep the old format?" })]), doc, NOW), "started: needs Ada");
  assert.equal(turn(task("backlog", [step("agent.run", "closed", { brief: "Port it" })]), doc, NOW), "started");
  // In progress reads as before.
  assert.equal(turn(task("in_progress", [step("agent.run", "doing", { brief: "Port it" })]), doc, NOW), "agent working");
});
