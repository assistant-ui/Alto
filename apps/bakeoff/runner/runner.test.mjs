// node --test apps/bakeoff/runner/runner.test.mjs
// The runner's credential never reaches a run's file: every member can read a run's detail. Its copies are replaced in
// all the runner sends, the text, paths and titles alike: the output's entries (text, title, call) and model, the
// files and the paths gone, the trace, and the agent's stderr. Its stream-json and stderr are redacted before a result,
// title or tail is cut, so a token cut short there doesn't slip past.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let m;
let LIMITS;
before(async () => {
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  m = await vite.ssrLoadModule(new URL("./runner.ts", import.meta.url).pathname);
  ({ LIMITS } = await vite.ssrLoadModule(new URL("../backend/src/store.ts", import.meta.url).pathname));
});
after(() => vite?.close());

// Starts with a mark nothing else sends, so even a few of its characters left after a cut show.
const TOKEN = `QZXJ${randomUUID()}`;
const NAME = "[CLAUDE_CODE_OAUTH_TOKEN]";
const leaks = (calls) => JSON.stringify(calls).includes("QZXJ");

/** A run's file that keeps each call it gets. */
const fileOf = () => {
  const calls = [];
  return { calls, call: async (name, args) => (calls.push({ name, args: structuredClone(args) }), {}) };
};
const redact = () => m.redactor({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN });

test("output: an entry's text, title and call, and the model, go redacted", async () => {
  const file = fileOf();
  const out = m.output(file, 1, redact());
  out.model(`claude-${TOKEN}`);
  out.pending.push({ kind: "tool", text: `cat ${TOKEN}`, call: `call-${TOKEN}`, title: `read ${TOKEN}` }, { kind: "result", text: TOKEN, call: `call-${TOKEN}` });
  await out.flush();
  assert.equal(leaks(file.calls), false);
  const [{ name, args }] = file.calls;
  assert.equal(name, "log");
  assert.equal(args.model, `claude-${NAME}`);
  assert.deepEqual(args.entries, [
    { kind: "tool", text: `cat ${NAME}`, call: `call-${NAME}`, title: `read ${NAME}` },
    { kind: "result", text: NAME, call: `call-${NAME}` },
  ]);
});

test("sendFiles: each file's path and text, and each path gone, go redacted; a redacted path keeps its own tag", async () => {
  const file = fileOf();
  const named = { path: `src/${TOKEN}.ts`, size: 1, lines: 1, text: `export const t = "${TOKEN}";` };
  // A file named after what the other one's path redacts to: still a file of its own there.
  const lookalike = { path: `src/${NAME}.ts`, size: 1, lines: 1, text: "" };
  await m.sendFiles(file, 1, [named, lookalike], [`old/${TOKEN}/a.md`], redact());
  assert.equal(leaks(file.calls), false);
  const [gone, sent] = file.calls;
  assert.deepEqual(gone.args.files, []);
  assert.match(gone.args.removed[0], /^old\/\[CLAUDE_CODE_OAUTH_TOKEN\]\/a\.md~[0-9a-f]{12}$/);
  const [a, b] = sent.args.files;
  assert.match(a.path, /^src\/\[CLAUDE_CODE_OAUTH_TOKEN\]\.ts~[0-9a-f]{12}$/);
  assert.equal(a.text, `export const t = "${NAME}";`);
  assert.equal(b.path, lookalike.path);

  // Removed later, the file goes by the same path it was sent as.
  const later = fileOf();
  await m.sendFiles(later, 1, [], [named.path], redact());
  assert.deepEqual(later.calls[0].args.removed, [a.path]);
});

test("sendTrace: each trace file's path and text go redacted", async () => {
  const file = fileOf();
  const traced = {};
  const path = `projects/-work-${TOKEN}/session.jsonl`;
  await m.sendTrace(file, 1, [{ path, from: 0, to: 100, hash: "", text: `{"token":"${TOKEN}"}\n` }], traced, redact());
  assert.equal(leaks(file.calls), false);
  const [{ name, args }] = file.calls;
  assert.equal(name, "add_trace");
  assert.match(args.parts[0].path, /^projects\/-work-\[CLAUDE_CODE_OAUTH_TOKEN\]\/session\.jsonl~[0-9a-f]{12}$/);
  assert.equal(args.parts[0].text, `{"token":"${NAME}"}\n`);
  // What the runner keeps for itself stays under the path it read.
  assert.deepEqual(Object.keys(traced), [path]);
});

test("Claude Code's stream-json: a token where a title or result is cut doesn't survive", async () => {
  const lines = m.agentLines(false, redact());
  const title = `${"t".repeat(LIMITS.title - 10)}${TOKEN}`;
  const result = `${"r".repeat(1_990)}${TOKEN}`;
  const parsed = [
    { type: "system", subtype: "init", model: `claude-${TOKEN}`, claude_code_version: "2" },
    { type: "assistant", message: { content: [{ type: "tool_use", id: `toolu_${TOKEN}`, name: "Bash", input: { command: `echo ${TOKEN}`, description: title } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `toolu_${TOKEN}`, content: result }] } },
  ].map((event) => lines(JSON.stringify(event)));
  assert.equal(parsed[0].model, `claude-${NAME}`);

  const file = fileOf();
  const out = m.output(file, 1, redact());
  out.model(parsed[0].model);
  out.pending.push(...parsed.flatMap((p) => p.entries), ...[lines(`not json ${TOKEN}`)].flatMap((p) => p.entries));
  await out.flush();
  assert.equal(leaks(file.calls), false);
  const entries = file.calls[0].args.entries;
  assert.equal(entries.find((e) => e.kind === "tool").call, `toolu_${NAME}`);
  assert.equal(entries.at(-1).text, `not json ${NAME}`);
});

test("Antigravity's stream-json: its model and what it says go redacted", () => {
  const lines = m.agentLines(true, redact());
  const init = lines(JSON.stringify({ event: "init", init: { model: `gemini-${TOKEN}` } }));
  const said = lines(JSON.stringify({ event: "step_update", step_update: { step_index: 1, step_type: "agent_response", state: "DONE", text_delta: TOKEN } }));
  assert.equal(leaks([init, said]), false);
  assert.equal(init.model, `gemini-${NAME}`);
  assert.deepEqual(said.entries, [{ kind: "text", text: NAME }]);
});

test("stderr: a token across the 4,000-character cut, or across two chunks, leaves no piece of itself", () => {
  const r = redact();
  const half = Math.floor(TOKEN.length / 2);
  const pieceOf = (text) => text.includes(TOKEN.slice(0, half)) || text.includes(TOKEN.slice(half));
  // The cut falls in the token's middle: cut before redacting, its second half would stay.
  const across = `${TOKEN}${"x".repeat(4000 - half)}`;
  assert.equal(pieceOf(across.slice(-4000)), true);
  const kept = m.stderrTail(r, "", across);
  assert.equal(kept.length, 4000);
  assert.equal(pieceOf(kept), false);
  // The token comes in two chunks, the second long enough to push where it starts past the cut.
  let tail = m.stderrTail(r, "", `${"y".repeat(5000)}${TOKEN.slice(0, half)}`);
  tail = m.stderrTail(r, tail, `${TOKEN.slice(half)}${"z".repeat(3990)}`);
  assert.equal(tail.length, 4000);
  assert.equal(pieceOf(tail), false);
});
