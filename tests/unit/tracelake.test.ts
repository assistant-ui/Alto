// Tracelake (apps/tracelake) and its converters (packages/atif): Claude Code and Antigravity logs to ATIF v2.0, on
// hand-written fixtures; and the tracelake CLI's importer against the LiveWorker as appOS reaches it (cloud/runtime.ts),
// with blob storage: only new bytes go, a rerun sends nothing, an interrupted run resumes, a rewritten file goes again
// whole, a stale view of the file recovers, and a full file stops the run with the newest sessions in.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { zstdCompressSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { decompress } from "fzstd";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { Action, AtifTrajectoriesDocument } from "atif-ui/atif";
import { RFC, NAMESPACE, emptySummary, usageOf } from "../../packages/atif/src/index";
import { claudeCode } from "../../packages/atif/src/claude-code";
import { antigravity } from "../../packages/atif/src/antigravity";
import { BlobError, Blobs, memoryBlobObjects, type BlobExec } from "../../cloud/blobs";
import { backendModules } from "../../cloud/runtime";
import type { Commands, State } from "../../apps/tracelake/backend/src/host";
import type { Part } from "../../apps/tracelake/backend/src/store";
import { find, importAll, remoteOver, type Remote } from "../../apps/tracelake/cli/tracelake";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

const repo = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "tracelake-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// ---- Fixtures: a Claude Code session, written by hand -------------------------------------------------------------

const S = "11111111-2222-3333-4444-555555555555";
const P = "-Users-test-proj";
const T = (s: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, s)).toISOString();
const jsonl = (lines: unknown[]) => `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;
const usage = (output: number) => ({ input_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: output });
const at = (uuid: string, parentUuid: string | null, s: number) => ({ uuid, parentUuid, timestamp: T(s), sessionId: S, cwd: "/Users/test/proj", version: "2.0.0", gitBranch: "main" });
const user = (uuid: string, parent: string | null, s: number, content: unknown, extra: object = {}) => ({ type: "user", ...at(uuid, parent, s), message: { role: "user", content }, ...extra });
const assistant = (uuid: string, parent: string, s: number, id: string, content: unknown[], output: number, extra: { stop?: string; requestRef?: string } = {}) => ({
  type: "assistant",
  ...at(uuid, parent, s),
  ...(extra.requestRef && { requestRef: extra.requestRef }),
  message: { id, role: "assistant", model: "claude-test-1", content, usage: usage(output), stop_reason: extra.stop ?? null },
});

/** A session: one API message split over four lines (each repeating its usage, the last one final), two parallel tool
 * calls (one output persisted to tool-results/, one failing), a rewound reply, a compaction whose logical parent
 * isn't in the file, and a sub-agent. */
function claudeSession(): Map<string, string> {
  const main = jsonl([
    user("u1", null, 0, "Fix the bug"),
    { type: "api-request", id: "req1", timestamp: T(1) },
    assistant("a1", "u1", 3, "msg1", [{ type: "thinking", thinking: "Where is it?", signature: "sig" }], 20, { requestRef: "req1" }),
    assistant("a2", "a1", 4, "msg1", [{ type: "text", text: "Looking." }], 20, { requestRef: "req1" }),
    assistant("a3", "a2", 5, "msg1", [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls -la" } }], 30, { requestRef: "req1" }),
    assistant("a4", "a3", 5, "msg1", [{ type: "tool_use", id: "t2", name: "Read", input: { file_path: "/Users/test/proj/missing.ts" } }], 30, { requestRef: "req1", stop: "tool_use" }),
    user("r1", "a4", 7, [{ type: "tool_result", tool_use_id: "t1", content: "<persisted-output>\nOutput too large. Full output saved to: /Users/test/.claude/projects/x/tool-results/b1.txt\n</persisted-output>" }], {
      toolUseResult: { persistedOutputPath: `/Users/test/.claude/projects/${P}/${S}/tool-results/b1.txt` },
    }),
    user("r2", "r1", 8, [{ type: "tool_result", tool_use_id: "t2", content: "File does not exist.", is_error: true }]),
    assistant("x1", "r2", 9, "msgX", [{ type: "text", text: "A reply that was rewound." }], 7, { stop: "end_turn" }),
    assistant("a5", "r2", 10, "msg2", [{ type: "text", text: "Fixed." }], 40, { stop: "end_turn" }),
    { type: "system", subtype: "compact_boundary", ...at("c1", null, 20), logicalParentUuid: "not-in-the-file", compactMetadata: { trigger: "auto", preTokens: 5000 } },
    user("s1", "c1", 20, "Summary of what came before.", { isCompactSummary: true }),
    user("u3", "s1", 21, "Now look around"),
    assistant("a6", "u3", 22, "msg3", [{ type: "tool_use", id: "t3", name: "Agent", input: { subagent_type: "Explore", description: "Look around", prompt: "Look around the repo" } }], 50, { stop: "tool_use" }),
    user("r3", "a6", 30, [{ type: "tool_result", tool_use_id: "t3", content: [{ type: "text", text: "Found it." }] }], { toolUseResult: { agentId: "abc123" } }),
    { type: "ai-title", aiTitle: "An AI title", sessionId: S },
    { type: "custom-title", customTitle: "Bug fix", sessionId: S },
    { type: "cost-state", totalCostUSD: 0.42, sessionId: S },
  ]);
  const sub = jsonl([
    { type: "user", ...at("su1", null, 23), isSidechain: true, agentId: "abc123", message: { role: "user", content: "Look around the repo" } },
    { type: "assistant", ...at("sa1", "su1", 25), isSidechain: true, agentId: "abc123", message: { id: "smsg1", role: "assistant", model: "claude-small-1", content: [{ type: "text", text: "Found it." }], usage: usage(9), stop_reason: "end_turn" } },
  ]);
  return new Map([
    [`${P}/${S}.jsonl`, main],
    [`${P}/${S}/tool-results/b1.txt`, "THE WHOLE OUTPUT"],
    [`${P}/${S}/subagents/agent-abc123.jsonl`, sub],
    [`${P}/${S}/subagents/agent-abc123.meta.json`, JSON.stringify({ agentType: "Explore", description: "Look around", toolUseId: "t3" })],
  ]);
}

const actionsOf = (doc: AtifTrajectoriesDocument, id: string) => new Map(doc.trajectories.find((t) => t.trajectory_id === id)!.steps.flatMap((s) => s.actions ?? []).map((a) => [a.action_id, a] as [string, Action]));

describe("Claude Code to ATIF", () => {
  const doc = claudeCode.convert(claudeSession());
  const main = doc.trajectories.find((t) => t.trajectory_id === S)!;
  const sub = doc.trajectories.find((t) => t.trajectory_id === "abc123")!;

  it("names the draft revision and the converter", () => {
    expect(doc.meta.schema_version).toBe("ATIF-v2.0");
    expect(doc.meta.extensions?.[NAMESPACE]).toEqual({ converter: "claude-code@1", atif_rfc: { ...RFC } });
  });

  it("stamps the draft revision atif-ui's types follow, so a sync that moves the draft can't leave it behind", () => {
    const types = readFileSync(join(repo, "packages/atif-ui/src/atif-ui/atif.ts"), "utf8");
    expect(types).toMatch(/RFC 0004 at revision [0-9a-f]{40}/);
    expect(types).toContain(`RFC 0004 at revision ${RFC.revision}`);
  });

  it("folds a message's lines into one step, keeps the current branch, and bridges a compaction to what came before", () => {
    expect(main.steps.map((s) => s.source)).toEqual(["user", "agent", "agent", "system", "user", "agent"]);
    const [, first, second, compaction] = main.steps;
    expect(first!.content!.map((c) => c.type)).toEqual(["reasoning", "text", "action", "action"]);
    expect(first!.content![0]!.reasoning).toEqual({ text: "Where is it?", signature: "sig" });
    expect(first!.stop_reason).toBe("tools");
    expect(second!.content).toEqual([{ type: "text", text: "Fixed." }]);
    expect(JSON.stringify(main)).not.toContain("rewound");
    expect(compaction!.compaction).toEqual({ trigger: "limit", boundary: "replace", tokens_before: 5000, summary: "Summary of what came before." });
  });

  it("counts a split message's usage once, input inclusive of the cache", () => {
    expect(main.steps[1]!.metrics).toMatchObject({ input_tokens: 115, output_tokens: 30, cache_read_tokens: 100, cache_write_tokens: 5, response_id: "msg1" });
    expect(main.trajectory.final_metrics).toMatchObject({ total_input_tokens: 345, total_output_tokens: 120, total_steps: 6, total_cost_usd: 0.42, cost_source: "reported" });
  });

  it("times the model call from its API request, and each tool call from its use to its result", () => {
    const step = main.steps[1]!;
    expect(step.start_time).toBe(T(1));
    expect(step.end_time).toBe(T(8));
    expect(step.metrics!.duration_ms).toBe(4000);
    const a = actionsOf(doc, S);
    expect([a.get("t1")!.start_time, a.get("t1")!.end_time]).toEqual([T(5), T(7)]);
  });

  it("puts each tool result on its call, a persisted output whole from tool-results/", () => {
    const a = actionsOf(doc, S);
    expect(a.get("t1")).toMatchObject({ name: "Bash", executor: "environment", canonical: { type: "shell_command", shell_command: { command: "ls -la", cwd: "/Users/test/proj" } }, output: [{ type: "text", text: "THE WHOLE OUTPUT" }] });
    expect(a.get("t1")!.extensions?.[NAMESPACE]).toEqual({ persisted_output: "tool-results/b1.txt" });
    expect(a.get("t2")).toMatchObject({ errored: true, error: { message: "File does not exist." }, canonical: { file_read: { path: "/Users/test/proj/missing.ts" } } });
  });

  it("makes a sub-agent its own trajectory, under the action that started it", () => {
    expect(actionsOf(doc, S).get("t3")!.canonical).toEqual({ type: "subagent", subagent: { agent_name: "Explore", prompt: "Look around the repo", trajectory_id: "abc123" } });
    expect(sub.trajectory).toMatchObject({ parent_trajectory_id: S, parent_reason: "subagent", parent_action_id: "t3", parent_step_id: 6, trajectory_depth: 1, title: "Look around", agent: { role: "Explore", model: { name: "claude-small-1" } } });
    expect(main.trajectory.child_trajectory_ids).toEqual(["abc123"]);
    expect(doc.sessions![0]!.session).toMatchObject({ title: "Bug fix", final_metrics: { total_output_tokens: 129, total_cost_usd: 0.42 } });
  });

  it("counts the lines a file write adds and deletes: a Write's whole text, an edit's less what it keeps at either end", () => {
    const edits = jsonl([
      user("u1", null, 0, "Edit"),
      assistant("a1", "u1", 1, "m1", [
        { type: "tool_use", id: "w", name: "Write", input: { file_path: "/p/a.ts", content: "one\ntwo\nthree\n" } },
        { type: "tool_use", id: "e", name: "Edit", input: { file_path: "/p/a.ts", old_string: "one\ntwo\nthree", new_string: "one\n2\n2b\nthree" } },
        { type: "tool_use", id: "m", name: "MultiEdit", input: { file_path: "/p/a.ts", edits: [{ old_string: "a", new_string: "b" }, { old_string: "x\ny", new_string: "" }] } },
      ], 5, { stop: "tool_use" }),
    ]);
    const a = actionsOf(claudeCode.convert(new Map([[`${P}/${S}.jsonl`, edits]])), S);
    const counts = (id: string) => [a.get(id)!.canonical!.file_write!.lines_added, a.get(id)!.canonical!.file_write!.lines_deleted];
    expect([counts("w"), counts("e"), counts("m")]).toEqual([[3, 0], [2, 1], [1, 3]]);
  });

  it("titles the session, names its model once, and says where each step came from in the raw file", () => {
    expect(main.trajectory).toMatchObject({ title: "Bug fix", agent: { name: "claude-code", version: "2.0.0", model: { name: "claude-test-1", provider: "anthropic" } }, environments: [{ cwd: "/Users/test/proj", vcs: { system: "git", branch: "main" } }] });
    expect(main.steps.every((s) => !s.model)).toBe(true);
    expect(main.steps[1]!.extensions?.[NAMESPACE]).toEqual({ lines: [3, 8] });
  });

  it("makes what Claude Code writes in the person's place a system step: a background task's notification, a channel's message", () => {
    const log = jsonl([
      user("u1", null, 0, "Fix the bug", { promptSource: "typed", origin: { kind: "human" } }),
      user("n1", "u1", 1, "<task-notification>\n<task-id>abc</task-id>\n</task-notification>", { promptSource: "system", origin: { kind: "task-notification" } }),
      user("c1", "n1", 2, "<channel>a board event</channel>", { promptSource: "system", origin: { kind: "channel" }, isMeta: true }),
      user("q1", "c1", 3, "And the docs", { promptSource: "queued", origin: { kind: "human" } }),
    ]);
    const steps = claudeCode.convert(new Map([[`${P}/${S}.jsonl`, log]])).trajectories[0]!.steps;
    expect(steps.map((s) => s.source)).toEqual(["user", "system", "system", "user"]);
  });

  it("converts what it is given: a sub-agent alone, or a session without its sub-agent's log", () => {
    const files = claudeSession();
    const alone = claudeCode.convert(new Map([...files].filter(([p]) => p.includes("/subagents/"))));
    expect(alone.trajectories.map((t) => t.trajectory_id)).toEqual(["abc123"]);
    const mainOnly = claudeCode.convert(new Map([...files].filter(([p]) => !p.includes("/subagents/"))));
    expect(mainOnly.trajectories.map((t) => t.trajectory_id)).toEqual([S]);
    expect(actionsOf(mainOnly, S).get("t3")!.canonical!.subagent!.trajectory_id).toBe("abc123");
  });

  it("summarizes a log line by line, a split message counted once, the custom title over the AI one", () => {
    const s = emptySummary();
    for (const line of claudeSession().get(`${P}/${S}.jsonl`)!.split("\n")) claudeCode.summarize(s, line);
    // msg1 (30 out), the rewound msgX (7), msg2 (40), msg3 (50): a summary counts every message the log holds.
    expect(usageOf(s)).toEqual({ input: 4 * 115, output: 127, cacheRead: 400, cacheWrite: 20 });
    expect(s).toMatchObject({ title: "Bug fix", titleFrom: "custom", cwd: "/Users/test/proj", first: T(0), last: T(30) });
  });

  it("knows a session's files by their paths", () => {
    expect(claudeCode.roleOf(`${P}/${S}.jsonl`)).toEqual({ session: S, role: "main", log: true });
    expect(claudeCode.roleOf(`${P}/${S}/subagents/workflows/wf_1/agent-x.jsonl`)).toEqual({ session: S, role: "part", log: true });
    expect(claudeCode.roleOf(`${P}/${S}/tool-results/b1.txt`)).toEqual({ session: S, role: "part", log: false });
    expect(claudeCode.roleOf(`${P}/notes.jsonl`)).toBeUndefined();
    expect(claudeCode.roleOf(`${P}/../${S}.jsonl`)).toBeUndefined();
  });
});

// ---- Fixtures: an Antigravity conversation, written by hand -------------------------------------------------------

const C = "99999999-8888-7777-6666-555555555555";
const LOG = `brain/${C}/.system_generated/logs/transcript_full.jsonl`;
function agySession(): Map<string, string> {
  const line = (step_index: number, source: string, type: string, s: number, content: string, extra: object = {}) => ({ step_index, source, type, status: "DONE", created_at: T(s), content, ...extra });
  return new Map([
    [
      LOG,
      jsonl([
        line(0, "USER_EXPLICIT", "USER_INPUT", 0, "List the files"),
        line(1, "SYSTEM", "SYSTEM_MESSAGE", 1, "A reminder"),
        line(2, "MODEL", "PLANNER_RESPONSE", 2, "Listing.", { model: "gemini-test", input_tokens: 1000, cache_read_tokens: 800, output_tokens: 20, tool_calls: [{ name: "run_command", args: { CommandLine: "ls" } }] }),
        line(3, "MODEL", "GENERIC", 4, "a.txt (preview)"),
        line(4, "MODEL", "PLANNER_RESPONSE", 5, "Two files.", { model: "gemini-test", input_tokens: 1100, output_tokens: 5 }),
      ]),
    ],
    [`brain/${C}/.system_generated/steps/3/output.txt`, "a.txt\nb.txt\n"],
  ]);
}

describe("Antigravity to ATIF", () => {
  it("makes user, system and agent steps, a run's output its action's", () => {
    const doc = antigravity.convert(agySession());
    const t = doc.trajectories[0]!;
    expect(t.steps.map((s) => s.source)).toEqual(["user", "system", "agent", "agent"]);
    expect(t.steps[2]!.actions![0]).toMatchObject({ action_id: "2.0", name: "run_command", canonical: { shell_command: { command: "ls" } }, output: [{ type: "text", text: "a.txt\nb.txt\n" }], start_time: T(2), end_time: T(4) });
    expect(t.trajectory.final_metrics).toMatchObject({ total_input_tokens: 2100, total_output_tokens: 25, total_cache_read_tokens: 800 });
    expect(t.trajectory.agent).toEqual({ name: "antigravity-cli", model: { name: "gemini-test", provider: "google" } });
    expect(antigravity.roleOf(`conversations/${C}.db`)).toEqual({ session: C, role: "part", log: false });
  });
});

// ---- The LiveWorker, with blob storage, and the importer ----------------------------------------------------------

const source = `export { Tracelake } from ${JSON.stringify(join(repo, "apps/tracelake/backend/src/index.ts"))};`;
const modules = join(dir, "modules");
mkdirSync(modules);
for (const [name, mod] of Object.entries(backendModules(source, ["Tracelake"]))) writeFileSync(join(modules, name), mod.js);
type Bare = typeof import("../../apps/tracelake/backend/src/index").Tracelake;
const { Tracelake } = (await import(/* @vite-ignore */ pathToFileURL(join(modules, "appos.js")).href)) as { Tracelake: Bare };
type File = InstanceType<Bare>;

function sqlite(): BlobExec {
  const db = new DatabaseSync(":memory:");
  return (query, ...params) => {
    const st = db.prepare(query);
    if (/^\s*SELECT/i.test(query)) return st.all(...params) as Record<string, unknown>[];
    st.run(...params);
    return [];
  };
}

const SHELL = "https://appos.example";
const OWNER = { "x-appos-user": "simon", "x-appos-roles": "owner" };

/** A Tracelake file as the cloud runs it, its blobs as the cloud keeps them; `cap` stands in for the 1 GB limit. */
function tracelake(cap = Number.POSITIVE_INFINITY) {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
  const blobs = new Blobs({ exec: sqlite(), objects: memoryBlobObjects() });
  // The cloud's supervisor throws a BlobError across RPC as "<code>: <message>" (cloud/worker.ts).
  const rpc = async <T,>(f: () => Promise<T> | T): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof BlobError) throw new Error(`${e.code}: ${e.message}`);
      throw e;
    }
  };
  const platform = {
    blobPut: (key: string, buf: ArrayBuffer, options: { append?: boolean; type?: string }) =>
      rpc(() => {
        const others = blobs.list().filter((b) => b.key !== key).reduce((n, b) => n + b.size, 0);
        const own = options.append ? (blobs.head(key)?.size ?? 0) : 0;
        if (others + own + buf.byteLength > cap) throw new BlobError("full", "This file's attachments are over the test's cap.");
        return blobs.put(key, new Uint8Array(buf), options);
      }),
    blobHead: (key: string) => blobs.head(key),
    blobPart: async (key: string, n: number) => (await blobs.part(key, n))?.slice().buffer ?? null,
    blobDelete: (key: string) => rpc(() => blobs.delete(key)),
    blobList: () => blobs.list(),
  };
  const file = new Tracelake({ storage: { sql } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:tracelake", owner: "simon", version: "1", instance: { className: "Tracelake", name: "t1", owner: "simon" }, origins: [SHELL] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach(platform, info);
  const call = (path: string, init: RequestInit = {}, headers: Record<string, string> = OWNER) => file.fetch(new Request(`https://actor.local${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), ...headers } }));
  return { file, blobs, call, remote: remoteOver((path, init) => call(path, init)) };
}

/** A Claude Code store on disk: the fixture session's files under projects/. */
function claudeStore(): { root: string; write(path: string, text: string): void; append(path: string, text: string): void } {
  const root = mkdtempSync(join(dir, "projects-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of claudeSession()) write(path, text);
  return { root, write, append: (path, text) => appendFileSync(join(root, path), text) };
}

const filesOf = (root: string) => find({ agent: "claude-code", root });
const MACHINE = "mini";

/** What the Tracelake file holds of a file, decompressed, as the page reads it. */
async function held(t: ReturnType<typeof tracelake>, session: string, path: string): Promise<string | undefined> {
  const q = new URLSearchParams({ machine: MACHINE, agent: "claude-code", session });
  const { files } = (await (await t.call(`/api/session?${q}`)).json()) as { files: Part[] };
  const part = files.find((f) => f.path === path);
  if (!part) return undefined;
  const res = await t.call(`/api/raw/${part.key}`);
  return new TextDecoder().decode(decompress(new Uint8Array(await res.arrayBuffer())));
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

describe("tracelake import", () => {
  it("sends every file once, byte for byte; a second run sends nothing", async () => {
    const t = tracelake();
    const store = claudeStore();
    const first = await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(first).toMatchObject({ sessions: 1, files: 4, changed: 4, frames: 4 });
    for (const [path, text] of claudeSession()) expect(await held(t, S, path)).toBe(text);
    const again = await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(again).toMatchObject({ sessions: 1, files: 4, changed: 0, frames: 0, sent: 0 });
  });

  it("lists the session live, its usage summed from its logs", async () => {
    const t = tracelake();
    const client = new StatewireClient<State | undefined, Commands>({ transport: StatewireHttp({ url: "https://actor.local/sw", headers: { ...OWNER, origin: SHELL }, fetch: (url, init) => t.file.fetch(new Request(url, init)) }) });
    cleanups.push(() => client.dispose());
    const store = claudeStore();
    await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    let state: State | undefined;
    for (let i = 0; i < 200 && !state?.sessions.length; i++) {
      await new Promise((r) => setTimeout(r, 10));
      state = client.state;
    }
    expect(state!.sessions).toHaveLength(1);
    // The main log's four messages (the rewound one too) and the sub-agent's one.
    expect(state!.sessions[0]).toMatchObject({ machine: MACHINE, agent: "claude-code", session: S, title: "Bug fix", cwd: "/Users/test/proj", model: "claude-test-1", output: 136, input: 5 * 115, files: 4, first: T(0), last: T(30) });
    expect(state!.blobs).toBe(4);
  });

  it("sends only what was appended, and a line the agent is still writing only once it ends", async () => {
    const t = tracelake();
    const store = claudeStore();
    const path = `${P}/${S}.jsonl`;
    await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    const more = JSON.stringify(user("u9", "r3", 40, "And one more thing"));
    store.append(path, `${more}\n${more.slice(0, 20)}`);
    const partial = await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(partial).toMatchObject({ changed: 1, frames: 1, raw: more.length + 1 });
    expect(await held(t, S, path)).toBe(`${claudeSession().get(path)}${more}\n`);
    store.append(path, `${more.slice(20)}\n`);
    await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(await held(t, S, path)).toBe(readFileSync(join(store.root, path), "utf8"));
  });

  it("resumes a run that stopped partway", async () => {
    const t = tracelake();
    const store = claudeStore();
    let calls = 0;
    const flaky: Remote = { held: (m) => t.remote.held(m), append: (...a) => (++calls === 3 ? Promise.reject(new Error("network gone")) : t.remote.append(...a)) };
    await expect(importAll(flaky, filesOf(store.root), { machine: MACHINE })).rejects.toThrow("network gone");
    const rest = await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(rest.changed).toBe(2);
    for (const [path, text] of claudeSession()) expect(await held(t, S, path)).toBe(text);
  });

  it("sends a file rewritten in place again whole", async () => {
    const t = tracelake();
    const store = claudeStore();
    const path = `${P}/${S}/subagents/agent-abc123.meta.json`;
    await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    const rewritten = JSON.stringify({ agentType: "Plan", description: "Something else entirely", toolUseId: "t3" });
    store.write(path, rewritten);
    const run = await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(run).toMatchObject({ changed: 1, raw: rewritten.length });
    expect(await held(t, S, path)).toBe(rewritten);
  });

  it("recovers from a stale view of what the file holds (another run got there first)", async () => {
    const t = tracelake();
    const store = claudeStore();
    const path = `${P}/${S}.jsonl`;
    await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    const stale = await t.remote.held(MACHINE);
    store.append(path, `${JSON.stringify(user("u9", "r3", 40, "More"))}\n`);
    await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    store.append(path, `${JSON.stringify(user("u10", "u9", 41, "Even more"))}\n`);
    let first = true;
    const behind: Remote = { held: (m) => (first ? ((first = false), Promise.resolve(stale)) : t.remote.held(m)), append: (...a) => t.remote.append(...a) };
    await importAll(behind, filesOf(store.root), { machine: MACHINE });
    expect(await held(t, S, path)).toBe(readFileSync(join(store.root, path), "utf8"));
  });

  it("refuses an append at any offset but the end of what it holds", async () => {
    const t = tracelake();
    const store = claudeStore();
    await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    const file = filesOf(store.root).find((f) => f.main)!;
    const answer = await t.remote.append(MACHINE, file, 5, zstdCompressSync(Buffer.from("x\n")));
    expect(answer).toEqual({ offset: file.size });
  });

  it("cuts a line too big for one request across frames, and keeps summarizing after it", async () => {
    const t = tracelake();
    const store = claudeStore();
    const path = `${P}/${S}.jsonl`;
    const image = randomBytes(1_500_000).toString("base64"); // 2 MB that doesn't compress, as a screenshot doesn't
    const big = JSON.stringify(user("u9", "r3", 40, [{ type: "image", source: { type: "base64", media_type: "image/png", data: image } }]));
    const after = JSON.stringify(assistant("a9", "u9", 41, "msg9", [{ type: "text", text: "A screenshot." }], 11, { stop: "end_turn" }));
    store.append(path, `${big}\n${after}\n`);
    const run = await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(run.frames).toBeGreaterThan(4);
    expect(await held(t, S, path)).toBe(readFileSync(join(store.root, path), "utf8"));
    const doc = claudeCode.convert(new Map([[path, (await held(t, S, path))!]]));
    expect(doc.trajectories[0]!.steps.at(-1)!.content).toEqual([{ type: "text", text: "A screenshot." }]);
  });

  it("stops at a full file with the newest sessions in, and says so", async () => {
    const store = claudeStore();
    // An older second session, so newest-first has an order to keep.
    const OLD = "22222222-2222-3333-4444-555555555555";
    store.write(`${P}/${OLD}.jsonl`, jsonl([user("o1", null, 0, "An older session".repeat(200))]));
    const old = join(store.root, `${P}/${OLD}.jsonl`);
    utimesSync(old, new Date("2026-11-01"), new Date("2026-11-01"));
    const fresh = tracelake();
    await importAll(fresh.remote, filesOf(store.root), { machine: MACHINE });
    const needed = (await fresh.remote.held(MACHINE)).stored;
    const t = tracelake(needed - 50);
    const run = await importAll(t.remote, filesOf(store.root), { machine: MACHINE });
    expect(run.full).toMatch(/full/);
    // What didn't fit: the older session, and what of the newest one didn't go.
    expect(run.left).toBeGreaterThan(0);
    for (const [path, text] of claudeSession()) expect(await held(t, S, path)).toBe(text);
    expect((await t.remote.held(MACHINE)).files.some((f) => f.path.includes(OLD))).toBe(false);
  });

  it("lets only the file's owner and editors import, and only people on it read", async () => {
    const t = tracelake();
    const store = claudeStore();
    const file = filesOf(store.root).find((f) => f.main)!;
    const viewer = { "x-appos-user": "ana", "x-appos-roles": "viewer" };
    const frame = zstdCompressSync(Buffer.from("{}\n"));
    const q = new URLSearchParams({ machine: MACHINE, agent: "claude-code", path: file.path, offset: "0" });
    expect((await t.call(`/api/append?${q}`, { method: "POST", body: frame }, viewer)).status).toBe(403);
    expect((await t.call(`/api/files?machine=${MACHINE}`, {}, viewer)).status).toBe(200);
    expect((await t.call(`/api/files?machine=${MACHINE}`, {}, {})).status).toBe(403);
    const bad = new URLSearchParams({ machine: MACHINE, agent: "claude-code", path: "../etc/passwd", offset: "0" });
    expect((await t.call(`/api/append?${bad}`, { method: "POST", body: frame })).status).toBe(400);
  });
});
