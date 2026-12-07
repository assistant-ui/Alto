// Bakeoff's craft runs (apps/bakeoff/backend/src/craft.ts, runner/craft.ts): the page queues Craft Anything on a
// request, a runner for its place claims it and drives Craft Anything's MCP server, and the run keeps its steps, its
// cards and its checks' pictures. The runner runs against a stand-in for `craft-anything-cli mcp` that answers as the
// real one did (tests/unit/fixtures/craft-mcp.mjs, replaying bakeoff-craft.json).
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { merge, type Progress, type Report } from "../../apps/bakeoff/backend/src/craft";
import type { Detail, Run } from "../../apps/bakeoff/backend/src/store";
import { activityParser, imageName, outcome, reportOf, runCraft, type Sandbox, type Shown, type Status } from "../../apps/bakeoff/runner/craft";
import { Bakeoff as RunnerFile, type Built } from "../../apps/bakeoff/runner/runner";
import { cloudRefusal, cloudSettings, runCloud } from "../../apps/bakeoff/runner/cloud";
import { PAGE, agent, agentOf, bakeoff, call, cleanups, detail, dir, memoryBlobs, ok, page, repo, type File } from "./bakeoff-harness";

// The runner keeps each run's folder under BAKEOFF_HOME: a temporary one, never this machine's ~/.bakeoff.
const home = await vi.hoisted(async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  return (process.env.BAKEOFF_HOME = mkdtempSync(`${tmpdir()}/bakeoff-home-`));
});
vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const FIXTURE = join(repo, "tests/unit/fixtures/bakeoff-craft.json");
const recorded = JSON.parse(readFileSync(FIXTURE, "utf8")) as { looks: { status: Status; show: Shown }[]; activity: string[] };
const DID = "did:key:z6MktfJVjN5zNWygy5ns8djv4CrD9w8he7xNnoXdZKo9uzHz";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/**
 * The sandbox as a test has it: the stand-in server on the run's folder, writing what it was handed to `calls`; the
 * runner's scripts run by this Node; and the app's files and signing as given.
 */
function sandbox(work: string, calls: string, mode?: string): Sandbox {
  return {
    server: { command: process.execPath, args: [join(repo, "tests/unit/fixtures/craft-mcp.mjs"), FIXTURE, work, calls, ...(mode ? [mode] : [])], stderr: "pipe" },
    work,
    run: (source, args) => new Promise((resolve, reject) => execFile(process.execPath, ["--input-type=module", "-e", source, JSON.stringify(args)], (e, out) => (e ? reject(e) : resolve(out)))),
    built: async () => ({ files: [{ path: "index.html", size: 15, lines: 1, text: "<!doctype html>" }], removed: [], tree: {}, commits: [{ sha: "abcdef1", subject: "What the agent left uncommitted", by: "runner" }], more: 0, trace: [] }),
    sign: async (file, id, name) => {
      await file.call("add_app", { id, part: 0, data: Buffer.from("bundle").toString("base64"), app: { name, did: DID } });
      return { name, did: DID };
    },
    stop: () => {},
  };
}

/** A file with a craft run queued and claimed by a runner of the owner's: the page, the runner's MCP client, and the run. */
async function claimed(file: File, craft: Record<string, unknown> = { request: "A copy of this page", target: "https://example.com" }) {
  const p = page(file);
  await p.until((s) => Array.isArray(s.runs));
  const runner = await agent(file, agentOf("simon", "owner"));
  const { id } = await ok(runner, "craft", craft);
  const { run } = (await ok(runner, "claim", { runner: "mini", agents: ["claude-code"], kinds: ["craft"] })) as { run: Run };
  expect(run.id).toBe(id);
  await p.commands.open(id);
  return { p, runner, run, file: new RunnerFile(() => agent(file, agentOf("simon", "owner"))) };
}

const lines = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l) as unknown);
const CLAUDE = { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-test-token" };
const report = (questions: Report["questions"], checks: Report["checks"] = []): Report => ({ status: "building", label: "Building", step: "build", questions, checks });
const question = { id: "q1", kind: "question" as const, title: "Which colour?", choices: ["Near-white", "Blue"], text: true };

describe("A craft run on the file", () => {
  it("is queued with its job and where it runs, and only a runner for its kind and place takes it", async () => {
    const file = bakeoff();
    const p = page(file);
    await p.until((s) => Array.isArray(s.runs));
    const owner = await agent(file, agentOf("simon", "owner"));
    const { id } = await p.commands.craft("A copy of this page", " https://example.com ", "clean", "cloud");
    const run = (await p.until((s) => s.runs.some((r) => r.id === id))).runs.find((r) => r.id === id)!;
    expect(run).toMatchObject({ prompt: "A copy of this page", agent: "claude-code", status: "queued", craft: { target: "https://example.com", mode: "clean" }, on: "cloud" });
    expect(run.model).toBeUndefined();

    // A runner of builds, or of crafts on this computer, leaves it; appOS's runner of crafts takes it.
    expect((await ok(owner, "claim", { runner: "mini", agents: ["claude-code"], kinds: ["build", "convert"] })).run).toBeNull();
    expect((await ok(owner, "claim", { runner: "mini", agents: ["claude-code"], kinds: ["craft"] })).run).toBeNull();
    expect((await ok(owner, "claim", { runner: "cloud-1", agents: ["claude-code"], kinds: ["craft"], on: "cloud" })).run).toMatchObject({ id, on: "cloud" });

    // From the request alone, on this computer (the default), in Deep.
    const { id: local } = await ok(owner, "craft", { request: "A pomodoro timer", mode: "deep" });
    expect((await ok(owner, "claim", { runner: "mini", agents: ["claude-code"], kinds: ["build", "convert", "craft"] })).run).toMatchObject({ id: local, craft: { mode: "deep" } });
    expect((await ok(owner, "list")).runs.find((r: Run) => r.id === local)).not.toHaveProperty("on");
  });

  it("refuses Deep in the cloud, a target that isn't a web address, an empty request, and anyone who can't write", async () => {
    const file = bakeoff();
    const owner = await agent(file, agentOf("simon", "owner"));
    const viewer = await agent(file, agentOf("ada", "viewer"));
    const refused = async (client: typeof owner, args: Record<string, unknown>) => (await call(client, "craft", args)).content[0]!.text;
    expect(await refused(owner, { request: "x", target: "https://example.com", mode: "deep", on: "cloud" })).toContain("runs only on this computer");
    expect(await refused(owner, { request: "x", target: "file:///etc/passwd" })).toContain("isn't a web address");
    expect(await refused(owner, { request: "x", target: "/Users/simon/app" })).toContain("isn't a web address");
    expect(await refused(owner, { request: "x", mode: "fast" })).toContain("must be one of clean, deep");
    expect(await refused(owner, { request: "x", on: "moon" })).toContain("must be one of local, cloud");
    expect(await refused(owner, { request: "  " })).toContain("Say what to make");
    expect(await refused(viewer, { request: "x" })).toContain("Only the file's owner and editors");
    expect((await ok(owner, "list")).runs).toEqual([]);
  });

  it("keeps the runner's progress, and hands it each card's answer once, closing the card when Craft Anything stops waiting", async () => {
    const file = bakeoff();
    const { p, runner, run } = await claimed(file);
    const approval = { id: "a1", kind: "approval" as const, title: "Allow: git push", choices: [], text: false };
    expect(await ok(runner, "progress", { id: run.id, ...report([question, approval]) })).toEqual({ answers: [] });
    const opened = await detail(p, run.id, (d) => d.craft?.cards.length === 2);
    expect(opened.craft).toMatchObject({ status: "building", step: "build", cards: [question, approval] });

    // What an answer may be, by its card.
    const answer = (args: Record<string, unknown>) => call(runner, "answer", { id: run.id, ...args });
    expect((await answer({ card: "q1", choice: "Green" })).content[0]!.text).toContain("Pick one of Near-white, Blue");
    expect((await answer({ card: "q1" })).content[0]!.text).toContain("Pick a choice or write an answer");
    expect((await answer({ card: "a1", choice: "Near-white" })).content[0]!.text).toContain("allow: true or false");
    expect((await answer({ card: "nope", choice: "Blue" })).content[0]!.text).toContain("isn't waiting on nope");
    await p.commands.answer(run.id, "q1", { choice: "Blue", text: "a light one" });
    await ok(runner, "answer", { id: run.id, card: "a1", allow: true, always: true });
    expect((await answer({ card: "q1", choice: "Near-white" })).content[0]!.text).toContain("answered already");

    // The next report hands both over, once; the one after, with the question gone, closes it.
    expect((await ok(runner, "progress", { id: run.id, ...report([question, approval]) })).answers).toEqual([
      { id: "q1", choice: "Blue", text: "a light one" },
      { id: "a1", allow: true, always: true },
    ]);
    expect((await ok(runner, "progress", { id: run.id, ...report([approval]) })).answers).toEqual([]);
    const closed = await detail(p, run.id, (d) => !!d.craft?.cards[0]?.closed);
    expect(closed.craft!.cards).toEqual([
      { ...question, answer: { choice: "Blue", text: "a light one" }, sent: true, closed: true },
      { ...approval, answer: { allow: true, always: true }, sent: true },
    ]);
    expect((await answer({ card: "q1", choice: "Blue" })).content[0]!.text).toContain("isn't waiting on that any more");

    // Only a running craft run takes progress, and what a report holds is checked.
    expect((await call(runner, "progress", { id: run.id, ...report([]), step: "dance" })).content[0]!.text).toContain("must be one of study, build, check, done");
    expect((await call(runner, "progress", { id: run.id, ...report([{ ...question, id: "../x" }]) })).content[0]!.text).toContain("letters, digits");
    expect((await call(runner, "progress", { id: run.id, ...report([], [{ round: 1, check: "web-visual", passed: true, similarity: 140, note: "", images: [], claims: [] }]) })).content[0]!.text).toContain("0 to 100");
    const { id: build } = await ok(runner, "start", { prompt: "Snake" });
    await ok(runner, "claim", { runner: "mini", agents: ["claude-code"] });
    expect((await call(runner, "progress", { id: build, ...report([]) })).content[0]!.text).toContain("isn't a craft run");
  });

  it("keeps a check's pictures as the run's images, for anyone on the file", async () => {
    const file = bakeoff(new DatabaseSync(":memory:"), memoryBlobs());
    const { runner, run } = await claimed(file);
    await ok(runner, "add_image", { id: run.id, name: "round-1-screenshot-1440.png", part: 0, data: PNG });
    const get = (name: string, headers: Record<string, string>) => file.fetch(new Request(`https://actor.local/runs/${run.id}/images/${name}`, { headers }));
    const res = await get("round-1-screenshot-1440.png", agentOf("ada", "viewer"));
    expect([res.status, res.headers.get("content-type")]).toEqual([200, "image/png"]);
    expect(Buffer.from(await res.arrayBuffer()).toString("base64")).toBe(PNG);
    expect((await get("round-1-screenshot-1440.png", {})).status).toBe(403);
    expect((await get("round-1-screenshot-768.png", PAGE)).status).toBe(404);
    expect((await call(runner, "add_image", { id: run.id, name: "../../etc.png", part: 0, data: PNG })).isError).toBe(true);
    expect((await call(runner, "add_image", { id: run.id, name: "page.html", part: 0, data: PNG })).isError).toBe(true);
    for (let i = 2; i <= 60; i++) await ok(runner, "add_image", { id: run.id, name: `p${i}.png`, part: 0, data: PNG });
    expect((await call(runner, "add_image", { id: run.id, name: "p61.png", part: 0, data: PNG })).content[0]!.text).toContain("at most 60 images");
    // Sending one again replaces it rather than counting twice.
    await ok(runner, "add_image", { id: run.id, name: "p60.png", part: 0, data: PNG });
  });
});

describe("Bakeoff's runner on Craft Anything", () => {
  it("reads Craft Anything's activity as output: a step's start and end as one call, what the builder said, and notes", () => {
    const parse = activityParser();
    const entries = parse(recorded.activity);
    expect(entries.slice(0, 4)).toEqual([
      { kind: "note", text: recorded.activity[0] },
      { kind: "note", text: "Opening https://example.com in a private browser…" },
      { kind: "tool", text: "web site open", call: "craft-0" },
      { kind: "result", text: "web site open (23 s)", call: "craft-0" },
    ]);
    expect(entries).toContainEqual({ kind: "text", text: "I built the page in index.html." });
    expect(entries).toContainEqual({ kind: "result", text: "Writing index.html: ok", call: expect.stringMatching(/^craft-/) });
    // Every call ends; the check's own end, which has no start, is a note.
    const calls = entries.filter((e) => e.kind === "tool").map((e) => e.call);
    expect(entries.filter((e) => e.kind === "result").map((e) => e.call).sort()).toEqual([...calls].sort());
    expect(entries.find((e) => e.text.startsWith("Check web-visual"))).toMatchObject({ kind: "note" });
    // Across batches, a call opened in one ends in the next; a program's long line is cut.
    const later = activityParser();
    expect(later(["10:00:00 start web site capture"])).toEqual([{ kind: "tool", text: "web site capture", call: "craft-0" }]);
    expect(later(["10:00:09 FAIL  web site capture: no browser", "10:00:09 ERROR This needs a Chromium-based browser installed."])).toEqual([
      { kind: "result", text: "web site capture: no browser", call: "craft-0", error: true },
      { kind: "note", text: "Error: This needs a Chromium-based browser installed." },
    ]);
    expect(later([`10:00:10 out   ${"x".repeat(600)}`])).toEqual([{ kind: "note", text: `${"x".repeat(499)}…` }]);
  });

  it("reports Craft Anything's step, its questions and its checks with the pictures sent so far", () => {
    const asking = recorded.looks.find((l) => l.show.questions.length)!;
    expect(reportOf(asking.status, asking.show, new Map())).toEqual({
      status: "building",
      label: "Building",
      step: "build",
      note: asking.status.note,
      questions: [{ id: asking.show.questions[0]!.id, kind: "question", title: "Which colour should the box be?", detail: "The original uses a near-white box.", choices: ["Near-white", "Blue"], text: true }],
      checks: [],
    });
    const ready = recorded.looks.at(-1)!;
    const sent = new Map([["checks/round-1/screenshot-1440.png", "round-1-screenshot-1440.png"], ["checks/round-1/screenshot-768.png", ""]]);
    const { step, checks } = reportOf(ready.status, ready.show, sent);
    expect(step).toBe("done");
    expect(checks).toEqual([
      expect.objectContaining({ round: 1, check: "web-visual", passed: true, similarity: expect.closeTo(79.66, 2), images: ["round-1-screenshot-1440.png"], claims: expect.arrayContaining([{ title: "The start page doesn't scroll sideways at 390 px", passed: false, detail: "it's 980 px wide" }]) }),
    ]);
    expect(imageName("checks/round-1/screenshot-390.png")).toBe("round-1-screenshot-390.png");
    expect(imageName("checks/round-1/capture.json")).toBeUndefined();
  });

  it("calls a run done once Craft Anything is Ready and stopped, and failed with its last error once it stopped otherwise", () => {
    const { show } = recorded.looks.at(-1)!;
    const status = (s: Partial<Status>): Status => ({ status: "ready", status_label: "Ready", running: false, waiting: 0, ...s });
    expect(outcome(status({ running: true }), show)).toBeUndefined();
    expect(outcome(status({}), show)).toEqual({});
    expect(outcome(status({ status: "stopped", status_label: "Paused" }), show)).toEqual({ failed: "Craft Anything paused the build." });
    const failedShow = { ...show, conversation: { items: [{ Error: { message: "First." } }, { Step: { step: "study", text: "…" } }, { Error: { message: "This needs a Chromium-based browser installed." } }] } };
    expect(outcome(status({ status: "needs_you", status_label: "Needs you" }), failedShow)).toEqual({ failed: "Craft Anything stopped (Needs you): This needs a Chromium-based browser installed." });
    expect(outcome(status({ status: "needs_you", status_label: "Needs you", note: "Out of turns." }), show)).toEqual({ failed: "Craft Anything stopped (Needs you): Out of turns." });
  });

  it("reads Craft Anything's app/, which isn't a repository, as the run's files, all of it what came after an empty start", () => {
    const app = mkdtempSync(join(tmpdir(), "bakeoff-craft-app-"));
    cleanups.push(() => rmSync(app, { recursive: true, force: true }));
    writeFileSync(join(app, "index.html"), "<!doctype html>\n<h1>Example Domain</h1>\n");
    mkdirSync(join(app, "dist"));
    writeFileSync(join(app, "dist/bundle.js"), "built\n");
    const collect = readFileSync(join(repo, "apps/bakeoff/runner/collect.mjs"), "utf8");
    const read = (start: boolean) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", collect, JSON.stringify({ files: 2000, fileText: 512 * 1024, runText: 6 * 1024 * 1024, final: true, start })], { cwd: app, input: "{}", encoding: "utf8" })) as Built;
    const built = read(true);
    expect(built.files.map((f) => [f.path, f.lines])).toEqual([["index.html", 2]]);
    expect(built.commits.map((c) => [c.subject, c.by])).toEqual([["What the agent left uncommitted", "runner"]]);
    // A second read finds the repository it made, and nothing new.
    expect(read(true).commits).toHaveLength(1);
  });

  it("reads a check's pictures inside the project only: no links, nothing outside it, nothing too big", () => {
    const work = mkdtempSync(join(tmpdir(), "bakeoff-craft-images-"));
    cleanups.push(() => rmSync(work, { recursive: true, force: true }));
    const project = join(work, "project");
    mkdirSync(join(project, "checks/round-1"), { recursive: true });
    writeFileSync(join(project, "checks/round-1/screenshot-390.png"), Buffer.from(PNG, "base64"));
    writeFileSync(join(project, "checks/round-1/big.png"), Buffer.alloc(2048));
    writeFileSync(join(work, "secret.png"), "not yours");
    symlinkSync(join(work, "secret.png"), join(project, "checks/round-1/link.png"));
    // A folder that links out of the project, with a picture in it.
    mkdirSync(join(work, "elsewhere"));
    writeFileSync(join(work, "elsewhere/screenshot.png"), "not yours either");
    symlinkSync(join(work, "elsewhere"), join(project, "checks/round-2"));
    const script = readFileSync(join(repo, "apps/bakeoff/runner/images.mjs"), "utf8");
    const paths = ["checks/round-1/screenshot-390.png", "checks/round-1/big.png", "checks/round-1/link.png", "../secret.png", "checks/round-1/gone.png", "checks/round-2/screenshot.png"];
    const { images } = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script, JSON.stringify({ project, paths, max: 1024 })], { encoding: "utf8" })) as { images: { path: string; data?: string; skipped?: string }[] };
    expect(images).toEqual([
      { path: paths[0], data: PNG },
      { path: paths[1], skipped: "2048 bytes, past 1024" },
      { path: paths[2], skipped: "not a file" },
      { path: paths[3], skipped: "outside the project" },
      { path: paths[4], skipped: "missing" },
      { path: paths[5], skipped: "not a file" },
    ]);
  });

  it("merges a report into the progress: a new question opens a card, an answered one is handed over once", () => {
    const first = merge(undefined, report([question]));
    expect(first).toEqual({ progress: { status: "building", label: "Building", step: "build", cards: [question], checks: [] }, answers: [] });
    const answered: Progress = { ...first.progress, cards: [{ ...question, answer: { choice: "Blue" } }] };
    expect(merge(answered, report([question])).answers).toEqual([{ id: "q1", choice: "Blue" }]);
    expect(merge(merge(answered, report([question])).progress, report([question])).answers).toEqual([]);
    // Closed before it was sent: never handed over.
    expect(merge(answered, report([])).answers).toEqual([]);
  });

  it("goes on without a check's pictures when the file won't keep them, saying so", async () => {
    // A host with no blob storage refuses every picture.
    const host = bakeoff();
    const { p, run, file } = await claimed(host);
    const answering = setInterval(() => {
      const card = (p.documents?.get("default", [String(run.id)]) as Detail | undefined)?.craft?.cards.find((c) => !c.closed && !c.answer);
      if (card) void p.commands.answer(run.id, card.id, { choice: "Near-white" }).catch(() => {});
    }, 20);
    await runCraft(file, run, CLAUDE, { open: (d) => sandbox(d, join(home, "no-blobs.jsonl")), pollMs: 10 });
    clearInterval(answering);
    // Without blob storage there's no app to keep either, so the run fails there, after its build.
    expect((await p.until((s) => s.runs.find((r) => r.id === run.id)?.status !== "running")).runs.find((r) => r.id === run.id)!.error).toContain("Bakeoff couldn't pack the app");
    const { log, craft } = await detail(p, run.id, (d) => d.craft?.step === "done" && d.log.some((e) => e.text.startsWith("Bakeoff couldn't pack")));
    expect(log.map((e) => e.text)).toContainEqual(expect.stringMatching(/^The file didn't keep checks\/round-1\/screenshot-1440\.png: .*keeps no files/));
    expect(craft!.checks[0]!.images).toEqual([]);
  });

  it("redacts a secret wherever Craft Anything's words repeat it: its cards, checks and activity", async () => {
    const host = bakeoff(new DatabaseSync(":memory:"), memoryBlobs());
    const { p, run, file } = await claimed(host);
    const answering = setInterval(() => {
      const card = (p.documents?.get("default", [String(run.id)]) as Detail | undefined)?.craft?.cards.find((c) => !c.closed && !c.answer);
      if (card) void p.commands.answer(run.id, card.id, { choice: "Near-white" }).catch(() => {});
    }, 20);
    // As if the builder had put the token in its question, a check and the page it built.
    await runCraft(file, run, { CLAUDE_CODE_OAUTH_TOKEN: "near-white box" }, { open: (d) => sandbox(d, join(home, "secret.jsonl")), pollMs: 10 });
    clearInterval(answering);
    const { craft, log } = await detail(p, run.id, (d) => d.craft?.step === "done" && d.log.length > 0);
    expect(craft!.cards[0]!.detail).toBe("The original uses a [CLAUDE_CODE_OAUTH_TOKEN].");
    expect(JSON.stringify({ craft, log })).not.toContain("near-white box");
  });

  it("redacts a secret before anything cuts it, so a secret cut short can't slip past", async () => {
    const host = bakeoff(new DatabaseSync(":memory:"), memoryBlobs());
    const { p, run, file } = await claimed(host);
    const answering = setInterval(() => {
      const card = (p.documents?.get("default", [String(run.id)]) as Detail | undefined)?.craft?.cards.find((c) => !c.closed && !c.answer);
      if (card) void p.commands.answer(run.id, card.id, { choice: "Near-white" }).catch(() => {});
    }, 20);
    // Across a card's 4,000 characters and a program's line's 500.
    const secret = "sk-ant-oat01-cut-here-secret";
    await runCraft(file, run, { CLAUDE_CODE_OAUTH_TOKEN: secret }, { open: (d) => sandbox(d, join(home, "cut.jsonl"), `secret:${secret}`), pollMs: 10 });
    clearInterval(answering);
    const { craft, log } = await detail(p, run.id, (d) => d.craft?.step === "done" && d.log.length > 0);
    expect(craft!.cards[0]!.detail).toMatch(/^x{3990}\[CLAUDE/);
    expect(log.some((e) => e.text.startsWith("yyyy"))).toBe(true);
    expect(JSON.stringify({ craft, log })).not.toContain("sk-a");
  });

  it("drives Craft Anything from start to Ready: allows its start, sends its activity and progress, hands over a card's answer, and keeps its pictures, files and app", async () => {
    const blobs = memoryBlobs();
    const host = bakeoff(new DatabaseSync(":memory:"), blobs);
    const { p, run, file } = await claimed(host);
    let work = "";
    const calls = join(home, "answers.jsonl");
    const going = runCraft(file, run, { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-test-token" }, { open: (d) => sandbox((work = d), calls), pollMs: 20 });

    // The card the stand-in's builder asks, answered on the page.
    const asking = await detail(p, run.id, (d) => !!d.craft?.cards.some((c) => !c.closed));
    const card = asking.craft!.cards.find((c) => !c.closed)!;
    expect(card).toMatchObject({ kind: "question", title: "Which colour should the box be?", choices: ["Near-white", "Blue"], text: true });
    await p.commands.answer(run.id, card.id, { choice: "Near-white" });
    await going;

    const done = (await p.until((s) => s.runs.find((r) => r.id === run.id)?.status !== "running")).runs.find((r) => r.id === run.id)!;
    expect(done).toMatchObject({ status: "done", files: 1, app: { name: "example.com", did: DID, size: 6 } });
    const { log, files, commits, craft } = await detail(p, run.id, (d) => d.craft?.step === "done" && d.log.length > 0);
    expect(log.map((e) => e.text)).toEqual(expect.arrayContaining(["Craft Anything, Clean room, rebuilding https://example.com.", "Allowed Craft Anything to start its builder: you queued this run.", "Answered: Near-white", "I built the page in index.html."]));
    expect(log).toContainEqual(expect.objectContaining({ kind: "tool", text: "web site open" }));
    expect(log.some((e) => e.text.includes(`Packed and signed example.com as ${DID}`))).toBe(true);
    expect(craft).toMatchObject({ status: "ready", step: "done", cards: [{ id: card.id, answer: { choice: "Near-white" }, sent: true, closed: true }] });
    expect(craft!.checks[0]!.images).toEqual(["round-1-screenshot-1440.png", "round-1-screenshot-768.png", "round-1-screenshot-390.png"]);
    expect([files.map((f) => f.path), commits]).toEqual([["index.html"], [{ sha: "abcdef1", subject: "What the agent left uncommitted", by: "runner" }]]);
    const image = await host.fetch(new Request(`https://actor.local/runs/${run.id}/images/round-1-screenshot-390.png`, { headers: PAGE }));
    expect(Buffer.from(await image.arrayBuffer()).toString("base64")).toBe(PNG);

    // What Craft Anything was handed; and the run's folder is gone.
    expect(lines(calls)).toEqual([{ tool: "project_inbox_answer", args: { project: `${work}/project`, id: card.id, choice: "Near-white" } }]);
    expect(existsSync(work)).toBe(false);
  });

  it("looks again when a look finds no project for a moment, and fails the run once it stays gone", async () => {
    const host = bakeoff(new DatabaseSync(":memory:"), memoryBlobs());
    const blinking = await claimed(host);
    const answering = setInterval(() => {
      const card = (blinking.p.documents?.get("default", [String(blinking.run.id)]) as Detail | undefined)?.craft?.cards.find((c) => !c.closed && !c.answer);
      if (card) void blinking.p.commands.answer(blinking.run.id, card.id, { choice: "Near-white" }).catch(() => {});
    }, 20);
    await runCraft(blinking.file, blinking.run, { CLAUDE_CODE_OAUTH_TOKEN: "token" }, { open: (d) => sandbox(d, join(home, "blinks.jsonl"), "blinks"), pollMs: 10 });
    clearInterval(answering);
    expect((await blinking.p.until((s) => s.runs.find((r) => r.id === blinking.run.id)?.status !== "running")).runs.find((r) => r.id === blinking.run.id)).toMatchObject({ status: "done" });

    const gone = await claimed(host, { request: "A pomodoro timer" });
    await runCraft(gone.file, gone.run, { CLAUDE_CODE_OAUTH_TOKEN: "token" }, { open: (d) => sandbox(d, join(home, "gone.jsonl"), "gone"), pollMs: 10 });
    const failed = (await gone.p.until((s) => s.runs.find((r) => r.id === gone.run.id)?.status === "failed")).runs.find((r) => r.id === gone.run.id)!;
    expect(failed.error).toContain("isn't a project folder");
  });

  it("stops a run that passes its time limit, and fails it", async () => {
    const host = bakeoff();
    const { p, run, file } = await claimed(host);
    const calls = join(home, "stops.jsonl");
    await runCraft(file, run, { CLAUDE_CODE_OAUTH_TOKEN: "token" }, { open: (d) => sandbox(d, calls, "stuck"), pollMs: 20, timeoutMs: 100 });
    const failed = (await p.until((s) => s.runs.find((r) => r.id === run.id)?.status === "failed")).runs.find((r) => r.id === run.id)!;
    expect(failed.error).toBe("Stopped after 0 minutes.");
    expect(lines(calls)).toEqual([{ tool: "rebuild_stop" }]);
    expect(failed.app).toBeUndefined();
  });
});

describe("appOS Cloud's runner", () => {
  it("runs on an API key or a gateway, never a Claude Code sign-in, within limits it reads from its environment", () => {
    expect(cloudSettings({ ANTHROPIC_API_KEY: "sk-ant-api03-key", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-x" })).toEqual({ error: expect.stringContaining("never uses a Claude Code sign-in") });
    expect(cloudSettings({})).toEqual({ error: expect.stringContaining("ANTHROPIC_API_KEY, or ANTHROPIC_BASE_URL") });
    expect(cloudSettings({ ANTHROPIC_API_KEY: "sk-ant-api03-key", HOME: "/root", APPOS_CONFIG_DIR: "/data" })).toEqual({ claude: { ANTHROPIC_API_KEY: "sk-ant-api03-key" }, concurrency: 2, timeoutMs: 30 * 60_000, tokens: 2_000_000 });
    expect(cloudSettings({ ANTHROPIC_BASE_URL: "https://gateway.example/v1", BAKEOFF_CONCURRENCY: "4", BAKEOFF_RUN_MINUTES: "10", BAKEOFF_RUN_TOKENS: "500000" })).toEqual({ claude: { ANTHROPIC_BASE_URL: "https://gateway.example/v1" }, concurrency: 4, timeoutMs: 10 * 60_000, tokens: 500_000 });
    expect(cloudSettings({ ANTHROPIC_API_KEY: "k", BAKEOFF_CONCURRENCY: "50" })).toEqual({ error: "BAKEOFF_CONCURRENCY is a whole number from 1 to 8." });
    expect(cloudSettings({ ANTHROPIC_API_KEY: "k", BAKEOFF_RUN_TOKENS: "lots" })).toEqual({ error: "BAKEOFF_RUN_TOKENS is a whole number from 10000 to 50000000." });
  });

  it("is never queued anything but a Clean room craft of a web address, and fails one it's handed anyway, before starting anything", async () => {
    const host = bakeoff();
    const owner = await agent(host, agentOf("simon", "owner"));
    expect((await call(owner, "craft", { request: "A pomodoro timer", on: "cloud" })).content[0]!.text).toContain("appOS Cloud rebuilds a web address");
    const { p, run, file } = await claimed(host);
    let opened = false;
    const settings = { claude: { ANTHROPIC_API_KEY: "sk-ant-api03-key" }, concurrency: 1, timeoutMs: 60_000, tokens: 1_000 };
    await runCloud(file, { ...run, craft: { mode: "deep", target: "https://example.com" } }, settings, 1, () => ((opened = true), sandbox(home, join(home, "never.jsonl"))));
    const failed = (await p.until((s) => s.runs.find((r) => r.id === run.id)?.status === "failed")).runs.find((r) => r.id === run.id)!;
    expect([failed.error, opened]).toEqual(["appOS Cloud runs only Clean room crafts: run Deep on this computer.", false]);
    expect(cloudRefusal({ ...run, craft: { mode: "clean" } })).toContain("rebuilds a web address");
    expect(cloudRefusal(run)).toBeUndefined();
  });

  it("gives each of its slots a runner of its own, so one slot's claim doesn't fail another's run", async () => {
    const host = bakeoff();
    const owner = await agent(host, agentOf("simon", "owner"));
    const { id: first } = await ok(owner, "craft", { request: "A copy", target: "https://example.com", on: "cloud" });
    const { id: second } = await ok(owner, "craft", { request: "Another copy", target: "https://example.org", on: "cloud" });
    const claim = (runner: string) => ok(owner, "claim", { runner, agents: ["claude-code"], kinds: ["craft"], on: "cloud" });
    expect((await claim("cloud-mini-1")).run).toMatchObject({ id: first });
    expect((await claim("cloud-mini-2")).run).toMatchObject({ id: second });
    expect((await ok(owner, "list")).runs.map((r: Run) => [r.id, r.status])).toEqual([[second, "running"], [first, "running"]]);
  });

  it("stops a run whose builder passes its token budget, and fails it", async () => {
    const host = bakeoff(new DatabaseSync(":memory:"), memoryBlobs());
    const { p, run, file } = await claimed(host);
    const answering = setInterval(() => {
      const card = (p.documents?.get("default", [String(run.id)]) as Detail | undefined)?.craft?.cards.find((c) => !c.closed && !c.answer);
      if (card) void p.commands.answer(run.id, card.id, { choice: "Near-white" }).catch(() => {});
    }, 20);
    const calls = join(home, "budget.jsonl");
    await runCraft(file, run, { ANTHROPIC_API_KEY: "sk-ant-api03-test-key" }, { open: (d) => sandbox(d, calls), pollMs: 10, tokens: 20 });
    clearInterval(answering);
    const failed = (await p.until((s) => s.runs.find((r) => r.id === run.id)?.status === "failed")).runs.find((r) => r.id === run.id)!;
    // The recording's builder used 10 tokens in and 20 out.
    expect(failed.error).toBe("Stopped at its budget of 20 tokens (the builder had used 30).");
    expect(lines(calls)).toContainEqual({ tool: "rebuild_stop" });
    expect(failed.app).toBeUndefined();
  });
});
