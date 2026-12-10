// Bakeoff (apps/bakeoff): the page queues a run, a runner hears `queued` over MCP, claims it, reports the agent's
// output and the repository's files, and finishes it; the page has the row at once and, once it opens the run, its
// output and files as a keyed document that follows the runner's reports. Through the LiveWorker's fetch() as appOS
// reaches it (cloud/runtime.ts hands /mcp to onMcp with who calls).
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { backendModules } from "../../cloud/runtime";
import type { Commands, State } from "../../apps/bakeoff/backend/src/host";
import type { Detail, File as RunFile, Run } from "../../apps/bakeoff/backend/src/store";
import { Bakeoff as RunnerFile, Refused, antigravityParser, antigravitySecrets, copyRuns, entriesOf, redactor, sendFiles, sendLog, sendTrace, type Built, type Traced } from "../../apps/bakeoff/runner/runner";
import { kitFiles } from "../../apps/bakeoff/runner/kit";
import { baseOfQuery, compare, defaultBase, totals } from "../../apps/bakeoff/src/compare";
import { traceDocument } from "../../apps/bakeoff/src/trace";
import { atifActionKey, atifLineage } from "../../packages/atif-ui/src/atif-ui/atif";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const repo = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "bakeoff-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const source = `export { Bakeoff } from ${JSON.stringify(join(repo, "apps/bakeoff/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Bakeoff"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../apps/bakeoff/backend/src/index").Bakeoff;
const { Bakeoff } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Bakeoff: Bare };
type File = InstanceType<Bare>;

const SHELL = "https://appos.example";
/** A host's blob storage, in memory: each blob its parts. */
function memoryBlobs() {
  const blobs = new Map<string, Uint8Array[]>();
  const info = (key: string) => {
    const parts = blobs.get(key);
    return parts && { key, size: parts.reduce((n, p) => n + p.length, 0), type: "application/octet-stream", parts: parts.length, at: 0 };
  };
  return {
    blobs,
    async blobPut(key: string, bytes: ArrayBuffer, options: { append?: boolean }) {
      blobs.set(key, [...(options.append ? (blobs.get(key) ?? []) : []), new Uint8Array(bytes)]);
      return info(key);
    },
    blobHead: async (key: string) => info(key) ?? null,
    blobPart: async (key: string, n: number) => blobs.get(key)?.[n]?.slice().buffer ?? null,
  };
}

function bakeoff(db = new DatabaseSync(":memory:"), platform: object = {}): File {
  const sql = { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
  const file = new Bakeoff({ storage: { sql } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:bakeoff", owner: "simon", version: "1", instance: { className: "Bakeoff", name: "b1", owner: "simon" }, origins: [SHELL] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach(platform, info);
  return file;
}

const PAGE = { "x-appos-user": "simon", "x-appos-roles": "owner", origin: SHELL };
const agentOf = (user: string, role: string) => ({ "x-appos-user": user, "x-appos-roles": role, "x-appos-via": "cli" });

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function page(file: File) {
  const client = new StatewireClient<State | undefined, Commands>({ transport: StatewireHttp({ url: "https://actor.local/sw", headers: PAGE, fetch: (url, init) => file.fetch(new Request(url, init)) }) });
  cleanups.push(() => client.dispose());
  return client;
}

async function agent(file: File, headers: Record<string, string>) {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://actor.local/mcp"), { fetch: (url, init) => file.fetch(new Request(url, init)), requestInit: { headers } }));
  cleanups.push(() => client.close());
  return client;
}

type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
const ok = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await call(client, name, args);
  expect(r.isError, r.content[0]?.text).toBeFalsy();
  return r.structuredContent;
};

/** The run's Detail document, once the page has it and it holds. */
async function detail(p: StatewireClient<State | undefined, Commands>, id: number, holds: (d: Detail) => boolean): Promise<Detail> {
  for (let i = 0; i < 200; i++) {
    const d = p.documents?.get("default", [String(id)]) as Detail | undefined;
    if (d && holds(d)) return d;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`run ${id}'s document never held: ${JSON.stringify(p.documents?.get("default", [String(id)]))}`);
}

describe("Bakeoff", () => {
  it("queues a run on the page, a runner takes it, and the page follows its output and files", async () => {
    const file = bakeoff();
    const p = page(file);
    await p.until((s) => Array.isArray(s.runs));
    const runner = await agent(file, agentOf("simon", "owner"));
    const waiting = ok(runner, "wait_for_events", { names: ["queued"] });
    await new Promise((r) => setTimeout(r, 20));

    const { id } = await p.commands.start("Build me a tic-tac-toe game");
    expect((await waiting).events.map((e: { name: string; data: { id: number } }) => [e.name, e.data.id])).toEqual([["queued", id]]);
    expect((await p.until((s) => s.runs.length === 1)).runs[0]).toMatchObject({ id, status: "queued", agent: "claude-code", model: "opus", effort: "medium", prompt: "Build me a tic-tac-toe game" });

    const { run } = await ok(runner, "claim", { runner: "mini", agents: ["claude-code"] });
    expect(run).toMatchObject({ id, status: "running", runner: "mini" });
    expect((await ok(runner, "claim", { runner: "another", agents: ["claude-code"] })).run).toBeNull();
    await p.until((s) => s.runs[0]!.status === "running");

    await p.commands.open(id);
    // The agent says which model it runs on.
    await ok(runner, "log", { id, entries: [{ kind: "note", text: "Claude Code 2.1.0, claude-opus-5" }], model: "claude-opus-5" });
    expect((await p.until((s) => s.runs[0]!.model === "claude-opus-5")).runs[0]!.model).toBe("claude-opus-5");
    await ok(runner, "log", { id, entries: [{ kind: "text", text: "I'll build it." }, { kind: "tool", text: "Write index.html", call: "t1", title: "Writes the page" }] });
    expect((await detail(p, id, (d) => d.log.length === 3)).log.map((e) => e.text).slice(1)).toEqual(["I'll build it.", "Write index.html"]);
    expect((await detail(p, id, (d) => d.log.length === 3)).log[2]!.title).toBe("Writes the page");
    await ok(runner, "log", { id, entries: [{ kind: "result", text: "Permission denied", call: "t1", error: true }] });
    expect((await detail(p, id, (d) => d.log.length === 4)).log.slice(2).map(({ kind, call, error }) => ({ kind, call, error }))).toEqual([
      { kind: "tool", call: "t1", error: undefined },
      { kind: "result", call: "t1", error: true },
    ]);

    await ok(runner, "add_files", { id, files: [{ path: "index.html", size: 12, lines: 1, text: "<h1>Hi</h1>\n" }] });
    await ok(runner, "add_files", { id, files: [{ path: "logo.png", size: 900, lines: 0, skipped: "binary" }] });
    const done = await ok(runner, "finish", { id, status: "done", commits: [{ sha: "a1b2c3d", subject: "Tic-tac-toe", by: "agent" }] });
    expect(done).toMatchObject({ id, status: "done", files: 2, lines: 1 });
    const d = await detail(p, id, (d) => d.commits.length === 1);
    expect(d.files.map((f) => [f.path, f.text ?? f.skipped])).toEqual([
      ["index.html", "<h1>Hi</h1>\n"],
      ["logo.png", "binary"],
    ]);
    expect((await p.until((s) => s.runs[0]!.status === "done")).runs[0]).toMatchObject({ files: 2, lines: 1 });

    // An agent reads the same.
    const got = await ok(runner, "get", { id });
    expect([got.run.status, got.log.length, got.files.length, got.commits[0].sha]).toEqual(["done", 4, 2, "a1b2c3d"]);
    // A finished run takes no more reports.
    expect((await call(runner, "log", { id, entries: [{ kind: "note", text: "late" }] })).isError).toBe(true);
  });

  it("takes the files so far while a run goes, replacing and removing them as the runner says, within the limits", async () => {
    const file = bakeoff();
    const p = page(file);
    await p.until((s) => Array.isArray(s.runs));
    const runner = await agent(file, agentOf("simon", "owner"));
    const { id } = await ok(runner, "start", { prompt: "Snake" });
    await ok(runner, "claim", { runner: "mini", agents: ["claude-code"] });
    await p.commands.open(id);
    await ok(runner, "add_files", { id, files: [{ path: "a.js", size: 2, lines: 1, text: "1\n" }, { path: "draft.js", size: 2, lines: 1, text: "x\n" }] });
    expect((await detail(p, id, (d) => d.files.length === 2)).files.map((f) => f.path)).toEqual(["a.js", "draft.js"]);
    await ok(runner, "add_files", { id, files: [{ path: "a.js", size: 4, lines: 2, text: "1\n2\n" }], removed: ["draft.js"] });
    expect((await detail(p, id, (d) => d.files.length === 1)).files).toEqual([{ path: "a.js", size: 4, lines: 2, text: "1\n2\n" }]);
    expect((await call(runner, "add_files", { id, files: [], removed: ["../x"] })).isError).toBe(true);
    // A replaced file counts once against the run's limit.
    const many = Array.from({ length: 1999 }, (_, i) => ({ path: `f${i}`, size: 0, lines: 0, text: "" }));
    await ok(runner, "add_files", { id, files: many });
    await ok(runner, "add_files", { id, files: [{ path: "a.js", size: 1, lines: 1, text: "3" }] });
    expect((await call(runner, "add_files", { id, files: [{ path: "one-more", size: 0, lines: 0, text: "" }] })).content[0]!.text).toContain("at most 2000 files");
    const done = await ok(runner, "finish", { id, status: "done", commits: [] });
    expect(done.files).toBe(2000);
  });

  it("plays a finished run: a convert run from it, which only a runner that says so takes, and whose app anyone on the file can fetch", async () => {
    const store = memoryBlobs();
    const file = bakeoff(new DatabaseSync(":memory:"), store);
    const p = page(file);
    await p.until((s) => Array.isArray(s.runs));
    const runner = await agent(file, agentOf("simon", "owner"));
    const { id } = await ok(runner, "start", { prompt: "Tic-tac-toe" });
    expect((await call(runner, "play", { id })).content[0]!.text).toContain("only a finished run");
    await ok(runner, "claim", { runner: "mini", agents: ["claude-code"] });
    await ok(runner, "finish", { id, status: "done", commits: [] });

    const { id: convert } = await p.commands.play(id);
    // Pressing Play again while it goes is the same run.
    expect((await ok(runner, "play", { id })).id).toBe(convert);
    const queued = (await p.until((s) => s.runs.some((r) => r.id === convert))).runs.find((r) => r.id === convert)!;
    expect(queued).toMatchObject({ from: id, status: "queued" });
    expect(queued.prompt).toContain("> Tic-tac-toe");
    expect(queued.prompt).toContain('"network": "none"');
    expect((await call(runner, "play", { id: convert })).isError).toBe(true);
    // A runner that runs only builds (an older one) leaves it queued.
    expect((await ok(runner, "claim", { runner: "old", agents: ["claude-code"] })).run).toBeNull();
    expect((await ok(runner, "claim", { runner: "mini", agents: ["claude-code"], kinds: ["build", "convert"] })).run).toMatchObject({ id: convert, from: id });

    // The bundle, in parts; a build run takes none.
    const bundle = Uint8Array.from({ length: 1500 }, (_, i) => i % 251);
    const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
    expect((await call(runner, "add_app", { id, part: 0, data: b64(bundle) })).isError).toBe(true);
    expect((await call(runner, "add_app", { id: convert, part: 0, data: "not base64!" })).isError).toBe(true);
    expect((await call(runner, "add_app", { id: convert, part: 0, data: b64(bundle), app: { name: "Tic-tac-toe", did: "did:web:evil.example" } })).isError).toBe(true);
    await ok(runner, "add_app", { id: convert, part: 0, data: b64(bundle.slice(0, 999)) });
    await ok(runner, "add_app", { id: convert, part: 1, data: b64(bundle.slice(999)), app: { name: "Tic-tac-toe", did: "did:key:z6MktfJVjN5zNWygy5ns8djv4CrD9w8he7xNnoXdZKo9uzHz" } });
    await ok(runner, "finish", { id: convert, status: "done", commits: [] });
    expect((await p.until((s) => s.runs.find((r) => r.id === convert)?.status === "done")).runs.find((r) => r.id === convert)!.app).toEqual({ name: "Tic-tac-toe", did: "did:key:z6MktfJVjN5zNWygy5ns8djv4CrD9w8he7xNnoXdZKo9uzHz", size: 1500 });

    const fetchApp = (run: number, headers: Record<string, string>) => file.fetch(new Request(`https://actor.local/runs/${run}/app.swbn`, { headers }));
    const res = await fetchApp(convert, agentOf("ada", "viewer"));
    expect([res.status, res.headers.get("content-length")]).toEqual([200, "1500"]);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bundle);
    expect((await fetchApp(convert, {})).status).toBe(403);
    expect((await fetchApp(id, PAGE)).status).toBe(404);
  });

  it("copies a file's ended runs into another as they were: ids, times, output, files, commits, traces and apps", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 6, 20), toFake: ["Date"] });
    const fromBlobs = memoryBlobs();
    const from = bakeoff(new DatabaseSync(":memory:"), fromBlobs);
    const source = await agent(from, agentOf("simon", "owner"));
    const { id } = await ok(source, "start", { prompt: "Tic-tac-toe", model: "haiku" });
    await ok(source, "claim", { runner: "mini", agents: ["claude-code"] });
    await ok(source, "log", { id, entries: [{ kind: "text", text: "Building" }, { kind: "tool", text: "Write index.html", call: "t1", title: "Writes it" }], model: "claude-haiku-5" });
    vi.setSystemTime(Date.UTC(2026, 11, 6, 20, 5));
    await ok(source, "log", { id, entries: [{ kind: "result", text: "ok", call: "t1", error: true }] });
    const big = "x".repeat(400 * 1024);
    await ok(source, "add_files", { id, files: [{ path: "index.html", size: 5, lines: 1, text: "<h1>\n" }, { path: "a.txt", size: big.length, lines: 1, text: big }, { path: "b.txt", size: big.length, lines: 1, text: big }, { path: "logo.png", size: 9, lines: 0, skipped: "binary" }] });
    await ok(source, "add_trace", { id, parts: [{ path: "-work/s.jsonl", at: 0, text: big }, { path: "-work/s.jsonl", at: big.length, text: big }, { path: "-work/s/subagents/agent-a.jsonl", at: 0, text: "{}\n" }] });
    await ok(source, "finish", { id, status: "done", commits: [{ sha: "abc1234", subject: "Tic-tac-toe", by: "agent" }] });
    const { id: convert } = await ok(source, "play", { id });
    await ok(source, "claim", { runner: "mini", agents: ["claude-code"], kinds: ["convert"] });
    const bundle = Uint8Array.from({ length: 800 * 1024 }, (_, i) => i % 253);
    const data = Buffer.from(bundle).toString("base64");
    for (let part = 0; part * 700 * 1024 < data.length; part++) await ok(source, "add_app", { id: convert, part, data: data.slice(part * 700 * 1024, (part + 1) * 700 * 1024), ...((part + 1) * 700 * 1024 >= data.length && { app: { name: "Tic-tac-toe", did: "did:key:z6MktfJVjN5zNWygy5ns8djv4CrD9w8he7xNnoXdZKo9uzHz" } }) });
    await ok(source, "finish", { id: convert, status: "failed", commits: [], error: "It broke." });
    const { id: waiting } = await ok(source, "start", { prompt: "Still queued" });
    vi.useRealTimers();

    const toBlobs = memoryBlobs();
    const to = bakeoff(new DatabaseSync(":memory:"), toBlobs);
    const p = page(to);
    await p.until((s) => Array.isArray(s.runs));
    const target = await agent(to, agentOf("simon", "owner"));
    const fetchApp = async (run: number) => new Uint8Array(await (await from.fetch(new Request(`https://actor.local/runs/${run}/app.swbn`, { headers: PAGE }))).arrayBuffer());
    const sent: Record<string, unknown>[] = [];
    const counting = { call: async (name: string, args: Record<string, unknown>) => (sent.push(args), ok(target, name, args)) } as never;
    expect(await copyRuns({ call: (name: string, args: Record<string, unknown>) => ok(source, name, args) } as never, counting, fetchApp)).toEqual({ copied: [id, convert], left: [waiting] });
    // Each piece under 1 MB.
    expect(Math.max(...sent.map((a) => JSON.stringify(a).length))).toBeLessThan(1024 * 1024);

    for (const run of [id, convert]) {
      const [was, is] = [await ok(source, "get", { id: run }), await ok(target, "get", { id: run })];
      expect(is).toEqual(was);
    }
    expect(toBlobs.blobs.get(`run-${convert}.swbn`)!.reduce((n, b) => n + b.length, 0)).toBe(bundle.length);
    expect(Buffer.concat(toBlobs.blobs.get(`run-${convert}.swbn`)!)).toEqual(Buffer.from(bundle));
    expect((await p.until((s) => s.runs.length === 2)).runs.map((r) => [r.id, r.status, r.from])).toEqual([[convert, "failed", id], [id, "done", undefined]]);
    // Again: nothing more to copy; a run that's there already, or one ended, is refused.
    expect(await copyRuns({ call: (name: string, args: Record<string, unknown>) => ok(source, name, args) } as never, { call: (name: string, args: Record<string, unknown>) => ok(target, name, args) } as never, fetchApp)).toEqual({ copied: [], left: [waiting] });
    const was = (await ok(source, "get", { id })).run;
    expect((await call(target, "copy", { id, run: was })).content[0]!.text).toContain("has a run 1 already");
    expect((await call(target, "copy", { id, log: [{ kind: "text", text: "late", at: 1 }] })).content[0]!.text).toContain("isn't being copied in");
    expect((await call(target, "copy", { id: 9, run: { ...was, id: 9, status: "running" } })).isError).toBe(true);
    // Only the owner.
    const editor = await agent(to, agentOf("ada", "editor"));
    expect((await call(editor, "copy", { id: 10, run: { ...was, id: 10 } })).content[0]!.text).toContain("Only the file's owner");
    // A new run after the copies takes the next id.
    expect((await ok(target, "start", { prompt: "Next" })).id).toBe(convert + 1);
  });

  it("keeps a run's trace as the runner sends it: appended where each file ends, a resend skipped, a file started over", async () => {
    const file = bakeoff();
    const p = page(file);
    await p.until((s) => Array.isArray(s.runs));
    const runner = await agent(file, agentOf("simon", "owner"));
    const { id } = await ok(runner, "start", { prompt: "Snake" });
    expect((await call(runner, "add_trace", { id, parts: [{ path: "-work/s.jsonl", at: 0, text: "a\n" }] })).content[0]!.text).toContain("queued, not running");
    await ok(runner, "claim", { runner: "mini", agents: ["claude-code"] });
    await p.commands.open(id);
    const log = "-work/s.jsonl";
    const meta = "-work/s/subagents/agent-x.meta.json";
    expect(await ok(runner, "add_trace", { id, parts: [{ path: log, at: 0, text: "one\n" }, { path: meta, at: 0, text: "{}" }, { path: log, at: 4, text: "two\n" }] })).toEqual({ chars: 10 });
    expect((await detail(p, id, (d) => d.trace.length === 3)).trace).toEqual([{ path: log, text: "one\n" }, { path: meta, text: "{}" }, { path: log, text: "two\n" }]);
    // A resend (its answer was lost) is skipped; a part anywhere but where the file ends is refused, and nothing of its batch kept.
    expect(await ok(runner, "add_trace", { id, parts: [{ path: log, at: 4, text: "two\n" }] })).toEqual({ chars: 10 });
    expect((await call(runner, "add_trace", { id, parts: [{ path: log, at: 8, text: "three\n" }, { path: log, at: 99, text: "x" }] })).content[0]!.text).toContain("holds 14 characters, so a part goes at 14, not 99");
    expect((await ok(runner, "get", { id })).trace.filter((c: { path: string }) => c.path === log).map((c: { text: string }) => c.text).join("")).toBe("one\ntwo\n");
    // A file that changed starts over at 0, in place of what it held.
    await ok(runner, "add_trace", { id, parts: [{ path: meta, at: 0, text: '{"agentType":"Explore"}' }] });
    expect((await detail(p, id, (d) => d.trace.some((c) => c.text.includes("Explore")))).trace).toEqual([{ path: log, text: "one\n" }, { path: log, text: "two\n" }, { path: meta, text: '{"agentType":"Explore"}' }]);
    // Offsets count as a string's length does: an emoji is two.
    await ok(runner, "add_trace", { id, parts: [{ path: "-work/e.jsonl", at: 0, text: "🙂\n" }, { path: "-work/e.jsonl", at: 3, text: "ok\n" }] });
    expect((await ok(runner, "add_trace", { id, parts: [{ path: "-work/e.jsonl", at: 6, text: "🙂\n" }] })).chars).toBe(40);
    // Paths stay inside the agent's store, and a part fits a request.
    expect((await call(runner, "add_trace", { id, parts: [{ path: "../etc/passwd", at: 0, text: "x" }] })).isError).toBe(true);
    expect((await call(runner, "add_trace", { id, parts: [{ path: "/abs", at: 0, text: "x" }] })).isError).toBe(true);
    expect((await call(runner, "add_trace", { id, parts: [{ path: log, at: 8, text: "x".repeat(700 * 1024 + 1) }] })).content[0]!.text).toContain("at most");
    // Only a writer reports; anyone on the file reads it with get.
    const viewer = await agent(file, agentOf("ada", "viewer"));
    expect((await call(viewer, "add_trace", { id, parts: [{ path: log, at: 8, text: "x" }] })).content[0]!.text).toContain("owner and editors");
    await ok(runner, "finish", { id, status: "done", commits: [] });
    expect((await ok(viewer, "get", { id })).trace.map((c: { text: string }) => c.text).join("")).toBe('one\ntwo\n{"agentType":"Explore"}🙂\nok\n🙂\n');
    expect((await call(runner, "add_trace", { id, parts: [{ path: log, at: 8, text: "late\n" }] })).isError).toBe(true);
  });

  it("offers the agents its runners say they run, each at its claim, for a day after", async () => {
    const file = bakeoff();
    const p = page(file);
    expect((await p.until((s) => Array.isArray(s.agents))).agents).toEqual([]);
    const runner = await agent(file, agentOf("simon", "owner"));
    await ok(runner, "claim", { runner: "cloud-box", agents: ["claude-code"] });
    expect((await p.until((s) => s.agents.length === 1)).agents).toEqual(["claude-code"]);
    await ok(runner, "claim", { runner: "mac-mini", agents: ["antigravity", "claude-code"], kinds: ["build", "convert"] });
    expect((await p.until((s) => s.agents.length === 2)).agents).toEqual(["claude-code", "antigravity"]);
    expect((await ok(runner, "list")).agents).toEqual(["claude-code", "antigravity"]);
    // A run for Antigravity goes to a runner that runs it.
    const { id } = await ok(runner, "start", { prompt: "Hi", agent: "antigravity", model: "gemini-4-carbon", effort: "low" });
    expect((await ok(runner, "claim", { runner: "cloud-box", agents: ["claude-code"] })).run).toBeNull();
    expect((await ok(runner, "claim", { runner: "mac-mini", agents: ["antigravity", "claude-code"] })).run).toMatchObject({ id, agent: "antigravity", model: "gemini-4-carbon", effort: "low" });
    expect((await call(runner, "start", { prompt: "Hi", agent: "antigravity", model: "opus" })).isError).toBe(true);
    // The mini says it runs Claude Code alone now (agy signed out).
    await ok(runner, "claim", { runner: "mac-mini", agents: ["claude-code"] });
    expect((await p.until((s) => s.agents.length === 1)).agents).toEqual(["claude-code"]);
  });

  it("keeps runs in the file, and fails the runs a runner left running when it claims again", async () => {
    const db = new DatabaseSync(":memory:");
    const runner = await agent(bakeoff(db), agentOf("simon", "owner"));
    const { id } = await ok(runner, "start", { prompt: "One" });
    await ok(runner, "claim", { runner: "mini", agents: ["claude-code"] });
    await ok(runner, "log", { id, entries: [{ kind: "text", text: "Working" }] });

    const again = await agent(bakeoff(db), agentOf("simon", "owner"));
    expect((await ok(again, "claim", { runner: "mini", agents: ["claude-code"] })).run).toBeNull();
    const got = await ok(again, "get", { id });
    expect([got.run.status, got.run.error, got.log[0].text]).toEqual(["failed", "The runner stopped during this run.", "Working"]);
  });

  it("lets a viewer read but not start or run, and refuses what a run can't hold", async () => {
    const file = bakeoff();
    const viewer = await agent(file, agentOf("ada", "viewer"));
    expect((await call(viewer, "start", { prompt: "Hi" })).content[0]!.text).toContain("owner and editors");
    expect((await call(viewer, "claim", { runner: "x", agents: ["claude-code"] })).isError).toBe(true);
    const owner = await agent(file, agentOf("simon", "owner"));
    expect((await call(owner, "start", { prompt: "  " })).isError).toBe(true);
    expect((await call(owner, "start", { prompt: "Hi", agent: "nope" })).isError).toBe(true);
    expect((await call(owner, "start", { prompt: "Hi", model: "gpt" })).isError).toBe(true);
    const other = await agent(bakeoff(), agentOf("simon", "owner"));
    const fast = (await ok(other, "get", { id: (await ok(other, "start", { prompt: "Fast", model: "haiku", effort: "high" })).id })).run;
    expect([fast.model, fast.effort]).toEqual(["haiku", "high"]);
    expect((await ok(other, "get", { id: (await ok(other, "start", { prompt: "Fable", model: "fable" })).id })).run.model).toBe("fable");
    expect((await call(other, "start", { prompt: "Hi", agent: "antigravity", model: "fable" })).isError).toBe(true);
    expect((await call(other, "start", { prompt: "Hi", effort: "ultra" })).isError).toBe(true);
    const { id } = await ok(owner, "start", { prompt: "Hi" });
    expect((await call(owner, "log", { id, entries: [{ kind: "text", text: "x" }] })).content[0]!.text).toContain("queued, not running");
    await ok(owner, "claim", { runner: "mini", agents: ["claude-code"] });
    expect((await call(owner, "add_files", { id, files: [{ path: "../etc/passwd", size: 1, lines: 1, text: "x" }] })).isError).toBe(true);
    expect((await call(owner, "add_files", { id, files: [{ path: "a.txt", size: 1, lines: 1 }] })).isError).toBe(true);
    expect((await call(owner, "log", { id, entries: [{ kind: "shout", text: "x" }] })).isError).toBe(true);
    expect((await call(owner, "log", { id, entries: [{ kind: "result", text: "x", call: "c".repeat(101) }] })).isError).toBe(true);
    expect((await ok(viewer, "list")).runs.map((r: { id: number }) => r.id)).toEqual([id]);
  });
});

describe("Bakeoff's runner", () => {
  it("cuts Antigravity's stream-json to entries: what it says once its step ends, each tool call and its output, and notes", () => {
    const parse = antigravityParser();
    const step = (step_index: number, rest: object) => JSON.stringify({ event: "step_update", step_update: { conversation_id: "c", step_index, ...rest } });
    const lines = [
      JSON.stringify({ event: "init", conversation_id: "c", init: { model: "gemini-4-neon", cwd: "/work", tools: ["run_command"], permission_mode: "always-proceed" } }),
      step(0, { state: "DONE", step_type: "user_input" }),
      step(1, { state: "DONE", step_type: "agent_response", usage: { input_tokens: 9 } }),
      step(2, { state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "echo hello > a.txt && ls" } } }),
      step(2, { state: "DONE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "echo hello > a.txt && ls" }, output: "Command exited with code 0.\n\nCommand output:\na.txt\n" } }),
      step(3, { state: "DONE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "false" }, output: "Command exited with code 1." } }),
      step(4, { state: "ACTIVE", step_type: "tool", tool_name: "write_file", tool_info: { name: "write_file", parameters: { Path: "/work/b.md" } } }),
      step(4, { state: "ERROR", step_type: "tool", tool_name: "write_file", tool_info: { name: "write_file", parameters: { Path: "/work/b.md" } } }),
      step(5, { state: "ACTIVE", step_type: "agent_response", text_delta: "Made " }),
      step(5, { state: "ACTIVE", step_type: "agent_response", text_delta: "a.txt." }),
      step(5, { state: "DONE", step_type: "agent_response", text_delta: "\n" }),
      JSON.stringify({ event: "result", result: { conversation_id: "c", status: "SUCCESS", response: "Made a.txt.\n", duration_seconds: 8.2, num_turns: 1 } }),
      "not json",
    ];
    const parsed = lines.map(parse);
    expect(parsed[0]!.model).toBe("gemini-4-neon");
    expect(parsed.flatMap((p) => p.entries)).toEqual([
      { kind: "note", text: "Antigravity, gemini-4-neon" },
      { kind: "tool", text: "run_command echo hello > a.txt && ls", call: "step-2" },
      { kind: "result", text: "Command exited with code 0.\n\nCommand output:\na.txt\n", call: "step-2" },
      { kind: "tool", text: "run_command false", call: "step-3" },
      { kind: "result", text: "Command exited with code 1.", call: "step-3", error: true },
      { kind: "tool", text: "write_file /work/b.md", call: "step-4" },
      { kind: "result", text: "", call: "step-4", error: true },
      { kind: "text", text: "Made a.txt." },
      { kind: "note", text: "Finished, 1 turn, 8s" },
      { kind: "note", text: "not json" },
    ]);
    expect(parsed.some((p) => p.failed)).toBe(false);
    const failed = antigravityParser()(JSON.stringify({ event: "result", result: { status: "ERROR", error: "authentication failed or timed out", num_turns: 0 } }));
    expect(failed.failed).toBe("The agent ended with an error (authentication failed or timed out).");
  });

  it("redacts every copy of Antigravity's sign-in and of each token in it", () => {
    const token = JSON.stringify({ auth_method: "consumer", id_token_email: "someone@example.com", token: { access_token: "ya29.a0AccessTokenValue1234", refresh_token: "1//0RefreshTokenValue5678", expiry: "2026-12-07T06:00:00Z" } });
    const redact = redactor(antigravitySecrets(token));
    expect(redact(`got ${token} and ya29.a0AccessTokenValue1234 then 1//0RefreshTokenValue5678`)).toBe("got [ANTIGRAVITY_SIGN_IN] and [ANTIGRAVITY_ACCESS_TOKEN] then [ANTIGRAVITY_REFRESH_TOKEN]");
    // The account's address too; the expiry isn't a secret.
    expect(redact("someone@example.com 2026-12-07T06:00:00Z")).toBe("[ANTIGRAVITY_ID_TOKEN_EMAIL] 2026-12-07T06:00:00Z");
    expect(redactor({ CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-secret" })("a sk-ant-oat01-secret b")).toBe("a [CLAUDE_CODE_OAUTH_TOKEN] b");
  });

  it("waits for queued on the file's event stream, which answers at once, and misses none queued between waits", async () => {
    const file = bakeoff();
    const p = page(file);
    await p.until((s) => Array.isArray(s.runs));
    // The heads of the runner's event streams, as they come: before any event, so no host's clock on an unanswered
    // call runs while nothing is queued.
    const heads: string[] = [];
    const runner = new RunnerFile(async () => {
      const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
      const fetcher = async (url: string | URL, init?: RequestInit) => {
        const res = await file.fetch(new Request(url, init));
        if (String(init?.body ?? "").includes('"events/stream"')) heads.push(res.headers.get("content-type") ?? "");
        return res;
      };
      await client.connect(new StreamableHTTPClientTransport(new URL("https://actor.local/mcp"), { fetch: fetcher, requestInit: { headers: agentOf("simon", "owner") } }));
      return client;
    });
    cleanups.push(() => runner.close());
    const waiting = runner.queued(undefined, 10_000);
    await new Promise((r) => setTimeout(r, 50));
    expect(heads).toEqual([expect.stringMatching(/^text\/event-stream/)]);
    const started = Date.now();
    await p.commands.start("Build me a tic-tac-toe game");
    const cursor = await waiting;
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(cursor).toEqual(expect.any(String));
    // Queued while it wasn't waiting: the next wait from its cursor answers at once.
    await p.commands.start("Another");
    const again = Date.now();
    const next = await runner.queued(cursor, 10_000);
    expect(Date.now() - again).toBeLessThan(2_000);
    expect(next).not.toBe(cursor);
    // Nothing queued: the wait ends at its time with the same place.
    expect(await runner.queued(next, 300)).toBe(next);
  });
  it("gives a convert run a kit with everything appOS's CLI imports to sign", () => {
    // A convert run signs with the kit's scripts/appos.mjs, which imports the packer (src/lib/pack.ts) and the signing
    // code (src/lib/swbn/) from source: a file it reaches that the kit leaves out fails every signing with
    // ERR_MODULE_NOT_FOUND, as swbn/chunks.ts once did.
    const kit = kitFiles();
    const missing: string[] = [];
    const seen = new Set<string>();
    const follow = (path: string) => {
      if (seen.has(path)) return;
      seen.add(path);
      for (const [, spec] of kit[path]!.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)) {
        const at = join(dirname(path), spec!).replace(/^\.\//, "");
        const found = [at, `${at}.ts`].find((p) => p in kit);
        if (!found) missing.push(`${path} imports ${spec}`);
        else follow(found);
      }
    };
    follow("scripts/appos.mjs");
    expect(missing).toEqual([]);
    expect(seen.has("src/lib/swbn/integrity.ts")).toBe(true);
  });

  it("cuts Claude Code's stream-json to entries: text, each tool call and its result by the call's id, and notes", () => {
    const line = (event: object) => JSON.stringify(event);
    expect(entriesOf(line({ type: "system", subtype: "init", claude_code_version: "2.1.0", model: "claude-x" }))).toEqual([{ kind: "note", text: "Claude Code 2.1.0, claude-x" }]);
    expect(
      entriesOf(line({ type: "assistant", message: { content: [{ type: "text", text: "On it." }, { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls", description: "List the files" } }] } })),
    ).toEqual([
      { kind: "text", text: "On it." },
      { kind: "tool", text: "Bash ls", call: "toolu_1", title: "List the files" },
    ]);
    expect(entriesOf(line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: [{ type: "text", text: "a.txt" }] }] } }))).toEqual([
      { kind: "result", text: "a.txt", call: "toolu_1" },
    ]);
    expect(entriesOf(line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "x".repeat(5000), is_error: true }] } }))).toEqual([
      { kind: "result", text: `${"x".repeat(1999)}…`, call: "toolu_2", error: true },
    ]);
    expect(entriesOf(line({ type: "result", num_turns: 2, duration_ms: 15_400 }))).toEqual([{ kind: "note", text: "Finished, 2 turns, 15s" }]);
  });

  it("reads the working tree so far and then the last commit, sending only what changed, without touching the agent's index", async () => {
    const repoDir = mkdtempSync(join(tmpdir(), "bakeoff-tree-"));
    cleanups.push(() => rmSync(repoDir, { recursive: true, force: true }));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repoDir, encoding: "utf8" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "Empty start");
    // As the runner runs it in its container: the script as -e, the limits as its one argument, the tree on stdin.
    const collect = readFileSync(join(repo, "apps/bakeoff/runner/collect.mjs"), "utf8");
    const limits = { files: 2000, fileText: 512 * 1024, runText: 6 * 1024 * 1024 };
    const read = (tree: Built["tree"], final: boolean) =>
      JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", collect, JSON.stringify({ ...limits, final })], { cwd: repoDir, input: JSON.stringify({ tree }), encoding: "utf8" })) as Built;

    writeFileSync(join(repoDir, "a.txt"), "one\n");
    mkdirSync(join(repoDir, "src"));
    writeFileSync(join(repoDir, "src/draft.js"), "x\n");
    const first = read({}, false);
    expect(first.files.map((f) => [f.path, f.text])).toEqual([["a.txt", "one\n"], ["src/draft.js", "x\n"]]);
    expect(first.removed).toEqual([]);
    // The agent's own index is untouched: nothing it hasn't staged is staged.
    expect(git("diff", "--cached", "--name-only")).toBe("");

    writeFileSync(join(repoDir, "b.txt"), "two\n");
    unlinkSync(join(repoDir, "src/draft.js"));
    const second = read(first.tree, false);
    expect([second.files.map((f) => f.path), second.removed]).toEqual([["b.txt"], ["src/draft.js"]]);

    writeFileSync(join(repoDir, "a.txt"), "one\nmore\n");
    const last = read(second.tree, true);
    expect([last.files.map((f) => [f.path, f.lines]), last.removed]).toEqual([[["a.txt", 2]], []]);
    expect(last.commits.map((c) => [c.subject, c.by])).toEqual([["What the agent left uncommitted", "runner"]]);
    expect(Object.keys(last.tree)).toEqual(["a.txt", "b.txt"]);

    // Sent in batches under the cap, with the removed paths, each text redacted.
    const sent: Record<string, unknown>[] = [];
    const big = Array.from({ length: 3 }, (_, i) => ({ path: `big${i}`, size: 400_000, lines: 1, text: `secret${"x".repeat(400_000)}` }));
    await sendFiles({ call: async (_name, args) => void sent.push(args) as never }, 7, big, ["gone"], (t) => t.replaceAll("secret", "[T]"));
    expect(sent.map((a) => [(a.files as { path: string }[]).map((f) => f.path), a.removed])).toEqual([[["big0"], ["gone"]], [["big1"], undefined], [["big2"], undefined]]);
    expect((sent[0]!.files as { text: string }[])[0]!.text.startsWith("[T]")).toBe(true);
  });

  it("leaves out what a .gitignore would, its own or Bakeoff's for dependencies and build output, even when the agent commits it", () => {
    const repoDir = mkdtempSync(join(tmpdir(), "bakeoff-ignore-"));
    cleanups.push(() => rmSync(repoDir, { recursive: true, force: true }));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repoDir, encoding: "utf8" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "Empty start");
    const collect = readFileSync(join(repo, "apps/bakeoff/runner/collect.mjs"), "utf8");
    const read = (final: boolean) =>
      JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", collect, JSON.stringify({ files: 2000, fileText: 512 * 1024, runText: 6 << 20, final })], { cwd: repoDir, input: "{}", encoding: "utf8" })) as Built;
    const write = (path: string, text = "x\n") => {
      mkdirSync(join(repoDir, dirname(path)), { recursive: true });
      writeFileSync(join(repoDir, path), text);
    };

    // An npm install with no .gitignore: only the agent's own files.
    for (const path of ["package.json", "src/app.ts", "node_modules/react/index.js", "web/node_modules/x/y.js", "dist/app.js", "npm-debug.log", "py/__pycache__/m.pyc", ".DS_Store"]) write(path);
    const npm = read(false);
    expect(npm.files.map((f) => f.path)).toEqual(["package.json", "src/app.ts"]);
    expect(npm.more).toBe(0);

    // The run's own .gitignore adds to it, and can take a path back.
    write(".gitignore", "secret.txt\n!dist/\n");
    write("secret.txt");
    expect(read(false).files.map((f) => f.path)).toEqual([".gitignore", "dist/app.js", "package.json", "src/app.ts"]);

    // What the agent commits past the rules stays out, and the runner commits none of it.
    git("add", "-f", "node_modules", "secret.txt");
    git("commit", "-q", "-m", "Commit deps");
    const last = read(true);
    expect(Object.keys(last.tree)).toEqual([".gitignore", "dist/app.js", "package.json", "src/app.ts"]);
    expect(git("show", "--name-only", "--format=", "HEAD")).not.toContain("node_modules/react");
    expect(git("ls-files")).not.toContain("web/node_modules");
  });

  it("runs no hook from the hooks folder, commits unsigned when the repository asks for signing, and reads a file kept before that no longer fits for its lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "bakeoff-hooks-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const repoDir = join(dir, "repo");
    mkdirSync(repoDir);
    const ran = join(dir, "ran");
    mkdirSync(ran);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repoDir, encoding: "utf8" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "Empty start");
    writeFileSync(join(repoDir, ".git/hooks/post-commit"), `#!/bin/sh\ntouch ${ran}/folder\n`, { mode: 0o755 });
    // The agent's repository asks for signed commits, with a signing program that fails.
    writeFileSync(join(dir, "gpg"), `#!/bin/sh\ntouch ${ran}/gpg\nexit 1\n`, { mode: 0o755 });
    git("config", "commit.gpgSign", "true");
    git("config", "gpg.program", join(dir, "gpg"));
    const collect = readFileSync(join(repo, "apps/bakeoff/runner/collect.mjs"), "utf8");
    const read = (tree: Built["tree"], final: boolean) =>
      JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", collect, JSON.stringify({ files: 2000, fileText: 100, runText: 10, final })], { cwd: repoDir, input: JSON.stringify({ tree }), encoding: "utf8" })) as Built;

    writeFileSync(join(repoDir, "a.txt"), "1\n2\n3\n");
    writeFileSync(join(repoDir, "b.txt"), "x\n");
    const first = read({}, false);
    expect(first.files.map((f) => [f.path, f.text])).toEqual([["a.txt", "1\n2\n3\n"], ["b.txt", "x\n"]]);
    // a.txt grows, so b.txt, unchanged, no longer fits the run's 10 characters: too large now, with its lines.
    writeFileSync(join(repoDir, "a.txt"), "1\n2\n3\n4\n5");
    const last = read(first.tree, true);
    expect(last.files).toEqual([{ path: "a.txt", size: 9, lines: 5, text: "1\n2\n3\n4\n5" }, { path: "b.txt", size: 2, lines: 1, skipped: "too-large" }]);
    expect(last.tree["b.txt"]![1]).toBe(0);
    expect(last.commits.map((c) => c.subject)).toEqual(["What the agent left uncommitted"]);
    expect(readdirSync(ran)).toEqual([]);
  });

  it("reads the trace as it grows: whole lines of a log while the agent works, any other file whole when it changes, no links or databases", async () => {
    const repoDir = mkdtempSync(join(tmpdir(), "bakeoff-trace-repo-"));
    const traceDir = mkdtempSync(join(tmpdir(), "bakeoff-trace-"));
    cleanups.push(() => rmSync(repoDir, { recursive: true, force: true }), () => rmSync(traceDir, { recursive: true, force: true }));
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "init", "-q"], { cwd: repoDir });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "Empty start"], { cwd: repoDir });
    const collect = readFileSync(join(repo, "apps/bakeoff/runner/collect.mjs"), "utf8");
    const read = (trace: Record<string, [number, string]>, final: boolean, traceText = 1 << 20) =>
      (JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", collect, JSON.stringify({ files: 2000, fileText: 512 * 1024, runText: 6 << 20, traceText, final, traceDir })], { cwd: repoDir, input: JSON.stringify({ tree: {}, trace }), encoding: "utf8" })) as Built).trace;
    const known = (reads: Built["trace"], was: Record<string, [number, string]> = {}) => ({ ...was, ...Object.fromEntries(reads.map((r) => [r.path, [r.to, r.hash] as [number, string]])) });
    mkdirSync(join(traceDir, "-work/s/subagents"), { recursive: true });
    writeFileSync(join(traceDir, "-work/s.jsonl"), '{"n":1}\n{"n":2}\n{"n":');
    writeFileSync(join(traceDir, "-work/s/subagents/agent-x.meta.json"), "{}");
    writeFileSync(join(traceDir, "-work/s/blob.bin"), Buffer.from([0xff, 0xfe, 0x00]));
    mkdirSync(join(traceDir, "conversations"));
    writeFileSync(join(traceDir, "conversations/c.db"), "SQLite format 3");
    writeFileSync(join(repoDir, "secret.txt"), "not the trace's");
    symlinkSync(join(repoDir, "secret.txt"), join(traceDir, "-work/link.jsonl"));
    const first = read({}, false);
    expect(first.map(({ path, from, to, text }) => [path, from, to, text])).toEqual([
      ["-work/s.jsonl", 0, 16, '{"n":1}\n{"n":2}\n'],
      ["-work/s/blob.bin", 0, 3, undefined],
      ["-work/s/subagents/agent-x.meta.json", 0, 2, "{}"],
    ]);
    // Nothing changed: nothing to send. Then the log's line ends and the metadata is rewritten.
    expect(read(known(first), false)).toEqual([]);
    appendFileSync(join(traceDir, "-work/s.jsonl"), '3}\n{"n":4');
    writeFileSync(join(traceDir, "-work/s/subagents/agent-x.meta.json"), '{"agentType":"Explore"}');
    const second = read(known(first), false);
    expect(second.map(({ path, from, text }) => [path, from, text])).toEqual([
      ["-work/s.jsonl", 16, '{"n":3}\n'],
      ["-work/s/subagents/agent-x.meta.json", 0, '{"agentType":"Explore"}'],
    ]);
    // At the end, a log's last line goes even unended.
    expect(read(known(second, known(first)), true).map(({ path, text }) => [path, text])).toEqual([["-work/s.jsonl", '{"n":4']]);
    // A trace past its room waits.
    expect(read({}, false, 10).map((r) => r.path)).toEqual([]);
  });

  it("sends the trace redacted, cut into parts under the cap, and counts a file sent only once all of it is", async () => {
    const file = bakeoff();
    const runner = await agent(file, agentOf("simon", "owner"));
    const { id } = await ok(runner, "start", { prompt: "Snake" });
    await ok(runner, "claim", { runner: "mini", agents: ["claude-code"] });
    const calls: Record<string, unknown>[] = [];
    let fail = 0;
    const via = {
      call: async (name: string, args: Record<string, unknown>) => {
        calls.push(args);
        if (fail && calls.length === fail) throw new Error("offline");
        return ok(runner, name, args);
      },
    };
    const redact = redactor({ TOKEN: "sk-secret-token" });
    const traced: Traced = {};
    const big = `${"y".repeat(800 * 1024)} sk-secret-token\n`;
    await sendTrace(via, id, [{ path: "-work/s.jsonl", from: 0, to: 30, hash: "", text: 'one sk-secret-token\n' }, { path: "-work/s/blob.bin", from: 0, to: 3, hash: "binary" }], traced, redact);
    expect(traced).toEqual({ "-work/s.jsonl": [30, "", 12], "-work/s/blob.bin": [3, "binary", 0] });
    // A big append: two parts, in two requests under the cap. The second request fails, so the file's new bytes don't count as sent…
    fail = calls.length + 2;
    await expect(sendTrace(via, id, [{ path: "-work/s.jsonl", from: 30, to: 30 + big.length, hash: "", text: big }], traced, redact)).rejects.toThrow("offline");
    expect(traced["-work/s.jsonl"]).toEqual([30, "", 12]);
    // …and the next try sends them again: the part the file has is skipped, the rest goes.
    fail = 0;
    await sendTrace(via, id, [{ path: "-work/s.jsonl", from: 30, to: 30 + big.length, hash: "", text: big }], traced, redact);
    expect(Math.max(...calls.map((a) => JSON.stringify(a).length))).toBeLessThan(1024 * 1024);
    const text = (await ok(runner, "get", { id })).trace.map((c: { text: string }) => c.text).join("");
    expect(text).toBe(`one [TOKEN]\n${"y".repeat(800 * 1024)} [TOKEN]\n`);
    expect(traced["-work/s.jsonl"]).toEqual([30 + big.length, "", text.length]);
  });

  it("reads a trace's pieces as atif-ui does: a Claude Code session and its sub-agent nested under the call that started it", () => {
    const S = "11111111-2222-3333-4444-555555555555";
    const T = (s: number) => new Date(Date.UTC(2026, 11, 7, 10, 0, s)).toISOString();
    const line = (o: object) => `${JSON.stringify(o)}\n`;
    const at = (uuid: string, parentUuid: string | null, s: number) => ({ uuid, parentUuid, timestamp: T(s), sessionId: S, cwd: "/work", version: "2.1.337" });
    const usage = { input_tokens: 10, output_tokens: 5 };
    const main = [
      line({ type: "user", ...at("u1", null, 0), message: { role: "user", content: "Build tic-tac-toe" } }),
      line({ type: "assistant", ...at("a1", "u1", 2), message: { id: "m1", role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: "Explore", description: "Look around", prompt: "Look around" } }], usage, stop_reason: "tool_use" } }),
      line({ type: "user", ...at("r1", "a1", 9), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "Empty repo." }] }, toolUseResult: { agentId: "abc" } }),
      line({ type: "assistant", ...at("a2", "r1", 10), message: { id: "m2", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }], usage, stop_reason: "end_turn" } }),
    ].join("");
    const sub = line({ type: "assistant", ...at("s1", null, 5), isSidechain: true, agentId: "abc", message: { id: "sm", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: "Empty repo." }], usage, stop_reason: "end_turn" } });
    // The log in pieces as they came, cut anywhere.
    const { document, problem } = traceDocument("claude-code", [
      { path: `-work/${S}.jsonl`, text: main.slice(0, 100) },
      { path: `-work/${S}/subagents/agent-abc.jsonl`, text: sub },
      { path: `-work/${S}.jsonl`, text: main.slice(100) },
      { path: `-work/${S}/subagents/agent-abc.meta.json`, text: JSON.stringify({ agentType: "Explore", description: "Look around", toolUseId: "t1" }) },
    ]);
    expect(problem).toBeUndefined();
    const lineage = atifLineage(document!);
    expect(lineage.roots.map((t) => t.trajectory_id)).toEqual([S]);
    expect(lineage.byAction.get(atifActionKey(S, "t1"))?.map((t) => t.trajectory_id)).toEqual(["abc"]);
    expect(traceDocument("antigravity", []).document?.trajectories).toEqual([]);
  });

  it("sends the output a file refuses part of without losing the rest, and says what it refused", async () => {
    const logged: string[] = [];
    let calls = 0;
    const file = {
      async call(_name: string, args: Record<string, unknown>) {
        calls++;
        const entries = args.entries as { text: string }[];
        if (entries.some((e) => e.text === "bad")) throw new Refused("An entry's kind is text, tool, result, note.");
        logged.push(...entries.map((e) => e.text));
        return {} as never;
      },
    };
    const entries = Array.from({ length: 100 }, (_, i) => ({ kind: "text" as const, text: i === 37 ? "bad" : `e${i}` }));
    expect(await sendLog(file, 1, entries)).toEqual({ refused: 1, why: "An entry's kind is text, tool, result, note." });
    expect(logged).toEqual(entries.filter((e) => e.text !== "bad").map((e) => e.text));
    expect(calls).toBeLessThan(20);
    // A failure that isn't the file's answer (the connection) throws, for the runner to send them again.
    await expect(sendLog({ call: () => Promise.reject(new Error("offline")) }, 1, entries)).rejects.toThrow("offline");
  });
});

describe("A Bakeoff run against its base", () => {
  const run = (id: number, prompt: string, more: Partial<Run> = {}): Run => ({ id, prompt, agent: "claude-code", status: "done", created: id, files: 0, lines: 0, ...more });
  // A file without its text is binary unless it says otherwise, of no lines, as the runner keeps one (collect.mjs).
  const file = (path: string, text?: string, more: Partial<RunFile> = {}): RunFile => ({ path, size: text?.length ?? 10, lines: text?.split("\n").length ?? 0, ...(text !== undefined ? { text } : { skipped: "binary" }), ...more });

  it("is the run it started from, the last finished run of its prompt, or the empty repository", () => {
    const runs = [run(6, "tic"), run(7, "other"), run(8, "tic", { status: "failed" }), run(9, "tic"), run(10, "tic"), run(11, "convert 9", { from: 9 }), run(12, "tic", { from: 10 })].reverse();
    // A build run: the newest earlier run of the same prompt that finished, never a failed one or a convert run.
    expect(defaultBase(runs.find((r) => r.id === 10)!, runs)).toBe(9);
    expect(defaultBase(runs.find((r) => r.id === 9)!, runs)).toBe(6);
    // The first of its prompt, and one alone: the empty repository it started from.
    expect(defaultBase(runs.find((r) => r.id === 6)!, runs)).toBe("empty");
    expect(defaultBase(runs.find((r) => r.id === 7)!, runs)).toBe("empty");
    // A convert run: the run whose files it started from, whatever its prompt.
    expect(defaultBase(runs.find((r) => r.id === 11)!, runs)).toBe(9);
    expect(defaultBase(runs.find((r) => r.id === 12)!, runs)).toBe(10);
  });

  it("reads a picked base from the page's query", () => {
    expect(baseOfQuery("?base=15")).toBe(15);
    expect(baseOfQuery("?base=empty")).toBe("empty");
    expect(baseOfQuery("")).toBeUndefined();
    expect(baseOfQuery("?base=nope")).toBeUndefined();
    expect(baseOfQuery("?side=1&base=3")).toBe(3);
  });

  it("compares the files by path: added, changed, removed and unchanged, counting lines without diffing them", () => {
    const base = [file("a.ts", "one\ntwo\nthree\n"), file("gone.ts", "x\ny\n"), file("same.md", "hi\n"), file("logo.png", undefined, { size: 10 }), file("was.bin", undefined)];
    const files = [file("a.ts", "one\nTWO\nthree\nfour\n"), file("new.ts", "n\n"), file("same.md", "hi\n"), file("logo.png", undefined, { size: 12 }), file("was.bin", "now\ntext\n")];
    const compared = compare(files, base);
    // A binary file, on either side, has no lines, as git counts it: a count of 0 and 0, never uncounted.
    expect(compared.map((c) => [c.path, c.change, c.add, c.del])).toEqual([
      ["a.ts", "changed", 2, 1],
      ["gone.ts", "removed", 0, 3],
      ["logo.png", "changed", 0, 0],
      ["new.ts", "added", 2, 0],
      ["same.md", "same", 0, 0],
      ["was.bin", "changed", 0, 0],
    ]);
    expect(totals(compared)).toEqual({ added: 1, changed: 3, removed: 1, same: 1, add: 4, del: 4, uncounted: 0 });
    // Against the empty repository, every file is added whole.
    expect(compare(files, []).every((c) => c.change === "added" && c.add === c.file.lines)).toBe(true);
  });

  it("leaves a changed text file kept without its text uncounted, not every line rewritten, and its totals say so", () => {
    // Past what the runner keeps (collect.mjs), a text file keeps its lines but not its text: on one side or both.
    const big = (lines: number) => ({ size: lines * 50, lines, text: undefined, skipped: "too-large" as const });
    const base = [file("a.ts", "one\n"), file("data.json", undefined, big(40_000)), file("notes.md", "a\nb\n"), file("same.json", undefined, big(30_000))];
    const files = [file("a.ts", "one\ntwo\n"), file("data.json", undefined, big(40_001)), file("notes.md", undefined, big(50_000)), file("same.json", undefined, big(30_000))];
    const compared = compare(files, base);
    expect(compared.map((c) => [c.path, c.change, c.add, c.del])).toEqual([
      ["a.ts", "changed", 1, 0],
      ["data.json", "changed", undefined, undefined],
      ["notes.md", "changed", undefined, undefined],
      ["same.json", "same", 0, 0],
    ]);
    expect(totals(compared)).toEqual({ added: 0, changed: 3, removed: 0, same: 1, add: 1, del: 0, uncounted: 2 });
    // Added or removed whole, its lines are known all the same.
    expect(compare([file("data.json", undefined, big(40_000))], []).map((c) => [c.add, c.del])).toEqual([[40_000, 0]]);
    expect(compare([], [file("data.json", undefined, big(40_000))]).map((c) => [c.add, c.del])).toEqual([[0, 40_000]]);
  });
});
