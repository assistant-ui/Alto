#!/usr/bin/env node
// trajectory-tail: a coding agent's session (Claude Code's, Antigravity's, Codex's: agents.ts), live, as a transcript, on
// this machine.
//
//   trajectory-tail watch [<session id | log path>] [--port 4417] [--subagents]
//       Serves the session at http://127.0.0.1:<port>: a trace host (host.ts) and a tailer (tailer.ts) sending it the
//       session's files as they grow. With no session, it follows the current folder's newest Claude Code log in
//       ~/.claude/projects/<project>, switching when a newer log appears. The project name is the absolute path
//       with each character outside [A-Za-z0-9] replaced by a dash (over 200 characters: the first 200, a dash and a
//       hash of the path). For example, running `watch`
//       from ~/.nomos/coordinator shows nom's live session. Read-only: the logs are opened for reading, never
//       locked or written; nothing of them leaves this machine or is kept on disk.
//       With --port 0, the OS picks a port once and the viewer keeps that URL across sessions.
//       The viewer shows the session's own log. --subagents, here and in serve, reads its subagents' too: a running
//       task's words then show on the parent's calls, and the totals count their steps and tokens.
//   trajectory-tail serve [--port 4417] [--warm <name>=<project folder | session JSON>]… [--subagents]
//       Many sessions on one port, for this machine's server to pass on (serve.ts): /<name>/ for each warm trace
//       (`--warm nom=~/Library/Application\ Support/nomOS\ Server/nom-session.json`: nom's session as nomOS Server
//       names it), /<session id>/ for any other session on this machine (any of the three agents'), on demand. TRAJECTORY_TAIL_TOKEN, when set,
//       is the bearer token every request must carry.
//   trajectory-tail verify <log path> [--slice <MB>] [--runs 3] [--rewind 0.5 [--revive]] [--seed 1]
//       Checks that the log read in chunks cut at random gives the document the whole log gives (verify.ts).
//
// Runs from source on Node 24+ (type stripping): `node packages/trajectory-tail/src/cli.ts watch`.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { defaultStores, findSession, kinds, sessionOfLog, type Found } from "./agents.ts";
import { listen } from "./host.ts";
import { newestLog, serveTraces } from "./serve.ts";
import { tail } from "./tailer.ts";
import { createTrace } from "./trace.ts";
import { verify } from "./verify.ts";

const stores = defaultStores();
const { projects } = stores;
const here = import.meta.dirname;
const viewer = resolve(here, "../viewer/dist");
const fonts = resolve(here, "../../ui/fonts");

/** A session by its id, or its log by its path in one of the agents' stores. */
function sessionOf(arg: string): Found {
  if (isAbsolute(arg) || arg.endsWith(".jsonl")) {
    const log = resolve(arg);
    const roots: [string, Found["kind"]][] = [[projects, kinds["claude-code"]], [stores.antigravity, kinds["antigravity-cli"]], ...stores.codexHomes().map((h): [string, Found["kind"]] => [h, kinds.codex])];
    for (const [root, kind] of roots) {
      if (!log.startsWith(`${root}/`)) continue;
      const role = kind.roleOf(log.slice(root.length + 1));
      if (!role?.log) continue;
      if (role.role !== "main")
        throw new Error(
          `${log} is a subagent's log, and the viewer shows only a session's own. To see the parent session's: \`trajectory-tail watch ${role.session}\`.`,
        );
      const file = statSync(log, { throwIfNoEntry: false });
      if (file && !file.isFile())
        throw new Error(`${log} isn't a regular file. Pass a session ID or log file.`);
      return { kind, root, log };
    }
    throw new Error(`${log} isn't a session log in Claude Code's, Antigravity's or Codex's folders`);
  }
  const found = findSession(stores, arg);
  if (!found) throw new Error(`no session ${arg} of Claude Code, Antigravity or Codex on this machine`);
  return found;
}

/** Builds the viewer when it's missing or was built from another commit (the stamp in dist). */
function buildViewer() {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: here, encoding: "utf8" });
  const commit = head.status === 0 ? head.stdout.trim() : undefined;
  const stamp = join(viewer, ".built-from");
  const built = existsSync(join(viewer, "index.html")) && (!commit || (existsSync(stamp) && readFileSync(stamp, "utf8") === commit));
  if (built) return;
  process.stdout.write("Building the viewer…\n");
  const run = spawnSync("pnpm", ["exec", "vite", "build", "-c", "viewer/vite.config.ts"], { cwd: resolve(here, ".."), stdio: "inherit" });
  if (run.status !== 0) throw new Error("the viewer didn't build");
  if (commit) writeFileSync(stamp, commit);
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65535)
    throw new Error("--port must be an integer from 0 to 65535. Use decimal digits only.");
  return port;
}

async function serveCommand(args: string[]) {
  const { values } = parseArgs({ args, options: { port: { type: "string", default: "4417" }, warm: { type: "string", multiple: true, default: [] }, subagents: { type: "boolean", default: false } } });
  const warm: Record<string, string> = Object.create(null);
  for (const w of values.warm) {
    const at = w.indexOf("=");
    if (at < 1) throw new Error(`--warm ${w}: <name>=<project folder | session JSON>`);
    const name = w.slice(0, at);
    const source = w.slice(at + 1);
    if (!source)
      throw new Error(
        `--warm ${name}= requires a project folder or session JSON file. Use "." for the current folder.`,
      );
    if (name in warm) throw new Error(`Duplicate --warm name "${name}". Use each name only once.`);
    warm[name] = resolve(source.replace(/^~(?=\/|$)/, homedir));
  }
  const port = parsePort(values.port);
  buildViewer();
  const served = await serveTraces({ port, stores, viewer, fonts, warm, subagents: values.subagents, token: process.env.TRAJECTORY_TAIL_TOKEN || undefined, log: (line) => process.stdout.write(`${line}\n`) });
  process.stdout.write(`trajectory-tail: serving at ${served.url}${Object.keys(warm).length ? ` (${Object.keys(warm).map((n) => `/${n}/`).join(", ")}, /<session id>/)` : " (/<session id>/)"}\n`);
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => void served.close().finally(() => process.exit(0)));
}

async function watch(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { port: { type: "string", default: "4417" }, subagents: { type: "boolean", default: false } } });
  if (positionals.length > 1 || positionals[0]?.trim() === "")
    throw new Error("watch accepts at most one nonempty session ID or log path.");
  let port = parsePort(values.port);
  buildViewer();
  const follow = positionals[0] === undefined;
  const find = (): Found | undefined => {
    if (!follow) return sessionOf(positionals[0]!);
    const log = newestLog(projects, process.cwd());
    return log ? { kind: kinds["claude-code"], root: projects, log } : undefined;
  };
  let current: { log: string; close: () => Promise<void> } | undefined;
  const start = async (found: Found) => {
    const { kind, root, log } = found;
    const session = sessionOfLog(found);
    const trace = createTrace(session, kind);
    const host = await listen(trace, { port, viewer, fonts });
    if (follow && port === 0) port = Number(new URL(host.url).port);
    const tailer = tail({ url: host.url, token: host.token, root, log, parts: kind.parts(log, values.subagents), onError: (error) => process.stderr.write(`trajectory-tail: a chunk failed (${error instanceof Error ? error.message : "unknown"}); sending again\n`) });
    process.stdout.write(`Session ${session}: ${host.url}\n`);
    current = { log, close: async () => (tailer.close(), await host.close()) };
  };
  const first = find();
  if (!first) throw new Error(`no session log for ${process.cwd()} under ${projects}`);
  await start(first);
  if (follow) {
    // The project's next session (nom restarts daily): the page reconnects and gets it.
    setInterval(async () => {
      const next = find();
      if (!next || next.log === current?.log) return;
      await current?.close();
      await start(next);
    }, 30_000);
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "watch") return watch(args);
  if (command === "serve") return serveCommand(args);
  if (command === "verify") {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { slice: { type: "string" }, runs: { type: "string", default: "3" }, rewind: { type: "string" }, revive: { type: "boolean", default: false }, seed: { type: "string", default: "1" } } });
    const numeric = (value: string) => (value.trim() ? Number(value) : NaN);
    const runs = numeric(values.runs);
    const slice = values.slice === undefined ? undefined : Math.ceil(numeric(values.slice) * 1e6);
    const rewind = values.rewind === undefined ? undefined : numeric(values.rewind);
    const seed = numeric(values.seed);
    if (!Number.isSafeInteger(runs) || runs < 1)
      throw new Error(`--runs must be a positive integer up to ${Number.MAX_SAFE_INTEGER}.`);
    if (slice !== undefined && (!Number.isFinite(slice) || slice <= 0))
      throw new Error("--slice must be a positive, finite number of MB.");
    if (rewind !== undefined && (!Number.isFinite(rewind) || rewind < 0 || rewind > 1))
      throw new Error("--rewind must be a number between 0 and 1 inclusive.");
    if (values.revive && rewind === undefined) throw new Error("--revive requires --rewind.");
    if (!Number.isInteger(seed)) throw new Error("--seed must be a finite integer.");
    if (positionals.length !== 1 || !positionals[0])
      throw new Error("verify requires exactly one log path.");
    const log = resolve(positionals[0]);
    const ok = await verify({ log, runs, slice, rewind, seed, revive: values.revive });
    process.exit(ok ? 0 : 1);
  }
  process.stderr.write("trajectory-tail watch [<session id | log path>] [--port 4417] [--subagents]\ntrajectory-tail serve [--port 4417] [--warm <name>=<project folder | session JSON>]… [--subagents]\ntrajectory-tail verify <log path> [--slice <MB>] [--runs 3] [--rewind <0..1> [--revive]] [--seed 1]\n");
  process.exit(2);
}

main().catch((error: unknown) => {
  process.stderr.write(`trajectory-tail: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
