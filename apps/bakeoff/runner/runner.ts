// bakeoff-runner: runs a Bakeoff file's queued runs on this machine, one at a time, each in a container of its own.
//
//   bakeoff-runner <the Bakeoff file's link>        CLAUDE_CODE_OAUTH_TOKEN in its environment: the agent's account;
//                                                    ANTHROPIC_API_KEY for craft runs (keyproxy.ts), and
//                                                    BAKEOFF_RUN_TOKENS, each craft run's budget (2,000,000)
//   bakeoff-runner --kind cloud <link>               Alto Cloud's runner: craft runs queued for Alto Cloud only,
//                                                    paid from ANTHROPIC_API_KEY through the key proxy (cloud.ts);
//                                                    signed out, it signs in first, its link and code in its output
//   bakeoff-runner copy <from link> <to link>        copies one file's ended runs into another (copyRuns), to move
//                                                    a file to another host
//
// It is an agent on the file like any other: signed in as the Alto CLI is on this machine (packages/cli's
// sign-in, the owner's), it calls the file's MCP tools (backend/src/host.ts). It waits for `queued` on the file's event
// stream (statewire's events/stream), claims the oldest queued run, and for each run:
//
//   1. makes an empty folder for it, and runs the sandbox (Dockerfile, firewall.sh, sandbox.sh) on it: a container
//      that sees only that folder and the internet, where the agent starts in an empty repository with one empty
//      commit and runs on exactly the prompt, on the run's model and effort, to its end, as `node` with no
//      capabilities, with no credential but the agent's own: Claude Code's token in its environment, or Antigravity's
//      sign-in (agy's, from this Mac's keychain) as a file mounted read-only, written for that run alone and deleted
//      when it ends;
//   2. sends the agent's output (its stream-json, cut to text, tool calls, their results and notes) as it comes, with
//      `log`, and the working tree so far, after each tool result and every SNAPSHOT_MS, with `add_files`: read in a
//      container of its own, with no network and no token (collect.mjs), and only what changed since the last send.
//      With it goes the run's trace, the agent's own session files, with `add_trace`: the agent keeps its store
//      (Claude Code's ~/.claude/projects, Antigravity's brain/) in a folder of the run's beside its repository, mounted
//      at /trace (sandbox.sh), which the same container reads;
//   3. once the agent ends, reads what it built the same way: whatever the agent left uncommitted is committed, and
//      every file at HEAD, which from an empty start is the whole diff, replaces the files so far (again only what
//      changed), and the rest of the trace goes; then `finish`, done or failed. The folders are deleted.
//
// A convert run (a run's Play: run.from is the run it converts) is the same, but for three things: its repository
// starts as the files of the run it converts (seed.mjs), its agent also gets Alto's kit read-only at /alto (kit.ts),
// and before `finish` the app the agent left in dist/ is packed and signed, in a container with no network and no
// token, as the did:key of a key made there for that run alone (sign.mjs), and goes to the file with `add_app`.
//
// A run from a base (run.base) is a build run whose repository starts as the base's files, in its first commit: an
// ended run's, as a convert run's (seed.mjs), or a public git repository's, fetched over https in a container of its
// own behind the run's firewall, as `node`, with no token, no hook and the 5-minute timer (base.sh). The commit it
// fetched goes to the file with the first `log`, so the run says exactly what it started from.
//
// A craft run is Craft Anything rebuilding a target from the prompt, driven over its MCP server in the run's
// container (craft.ts). It never holds a credential of the runner's: its Claude Code reaches Claude through the
// runner's key proxy (keyproxy.ts) with a token for that run alone, and without ANTHROPIC_API_KEY a craft run fails.
//
// Nothing of the run's is ever read on this machine itself: a repository can hold links and git settings that would
// reach outside it. An agent's credential never leaves this machine but into its run's container; any copy of it in
// what a run sends (its output, files and trace, their paths and titles too) is replaced before it is sent, and a path
// that held one is tagged so it stays its own (redactPath). Antigravity runs only where agy is signed in on this
// Mac: the runner says which agents it runs at each claim, and the file's page offers those. Docker (OrbStack on the
// Mac) runs the containers.
//
// Its command line is bin.ts. Built into one file with `pnpm exec vite build -c apps/bakeoff/runner/vite.config.ts`:
// dist/bakeoff-runner.mjs, which runs from anywhere.
// It runs for good, so run it under a supervisor that restarts it, with the token from a secret store. On Simon's Mac
// mini it is the launchd job com.yonom.bakeoff-runner (~/Library/LaunchAgents), which runs
// `node ~/.bakeoff/bakeoff-runner.mjs <link>` with CLAUDE_CODE_OAUTH_TOKEN (and, for craft runs, ANTHROPIC_API_KEY) and
// logs to ~/.bakeoff/runner.log; `launchctl bootout gui/$(id -u)/com.yonom.bakeoff-runner` stops it. A run it was
// running when it stopped fails at its next claim, and its next start removes that run's folders, sign-in and container
// (sweep).
import { execFileSync, spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Client } from "@modelcontextprotocol/client";
import { SignedOut } from "../../../packages/cli/src/auth.ts";
import { connect } from "../../../packages/cli/src/mcp/app.ts";
import { LIMITS, type Commit, type Detail, type Entry, type File, type Run, type SetupRan, type TracePart } from "../shared/runs.ts";
import dockerfile from "./Dockerfile?raw";
import firewall from "./firewall.sh?raw";
import sandbox from "./sandbox.sh?raw";
import commands from "./commands.bash?raw";
import io from "./io.c?raw";
import collect from "./collect.mjs?raw";
import seed from "./seed.mjs?raw";
import baseScript from "./base.sh?raw";
import setupScript from "./setup.mjs?raw";
import sign from "./sign.mjs?raw";
import { IGNORED } from "./ignored.ts";
import { HOME, ensureKit } from "./kit.ts";
import pkg from "./package.json" with { type: "json" };

/** How long a run may take before its container is stopped. */
const TIMEOUT_MS = 45 * 60_000;
/**
 * The longest line of the agent's output a run may write: readline holds a line until its newline, so a run that
 * writes past V8's string cap without one would crash the runner. Past this, the run is stopped.
 */
const LINE_MAX = 10 * 1024 * 1024;
/** How much of a tool's result the output keeps: enough to see what happened, not every file it read. */
const RESULT_MAX = 2_000;
/** How often the output goes to the file while the agent (or Craft Anything) runs. */
export const FLUSH_MS = 2_000;
/**
 * How often the working tree goes to the file while the agent works, besides after each tool result; and the least time
 * between two reads of it, so a burst of tool calls costs one.
 */
const SNAPSHOT_MS = 25_000;
const SNAPSHOT_GAP_MS = 5_000;
/** A batch of files under the cloud's 1 MB request cap. */
const BATCH_BYTES = 700 * 1024;
/** One piece of a trace file, in UTF-8 bytes as JSON: a batch of one stays under the cap. */
const TRACE_PIECE_BYTES = 600 * 1024;
/**
 * How long one wait for `queued` holds its stream before the runner claims again anyway: a stream can outlive the
 * file's instance it was opened on (a host replacing it for a new build or a release keeps it running on the old one
 * a while), and then hears nothing of what the new one queues.
 */
const WAIT_MS = 2 * 60_000;
export const IMAGE = `bakeoff-agent:${createHash("sha256").update(dockerfile).digest("hex").slice(0, 12)}`;
export const RUNS = join(HOME, "runs");
const SECRETS = join(HOME, "secrets");
/** Where a convert run's containers see Alto's kit (kit.ts), read-only. Its agent is told so (runOne), and sign.mjs too. */
export const KIT_MOUNT = "/alto";
/** A run's folder on this machine, its container's name, and (Antigravity's) its sign-in's folder: each names this runner's pid, so a later runner can tell what a stopped one left (sweep). */
export const runDir = (run: Pick<Run, "id">) => join(RUNS, `run-${run.id}-${process.pid}`);
/** The runs going on in this runner, by folder: how to stop each, saying why (watchDisk, or cancel through the file). */
export const live = new Map<string, (why: string) => void>();
/**
 * The free space a runner keeps where its runs' folders are (BAKEOFF_MIN_FREE_MB, 2,048 unless set, and a twentieth of
 * the inodes): with less, it claims no run and stops the live run whose folder is largest. A run writes without limit,
 * and others share the disk; an empty file costs an inode and next to no bytes, and a filesystem with a fixed count
 * (ext4) can run out of them with its bytes nearly all free. One that makes them as needed counts 0.
 */
const minFree = () => Number(process.env.BAKEOFF_MIN_FREE_MB || 2048) * 1024 * 1024;
const lowOnDisk = () => {
  const { bavail, bsize, files, ffree } = statfsSync(HOME);
  return bavail * bsize < minFree() || (files > 0 && ffree < files / 20);
};
/** How often a runner looks at its free space, with runs going or a claim waiting on it. */
const DISK_MS = 10_000;
/** Stops the live run with the largest folder whenever free space is under the floor. */
export function watchDisk() {
  mkdirSync(RUNS, { recursive: true });
  setInterval(async () => {
    if (!live.size || !lowOnDisk()) return;
    const sized = await Promise.all([...live.keys()].map(async (dir) => ({ dir, kb: await helper("du", ["-sk", dir], "").then((out) => Number.parseInt(out, 10) || 0, () => 0) })));
    const largest = sized.reduce((a, b) => (b.kb > a.kb ? b : a));
    say(`Under ${minFree() / 1024 / 1024} MB, or a twentieth of the inodes, free: stopping the run in ${largest.dir}, the largest (${largest.kb} KB).`);
    live.get(largest.dir)?.(`Stopped: the runner's disk was nearly full, and this run's folder was the largest (${Math.round(largest.kb / 1024)} MB).`);
  }, DISK_MS).unref();
}
export const containerName = (run: Pick<Run, "id">) => `bakeoff-${run.id}-${process.pid}`;
/** A container's limits: a run's sandbox's, and each of the runner's own containers' (script). */
const CONTAINER_LIMITS = ["--memory", "8g", "--cpus", "4", "--pids-limit", "4096"];
/** A run's sandbox: NET_ADMIN for its firewall (firewall.sh), no IPv6 for the firewall to miss, and its limits. */
export const SANDBOX = ["--cap-add", "NET_ADMIN", "--sysctl", "net.ipv6.conf.all.disable_ipv6=1", ...CONTAINER_LIMITS];
/** Claude Code's settings wherever it runs: no claude.ai MCP servers, no updates. */
export const CLAUDE_SETTINGS = { ENABLE_CLAUDEAI_MCP_SERVERS: "false", DISABLE_AUTOUPDATER: "1" };
/** Claude Code's token (from the runner's environment) and settings, for a container where a build or convert run runs. */
export const CLAUDE_ENV = ["-e", "CLAUDE_CODE_OAUTH_TOKEN", ...Object.entries(CLAUDE_SETTINGS).flatMap(([name, value]) => ["-e", `${name}=${value}`])];
/** The shell a run's container starts with: its firewall, then its own script. */
export const withFirewall = (script: string) => `${firewall}\n${script}`;


type Result = { content?: { type: string; text?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

export const say = (line: string) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The file's MCP server, reconnected once when a call fails (an app token lasts an hour; a run can outlast one). */
export class Bakeoff {
  #client: Client | undefined;
  readonly open: () => Promise<Client>;
  constructor(open: () => Promise<Client>) {
    this.open = open;
  }

  async call<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        this.#client ??= await this.open();
        const result = (await this.#client.callTool({ name, arguments: args })) as Result;
        if (result.isError || !result.structuredContent) throw new Refused(result.content?.map((c) => c.text ?? "").join("\n") || `${name} answered nothing.`);
        return result.structuredContent as T;
      } catch (error) {
        if (error instanceof Refused || error instanceof SignedOut || attempt > 0) throw error;
        await this.close();
      }
    }
  }

  /**
   * Waits for `queued` after `cursor`, up to `ms`, and answers the cursor to pass next. Over the file's event stream
   * (statewire's events/stream), not wait_for_events: a stream's answer starts at once, where wait_for_events answers
   * only when an event comes or 25 s pass, just under the 30 s after which a personal host stops the call, and the whole
   * LiveWorker with it.
   */
  async queued(cursor: string | undefined, ms: number): Promise<string | undefined> {
    const client = (this.#client ??= await this.open());
    const stop = new AbortController();
    let next = cursor;
    const heard = new Promise<void>((resolve) => {
      // The stream's notifications: active and heartbeat carry the cursor, event the occurrence (and its cursor).
      client.fallbackNotificationHandler = async ({ method, params }) => {
        const at = (params as { cursor?: unknown } | undefined)?.cursor;
        if (typeof at === "string") next = at;
        if (method === "notifications/events/event" || method === "notifications/events/error") resolve();
        // A first stream (no cursor) starts at the file's head: a run queued between the claim and now is behind it, so
        // the runner claims once more from here.
        if (method === "notifications/events/active" && cursor === undefined && typeof at === "string") resolve();
      };
    });
    const timer = setTimeout(() => stop.abort(), ms);
    const stream = client.request(
      { method: "events/stream", params: { name: "queued", arguments: {}, ...(cursor && { cursor }) } } as never,
      ANY as never,
      { signal: stop.signal, timeout: ms + 60_000 },
    );
    try {
      await Promise.race([
        heard,
        stream.then(
          () => {},
          (error: unknown) => {
            if (!stop.signal.aborted) throw error;
          },
        ),
      ]);
    } finally {
      clearTimeout(timer);
      stop.abort();
      client.fallbackNotificationHandler = undefined;
    }
    return next;
  }

  async close() {
    await this.#client?.close().catch(() => {});
    this.#client = undefined;
  }
}
/** A Standard Schema that takes any answer: events/stream's own, which comes only as its stream ends. */
const ANY = { "~standard": { version: 1, vendor: "bakeoff", validate: (value: unknown) => ({ value }) } };
/** The file answered a call with an error: what was sent is at fault, not the connection. */
export class Refused extends Error {}

export type Sent = Omit<Entry, "at">;
/**
 * Sends entries to a running run's log (with the model the agent said it runs on, if any). A batch the file refuses is
 * split in halves until each refused entry is alone, so one entry it won't take doesn't lose the rest. Answers how
 * many it refused and the file's reason; any other failure throws, with the entries not yet sent. Resending is
 * output()'s: it sends a chunk that failed so again with the same ticket, which the file takes as the same call.
 */
async function sendLog(file: Pick<Bakeoff, "call">, id: number, entries: Sent[], ticket: string, model?: string): Promise<{ refused: number; why?: string }> {
  try {
    const { stop } = await file.call<{ stop?: true }>("log", { id, entries, ...(model && { model }), ticket });
    // Someone on the file stopped the run (cancel).
    if (stop) live.get(runDir({ id }))?.("Stopped.");
    return { refused: 0 };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    if (entries.length <= 1) return { refused: entries.length, why: error.message };
    const half = Math.ceil(entries.length / 2);
    // The halves' tickets follow from the whole's, so sent again they are the same calls.
    const first = await sendLog(file, id, entries.slice(0, half), `${ticket}a`, model);
    const second = await sendLog(file, id, entries.slice(half), `${ticket}b`, first.refused === half ? model : undefined);
    return { refused: first.refused + second.refused, ...((first.why ?? second.why) !== undefined && { why: first.why ?? second.why }) };
  }
}

/** `text` with every copy of each secret replaced by its name. */
export const redactor =
  (secrets: Record<string, string>) =>
  (text: string): string =>
    Object.entries(secrets).reduce((t, [name, secret]) => (secret.length >= 8 ? t.replaceAll(secret, `[${name}]`) : t), text);
/**
 * The agent's stderr as the runner keeps it: `tail` with `chunk` added, redacted whole and then cut to its last `keep`
 * characters. Redacting before the cut means a token across the cut is gone before the cut can leave a piece of it.
 */
export const stderrTail = (redact: (text: string) => string, tail: string, chunk: string, keep = 4000): string =>
  redact(tail + chunk).slice(-keep);
/** The key of redactPath's tags: this runner's own and never in a container, so an agent can't name a path after another's tag. */
const PATH_TAG_KEY = randomBytes(32);
/**
 * `path` with `redact` applied. A path it changes ends in `~` and a tag of the whole, so two paths that redact alike
 * (one with a secret, one named after its redaction) stay two, and a path is sent as the same one each time.
 */
const redactPath = (redact: (text: string) => string, path: string): string => {
  const out = redact(path);
  return out === path ? path : `${out}~${createHmac("sha256", PATH_TAG_KEY).update(path).digest("hex").slice(0, 12)}`;
};
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const cut = (text: string, max: number) => ([...text].length <= max ? text : `${[...text].slice(0, max - 1).join("")}…`);

/** One stream-json line of Claude Code as the output's entries. */
function entriesOf(line: string): Omit<Entry, "at">[] {
  let event: any;
  try {
    event = JSON.parse(line);
  } catch {
    return line.trim() ? [{ kind: "note", text: line }] : [];
  }
  if (event.type === "system" && event.subtype === "init") return [{ kind: "note", text: `Claude Code ${event.claude_code_version ?? ""}, ${event.model ?? "its default model"}`.replace("  ", " ") }];
  if (event.type === "assistant") {
    return (event.message?.content ?? []).flatMap((part: any): Omit<Entry, "at">[] => {
      if (part.type === "text" && part.text?.trim()) return [{ kind: "text", text: part.text }];
      if (part.type === "tool_use") {
        const title = part.input?.description;
        return [{ kind: "tool", text: toolText(part.name, part.input ?? {}), ...(typeof part.id === "string" && { call: part.id }), ...(typeof title === "string" && title.trim() && { title: cut(title, LIMITS.title) }) }];
      }
      return [];
    });
  }
  if (event.type === "user") {
    return (event.message?.content ?? []).flatMap((part: any): Omit<Entry, "at">[] => {
      if (part.type !== "tool_result") return [];
      const text = typeof part.content === "string" ? part.content : (part.content ?? []).map((c: any) => c.text ?? "").join("\n");
      return [{ kind: "result", text: cut(text, RESULT_MAX), ...(typeof part.tool_use_id === "string" && { call: part.tool_use_id }), ...(part.is_error && { error: true as const }) }];
    });
  }
  if (event.type === "result") {
    const parts = [event.is_error ? `Ended with an error: ${event.subtype}` : "Finished", event.num_turns && plural(event.num_turns, "turn"), event.duration_ms && `${Math.round(event.duration_ms / 1000)}s`];
    return [{ kind: "note", text: parts.filter(Boolean).join(", ") }];
  }
  return [];
}

function toolText(name: string, input: Record<string, unknown>): string {
  const shown = [
    input.command, input.file_path, input.path, input.pattern, input.url, input.description,
    // Antigravity's tools' parameters.
    input.CommandLine, input.AbsolutePath, input.Path, input.TargetFile, input.Url, input.Query, input.Pattern, input.SearchPath,
  ].find((v) => typeof v === "string");
  return `${name} ${typeof shown === "string" ? shown : JSON.stringify(input)}`;
}

/** What one line of an agent's stream-json says: the output's entries, the model it runs on, and why it failed. */
type Parsed = { entries: Omit<Entry, "at">[]; model?: string; failed?: string };

/** Claude Code's stream-json, a line at a time. */
const claudeParser = () => (line: string): Parsed => {
  const parsed: Parsed = { entries: entriesOf(line) };
  try {
    const event = JSON.parse(line);
    if (event.type === "system" && event.subtype === "init" && typeof event.model === "string") parsed.model = event.model;
    if (event.type === "result" && event.is_error) parsed.failed = `The agent ended with an error (${event.subtype}).`;
  } catch {
    // Not JSON: a note already.
  }
  return parsed;
};

/**
 * The agent's stream-json, a line at a time, each redacted before it is parsed: parsing cuts a result or a title, and a
 * secret cut short there can't be found after.
 */
export const agentLines = (antigravity: boolean, redact: (text: string) => string) => {
  const parse = antigravity ? antigravityParser() : claudeParser();
  return (line: string): Parsed => parse(redact(line));
};

/** A step of Antigravity's that has ended (agy's step states). */
const ENDED = new Set(["DONE", "ERROR", "FAILED", "CANCELED", "CANCELLED"]);

/**
 * Antigravity's stream-json (agy -p --output-format stream-json), a line at a time: init (its model), step_update for
 * each step (agent_response: what it says, a text_delta at a time; tool: a call, then its output once it ends), and
 * result. What it says is one text entry once its step ends; a tool call is a tool entry, then a result with the same
 * call (`step-<index>`).
 */
function antigravityParser(): (line: string) => Parsed {
  const said = new Map<number, string>();
  const called = new Set<number>();
  return (line) => {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      return { entries: line.trim() ? [{ kind: "note", text: line }] : [] };
    }
    if (event.event === "init") {
      const model = event.init?.model;
      return { entries: [{ kind: "note", text: `Antigravity, ${typeof model === "string" ? model : "its default model"}` }], ...(typeof model === "string" && { model }) };
    }
    if (event.event === "step_update") {
      const step = event.step_update ?? {};
      const index = Number(step.step_index);
      const ended = ENDED.has(step.state);
      if (step.step_type === "agent_response") {
        if (typeof step.text_delta === "string") said.set(index, (said.get(index) ?? "") + step.text_delta);
        if (!ended) return { entries: [] };
        const text = (said.get(index) ?? "").trim();
        said.delete(index);
        return { entries: text ? [{ kind: "text", text }] : [] };
      }
      if (step.step_type === "tool") {
        const info = step.tool_info ?? {};
        const call = `step-${index}`;
        const entries: Omit<Entry, "at">[] = [];
        if (!called.has(index)) {
          called.add(index);
          entries.push({ kind: "tool", text: toolText(String(step.tool_name ?? info.name ?? "tool"), info.parameters ?? {}), call });
        }
        if (ended) {
          const output = typeof info.output === "string" ? info.output : typeof step.error === "string" ? step.error : "";
          const exit = /^Command exited with code (\d+)/.exec(output);
          const error = step.state !== "DONE" || (exit !== null && exit[1] !== "0");
          entries.push({ kind: "result", text: cut(output, RESULT_MAX), call, ...(error && { error: true as const }) });
        }
        return { entries };
      }
      return { entries: [] };
    }
    if (event.event === "result") {
      const result = event.result ?? {};
      const ok = result.status === "SUCCESS";
      const parts = [ok ? "Finished" : `Ended with an error: ${result.error || result.status}`, result.num_turns && plural(result.num_turns, "turn"), result.duration_seconds && `${Math.round(result.duration_seconds)}s`];
      return { entries: [{ kind: "note", text: parts.filter(Boolean).join(", ") }], ...(!ok && { failed: `The agent ended with an error (${result.error || result.status}).` }) };
    }
    return { entries: [] };
  };
}

/** The keychain item that holds Antigravity's sign-in on this Mac: agy's own (its keyring service and account). */
const AGY_ITEM = ["-s", "gemini", "-a", "antigravity"];

/** Whether this machine has Antigravity's sign-in for a run to use (read nothing of it). */
export const hasAntigravity = (): boolean => {
  if (process.platform !== "darwin") return false;
  try {
    execFileSync("security", ["find-generic-password", ...AGY_ITEM], { stdio: "ignore", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
};

/**
 * Antigravity's sign-in, as agy keeps it in its token file where it finds no keyring (a container): the keychain
 * item's value, which go-keyring stores base64 behind its prefix. Read for one run and never written but to that run's
 * own file.
 */
function antigravityToken(): string {
  const raw = execFileSync("security", ["find-generic-password", ...AGY_ITEM, "-w"], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  const prefix = "go-keyring-base64:";
  return raw.startsWith(prefix) ? Buffer.from(raw.slice(prefix.length), "base64").toString("utf8") : raw;
}

/** The secrets inside agy's token (its tokens' strings), each to redact on its own, and the whole. */
function antigravitySecrets(token: string): Record<string, string> {
  const secrets: Record<string, string> = { ANTIGRAVITY_SIGN_IN: token };
  const walk = (value: unknown, at: string) => {
    if (typeof value === "string" && value.length >= 16 && /token|secret/i.test(at)) secrets[`ANTIGRAVITY_${at.toUpperCase()}`] = value;
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  try {
    walk(JSON.parse(token), "token");
  } catch {
    // Not JSON: the whole is redacted.
  }
  return secrets;
}

function docker(args: string[], input?: string): string {
  return execFileSync("docker", args, { encoding: "utf8", input, maxBuffer: 1 << 30, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
}

/**
 * The most a helper may print: the largest answers are a signed bundle under LIMITS.app as base64 (sign.mjs refuses a
 * larger one itself) and collect's with a near-full trace (traceText of it and runText of file text, JSON-escaped:
 * about 43 MB in ASCII), and a margin.
 */
const HELPER_OUTPUT = Math.ceil(LIMITS.app / 3) * 4 + 1024 * 1024;
/** How long one of the runner's scripts on a run's folder may run: the run controls what it waits on (a git filter). */
export const SCRIPT_MS = 5 * 60_000;
/**
 * What a script's container runs it behind: root's `timeout` kills it past SCRIPT_MS, then it drops to `node` with every
 * capability gone, so the run (a git filter collect runs) can neither signal nor trace the timer.
 */
const LIMITED = ["timeout", "-s", "KILL", String(SCRIPT_MS / 1000), "setpriv", "--reuid=node", "--regid=node", "--init-groups", "--inh-caps=-all", "--bounding-set=-all", "--no-new-privs", "--"];
/** How much past SCRIPT_MS the runner waits on a script's container before it removes the container itself. */
const SCRIPT_GRACE_MS = 30_000;
/** How much of a helper's stderr is kept, from its end, for a failure to say. */
const HELPER_ERRORS = 4096;
/** How long a helper's pipes stay open past its exit, for the last of what it printed. */
const HELPER_DRAIN_MS = 1_000;

/**
 * Runs one of the runner's helpers (a script on a run's folder) without holding up the process: its stdout, given
 * `input`. The run controls what it prints (a git filter in its repository runs on collect's `git add`), so printing
 * past HELPER_OUTPUT fails it, and of its stderr only the last HELPER_ERRORS bytes are kept: neither can stall or
 * crash the runner, whose key proxy every run shares. A failure says what it printed last, not the command (which
 * holds this machine's paths and the script's source).
 */
export function helper(command: string, args: string[], input: string, options: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let size = 0;
    let errors = Buffer.alloc(0);
    let failed: string | undefined;
    const stop = (why: string) => {
      failed ??= why;
      child.kill("SIGKILL");
    };
    const { timeoutMs } = options;
    const timer = timeoutMs ? setTimeout(() => stop(`It ran past ${timeoutMs / 60_000} minutes.`), timeoutMs) : undefined;
    child.stdout.on("data", (chunk: Buffer) => ((size += chunk.length) > HELPER_OUTPUT ? stop(`It printed past ${HELPER_OUTPUT} bytes.`) : out.push(chunk)));
    child.stderr.on("data", (chunk: Buffer) => (errors = Buffer.concat([errors, chunk]).subarray(-HELPER_ERRORS)));
    child.stdin.on("error", () => {}); // It exited before reading it all: its exit says why.
    child.on("error", (error) => (clearTimeout(timer), reject(error)));
    // A process it left running (a git filter's) keeps its pipes open, and "close" waits for them: they're cut a
    // moment after it exits.
    child.on("exit", () => (clearTimeout(timer), setTimeout(() => (child.stdout.destroy(), child.stderr.destroy()), HELPER_DRAIN_MS)));
    child.on("close", (code, signal) => {
      if (code === 0 && !failed) return resolve(Buffer.concat(out).toString("utf8"));
      reject(new Error(failed ?? (errors.toString("utf8").trim().split("\n").slice(-3).join(" ") || `It exited with ${code ?? signal}.`)));
    });
    child.stdin.end(input);
  });
}

/** What is new of a trace file (collect.mjs): the text of its bytes from..to, or hash "binary" for a file left out. */
export interface TraceRead {
  path: string;
  from: number;
  to: number;
  hash: string;
  text?: string;
}
/** Of each trace file, what the run's file holds: the bytes read, their hash ("" for a log), and its characters there. */
export type Traced = Record<string, [number, string, number]>;

/** The files a run's folder holds (collect.mjs): what changed since `tree`, and the new tree; and what is new of the trace. */
export interface Built {
  files: File[];
  removed: string[];
  tree: Record<string, [string, number, string?]>;
  commits: Commit[];
  more: number;
  trace: TraceRead[];
}
/** collect.mjs's argument: what a run keeps, and whether this is the last read (and of a folder that isn't a repository yet). */
export const collectArgs = (final: boolean, start = false) => JSON.stringify({ files: LIMITS.files, fileText: LIMITS.fileText, fileBytes: BATCH_BYTES - 64 * 1024, runText: LIMITS.runText, traceText: LIMITS.trace, traceRecord: LIMITS.traceRecord, ignored: IGNORED, final, start });
/**
 * Reads a run's repository and trace in a container with no network and no token: the working tree so far, or at the
 * end its last commit, and what is new of the trace (none without `traceDir`: a craft run's). With `start`, a folder
 * that isn't a repository yet becomes one first (collect.mjs). `dir` is mounted at /work and the repository is `work`
 * in it.
 */
export const readBuilt = (dir: string, traceDir: string | undefined, tree: Built["tree"], traced: Traced, final: boolean, start = false, work?: string) =>
  script(
    [collect, collectArgs(final, start)],
    JSON.stringify({ tree, trace: Object.fromEntries(Object.entries(traced).map(([path, [bytes, hash]]) => [path, [bytes, hash]])) }),
    ["-v", `${dir}:/work`, ...(traceDir ? ["-v", `${traceDir}:/trace:ro`] : [])],
    undefined,
    work,
  ).then((out) => JSON.parse(out) as Built);

/**
 * Sends what is new of the trace with add_trace (`redact` applied to each path, and to each text before it is cut into
 * parts), in batches under the request cap, and keeps `traced` in step with what the file holds: a file's bytes count
 * as sent only once all of its parts are. A part the file already has (a resend) it skips.
 */
export async function sendTrace(file: Pick<Bakeoff, "call">, id: number, reads: TraceRead[], traced: Traced, redact: (text: string) => string): Promise<void> {
  const parts: TracePart[] = [];
  /** After which part each read is all sent: then its file's bytes count. */
  const ends = new Map<number, () => void>();
  for (const r of reads) {
    if (r.text === undefined) {
      traced[r.path] = [r.to, r.hash, traced[r.path]?.[2] ?? 0];
      continue;
    }
    const text = redact(r.text);
    const at = r.from === 0 ? 0 : (traced[r.path]?.[2] ?? 0);
    const path = redactPath(redact, r.path);
    for (const [i, piece] of pieces(text)) parts.push({ path, at: at + i, text: piece });
    ends.set(parts.length - 1, () => void (traced[r.path] = [r.to, r.hash, at + text.length]));
  }
  let sent = 0;
  await inBatches(parts, async (batch) => {
    await file.call("add_trace", { id, parts: batch });
    for (let i = sent; i < sent + batch.length; i++) ends.get(i)?.();
    sent += batch.length;
  });
}

/**
 * A run's output on its way to the file: entries pushed to `pending` go at each `flush`, one send at a time, in order,
 * each redacted (its text, title and call) and cut to what an entry holds, up to what a run keeps (with the model the
 * agent said it runs on, set with `model`, redacted too). What the file refuses is told on the run in a note; what
 * couldn't be sent for another reason (the connection) goes back to be sent at the next one.
 */
export function output(file: Pick<Bakeoff, "call">, id: number, redact: (text: string) => string) {
  const pending: Sent[] = [];
  let model: string | undefined;
  let sent = 0;
  /** A chunk whose send failed without an answer, with its ticket: sent first at the next flush, as the same call. */
  let unsure: { chunk: Sent[]; ticket: string } | undefined;
  let sending = Promise.resolve();
  const flush = () =>
    (sending = sending.then(async () => {
      const batch = pending.splice(0).slice(0, Math.max(0, LIMITS.entries - sent - (unsure?.chunk.length ?? 0))).map((e) => ({ ...e, text: cut(redact(e.text), LIMITS.entry), ...(e.call !== undefined && { call: redact(e.call) }), ...(e.title !== undefined && { title: cut(redact(e.title), LIMITS.title) }) }));
      const chunks: { chunk: Sent[]; ticket: string }[] = unsure ? [unsure] : [];
      unsure = undefined;
      for (let i = 0; i < batch.length; i += 100) chunks.push({ chunk: batch.slice(i, i + 100), ticket: randomUUID() });
      let lost = 0;
      let why: string | undefined;
      for (const [n, { chunk, ticket }] of chunks.entries()) {
        try {
          const result = await sendLog(file, id, chunk, ticket, model && cut(redact(model), 100));
          if (result.refused < chunk.length) model = undefined;
          sent += chunk.length - result.refused;
          lost += result.refused;
          why ??= result.why;
        } catch (e) {
          unsure = chunks[n];
          pending.unshift(...chunks.slice(n + 1).flatMap((c) => c.chunk));
          say(`Run ${id}: couldn't send output, again at the next send: ${e instanceof Error ? e.message : String(e)}`);
          break;
        }
      }
      if (lost) {
        say(`Run ${id}: the file refused ${lost} entries of output: ${why}`);
        await file.call("log", { id, entries: [{ kind: "note", text: cut(redact(`${lost} ${lost === 1 ? "entry" : "entries"} of the agent's output didn't reach this run: the file refused ${lost === 1 ? "it" : "them"} (${why}).`), LIMITS.entry) }], ticket: randomUUID() }).catch(() => {});
      }
    }).catch((e: unknown) => void say(`Run ${id}: couldn't send output: ${e instanceof Error ? e.message : String(e)}`)));
  return { pending, flush, model: (said: string) => void (model = said) };
}

/**
 * Sends the paths gone, then the files that changed (`redact` applied to each path and text), each in batches under the
 * request cap: the removals first, so a long list of them never pushes a batch of files past it.
 */
export async function sendFiles(file: Pick<Bakeoff, "call">, id: number, files: File[], removed: string[], redact: (text: string) => string): Promise<void> {
  await inBatches(removed.map((path) => redactPath(redact, path)), (batch) => file.call("add_files", { id, files: [], removed: batch }));
  await inBatches(
    files.map((f) => ({ ...f, path: redactPath(redact, f.path), ...(f.text !== undefined && { text: redact(f.text) }) })),
    (batch) => file.call("add_files", { id, files: batch }),
  );
}

/**
 * `text` cut into pieces of at most LIMITS.traceChunk characters and TRACE_PIECE_BYTES bytes as JSON (what the request
 * cap counts), never inside a character: each with where it starts. An empty text is one empty piece.
 */
function pieces(text: string): [number, string][] {
  const out: [number, string][] = [];
  for (let i = 0; i < text.length || i === 0; ) {
    let end = Math.min(text.length, i + LIMITS.traceChunk);
    while (end > i + 1 && Buffer.byteLength(JSON.stringify(text.slice(i, end))) > TRACE_PIECE_BYTES) end = i + Math.ceil((end - i) / 2);
    // Not between the halves of a surrogate pair.
    if (end < text.length && end > i + 1 && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    out.push([i, text.slice(i, end)]);
    if (end === text.length) break;
    i = end;
  }
  return out;
}

/** Sends `items` in batches of whole items under BATCH_BYTES, counted as the request does: UTF-8 bytes of JSON. */
async function inBatches<T>(items: readonly T[], send: (batch: T[]) => Promise<unknown>): Promise<void> {
  let batch: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item));
    if (batch.length && bytes + size > BATCH_BYTES) {
      await send(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(item);
    bytes += size;
  }
  if (batch.length) await send(batch);
}

/**
 * Copies the ended runs of file `from` that file `to` lacks into it, each as it was there (the file's copy tool): the
 * run and its commits, its output, its files, its trace and its app's bundle (`appOf`), then end. Oldest first, so a
 * convert run's source is there before it. Queued and running runs stay behind, and craft runs: a copy carries none of
 * their steps, cards, checks or pictures. A run `to` has partly (a copy that stopped: still copying) is copied again
 * from the start. Run ids are kept, so a run whose id `to` has for another run (another file's history), or a convert
 * run whose source is one, isn't copied: `conflicts`. How a file's runs move to a file on another host
 * (`bakeoff-runner copy`).
 */
export async function copyRuns(
  from: Pick<Bakeoff, "call">,
  to: Pick<Bakeoff, "call">,
  appOf: (id: number) => Promise<Uint8Array>,
  tell: (line: string) => void = () => {},
): Promise<{ copied: number[]; left: number[]; crafts: number[]; conflicts: number[] }> {
  const { runs } = await from.call<{ runs: Run[] }>("list", {});
  const have = new Map((await to.call<{ runs: Run[] }>("list", {})).runs.map((r) => [r.id, r]));
  const copied: number[] = [];
  const left: number[] = [];
  const crafts: number[] = [];
  const conflicts: number[] = [];
  // The same run as `to` has under its id: queued at the same moment, by the same agent, on the same prompt.
  const same = (a: Run, b: Run) => a.created === b.created && a.agent === b.agent && a.prompt === b.prompt;
  for (const listed of [...runs].reverse()) {
    const there = have.get(listed.id);
    if (there && !same(there, listed)) {
      conflicts.push(listed.id);
      tell(`Run ${listed.id}: not copied, ${listed.id} there is another run.`);
      continue;
    }
    if (listed.from !== undefined && conflicts.includes(listed.from)) {
      conflicts.push(listed.id);
      tell(`Run ${listed.id}: not copied, its source run ${listed.from} wasn't.`);
      continue;
    }
    if (there && !there.copying) continue;
    if (listed.craft) {
      crafts.push(listed.id);
      continue;
    }
    if (listed.status !== "done" && listed.status !== "failed") {
      left.push(listed.id);
      continue;
    }
    // trace isn't in get's default; a file from before traces answers none, and one from before include answers all.
    const { run, log, files, commits, trace = [] } = await from.call<{ run: Run } & Partial<Detail> & Omit<Detail, "trace">>("get", { id: listed.id, include: ["log", "files", "commits", "trace"] });
    await to.call("copy", { id: run.id, run, commits });
    await inBatches(log, (batch) => to.call("copy", { id: run.id, log: batch }));
    await inBatches(files, (batch) => to.call("copy", { id: run.id, files: batch }));
    await inBatches(trace, (batch) => to.call("copy", { id: run.id, trace: batch }));
    if (run.app) {
      const data = Buffer.from(await appOf(run.id)).toString("base64");
      for (let part = 0; part * LIMITS.appPart < data.length; part++) {
        await to.call("copy", { id: run.id, app: { part, data: data.slice(part * LIMITS.appPart, (part + 1) * LIMITS.appPart) } });
      }
    }
    await to.call("copy", { id: run.id, end: true });
    copied.push(run.id);
    tell(`Run ${run.id}: copied (${plural(log.length, "entry")}, ${plural(files.length, "file")}${run.app ? `, its app` : ""}).`);
  }
  return { copied, left, crafts, conflicts };
}

/** The sandbox image, built from Dockerfile the first time this version of it is needed. */
export function ensureImage() {
  try {
    docker(["image", "inspect", IMAGE]);
  } catch {
    say(`Building ${IMAGE}…`);
    docker(["build", "-q", "--target", "sandbox", "-t", IMAGE, "-"], dockerfile);
  }
}

/** Runs one claimed run to its end, reporting as it goes. */
export async function runOne(file: Bakeoff, run: Run, token: string): Promise<void> {
  const antigravity = run.agent === "antigravity";
  /**
   * Antigravity's sign-in, for this run only: read from the keychain into a file in a folder of its own (only this
   * user can enter it), mounted read-only into the agent's container and deleted when the run ends. Never in the run's
   * folder, the image, the output or the files.
   */
  const secrets = join(SECRETS, `run-${run.id}-${process.pid}`);
  let agyToken = "";
  let unread: string | undefined;
  if (antigravity) {
    try {
      agyToken = antigravityToken();
    } catch {
      unread = "This runner couldn't read Antigravity's sign-in from the keychain: sign agy in on this Mac.";
    }
  }
  const redact = redactor(antigravity ? antigravitySecrets(agyToken) : { CLAUDE_CODE_OAUTH_TOKEN: token });
  const dir = runDir(run);
  /** The agent's own store (its session files): the trace, beside the repository and never inside it. */
  const traceDir = `${dir}-trace`;
  const name = containerName(run);
  mkdirSync(dir, { recursive: true });
  mkdirSync(traceDir, { recursive: true });
  const { pending, flush, model: saidModel } = output(file, run.id, redact);
  /** The tree the run's file holds: what each send leaves there. */
  let tree: Built["tree"] = {};
  /** The trace the run's file holds; once the file refuses some of it, no more is sent (its reason goes in a note). */
  const traced: Traced = {};
  let untraced = false;
  const sendBuilt = async (built: Built) => {
    try {
      await sendFiles(file, run.id, built.files, built.removed, redact);
    } catch (e) {
      // Some batches may have reached the file: what this send touched is unknown there now (blob id ""), so the next
      // collect sends each again, or removes it.
      for (const f of built.files) tree[f.path] = ["", 0];
      for (const path of built.removed) tree[path] = ["", 0];
      throw e;
    }
    tree = built.tree;
    if (untraced) return;
    try {
      await sendTrace(file, run.id, built.trace, traced, redact);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      // The file won't keep it (full, or a file of a Bakeoff before traces): the run goes on without the rest.
      untraced = true;
      say(`Run ${run.id}: the file refused the trace: ${e.message}`);
      pending.push({ kind: "note", text: cut(`The rest of the agent's trace isn't kept: the file refused it (${e.message}).`, LIMITS.entry) });
    }
  };
  /** The working tree so far, read and sent one at a time, at most every SNAPSHOT_GAP_MS; none once the agent has ended. */
  let snapping: Promise<void> | undefined;
  let again = false;
  let ended = false;
  let lastSnap = 0;
  const snapshot = () => {
    if (ended) return;
    if (snapping) return void (again = true);
    snapping = (async () => {
      await sleep(Math.max(0, lastSnap + SNAPSHOT_GAP_MS - Date.now()));
      if (ended) return;
      lastSnap = Date.now();
      await sendBuilt(await readBuilt(dir, traceDir, tree, traced, false));
    })()
      .catch((e: unknown) => void say(`Run ${run.id}: couldn't send the files so far: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        snapping = undefined;
        if (again) {
          again = false;
          snapshot();
        }
      });
  };
  /** A convert run: Alto's kit, at KIT_MOUNT in its containers. */
  let kit: string | undefined;
  const inContainer = (args: string[], input = "") => script(args, input, ["-v", `${dir}:/work`]);
  try {
    // Made inside the run's try, so a kit that can't be written fails the run with its reason.
    if (run.from !== undefined) kit = await ensureKit();
    ensureImage();
    say(`Run ${run.id}: started.`);
    /** Run `from`'s files, as the file keeps them, in the repository's first commit; answers a note saying so. */
    const seedFrom = async (from: number) => {
      const source = await file.call<{ files: File[] }>("get", { id: from, include: ["files"] });
      const { missing } = JSON.parse(await inContainer([seed], JSON.stringify({ from, files: source.files }))) as { missing: string[] };
      return `Started from run ${from}'s ${plural(source.files.length - missing.length, "file")}${missing.length ? ` (not in it, kept without their text: ${missing.join(", ")})` : ""}`;
    };
    if (run.from !== undefined) {
      // It starts from the run it converts.
      pending.push({ kind: "note", text: cut(`${await seedFrom(run.from)}, with Alto's docs and SDK at ${KIT_MOUNT}.`, LIMITS.entry) });
      snapshot();
    } else if (run.base && "run" in run.base) {
      pending.push({ kind: "note", text: cut(`${await seedFrom(run.base.run)}.`, LIMITS.entry) });
      snapshot();
    } else if (run.base) {
      const { url, ref, path } = run.base;
      const { commit } = await fetchBase(dir, url, ref, path);
      const note = `Started from ${url}${ref ? ` ${ref}` : ""}${path ? `, its folder ${path}` : ""}, at commit ${commit}.`;
      await file.call("log", { id: run.id, entries: [{ kind: "note", text: cut(redact(note), LIMITS.entry) }], commit, ticket: randomUUID() });
      snapshot();
    }
    if (run.from === undefined && run.base) {
      // The base's setup (`npm install`), before the agent starts: it fails the run when a command does.
      const { ran, tail } = await setUp(dir, run.base.setup);
      if (ran.length) {
        const secs = (ms: number) => `${Math.round(ms / 100) / 10}s`;
        const note = `Setup: ${ran.map((r) => `${r.command} ${r.exit === 0 ? "✓" : `✗ (exit ${r.exit})`} ${secs(r.ms)}`).join(", ")}`;
        // After the note on where it started from, which waits in pending.
        pending.push({ kind: "note", text: cut(redact(note), LIMITS.entry) });
        await flush();
        // On the run too (RunBase.ran), where the file takes it (a Bakeoff from before setup doesn't).
        await file.call("log", { id: run.id, entries: [], setup: ran.map((r) => ({ ...r, command: cut(redact(r.command), LIMITS.setupCommand) })), ticket: randomUUID() }).catch(() => {});
        const failed = ran.find((r) => r.exit !== 0);
        if (failed) throw new SetupFailed(cut(redact(`Setup failed: \`${failed.command}\` exited ${failed.exit}.${tail ? `\n${tail}` : ""}`), LIMITS.error));
        snapshot();
      }
    }
    if (unread) throw new Error(unread);
    if (antigravity) {
      mkdirSync(secrets, { recursive: true, mode: 0o700 });
      chmodSync(secrets, 0o700);
      // Readable by the container's `node`, whose uid isn't this one's; the folder keeps everyone else here out.
      writeFileSync(join(secrets, "token"), agyToken, { mode: 0o644 });
    }
    const parse = agentLines(antigravity, redact);
    const agent = spawn(
      "docker",
      [
        "run", "--rm", "--init", "--name", name, ...SANDBOX,
        "-v", `${dir}:/work`, "-v", `${traceDir}:/trace`, ...(kit ? ["-v", `${kit}:${KIT_MOUNT}:ro`] : []), "-w", "/work",
        ...(antigravity
          ? ["-v", `${join(secrets, "token")}:/run/agy/token:ro`]
          : CLAUDE_ENV),
        IMAGE, "bash", "-c", withFirewall(sandbox), "sandbox", kit ? `${run.prompt}\n\nAlto's kit is at ${KIT_MOUNT}, read-only.` : run.prompt, run.model ?? "", run.effort ?? "", run.agent, commands, io,
      ],
      { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...(!antigravity && { CLAUDE_CODE_OAUTH_TOKEN: token }) }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stderr = "";
    let failed: string | undefined;
    /** Why the runner stopped the run (cancel, the disk, the clock): it wins over what the killed agent said last. */
    let stopped: string | undefined;
    const stop = (why: string) => {
      stopped = why;
      spawn("docker", ["kill", name], { stdio: "ignore" });
    };
    live.set(dir, stop);
    agent.stderr.on("data", (chunk: Buffer) => void (stderr = stderrTail(redact, stderr, chunk.toString())));
    const lines = createInterface({ input: agent.stdout });
    let unbroken = 0;
    agent.stdout.on("data", (chunk: Buffer) => {
      if (unbroken > LINE_MAX) return;
      const newline = chunk.lastIndexOf(10);
      unbroken = newline < 0 ? unbroken + chunk.length : chunk.length - newline - 1;
      if (unbroken <= LINE_MAX) return;
      // readline lets go of the line; the rest still drains (resume), unread, until the container is gone.
      lines.close();
      agent.stdout.resume();
      stop(`Stopped: the agent wrote a line of output past ${LINE_MAX / 1024 / 1024} MB.`);
    });
    lines.on("line", (line) => {
      const parsed = parse(line);
      for (const e of parsed.entries) {
        pending.push(e);
        if (e.kind === "result") snapshot();
      }
      if (parsed.model) saidModel(parsed.model);
      if (parsed.failed) failed = parsed.failed;
    });
    const timer = setTimeout(() => stop(`Stopped after ${TIMEOUT_MS / 60_000} minutes.`), TIMEOUT_MS);
    const ticker = setInterval(() => void flush(), FLUSH_MS);
    const snapper = setInterval(snapshot, SNAPSHOT_MS);
    const code = await new Promise<number>((resolve) => agent.on("close", (c) => resolve(c ?? 1)));
    clearTimeout(timer);
    clearInterval(ticker);
    clearInterval(snapper);
    ended = true;
    await snapping;
    failed = stopped ?? failed;
    if (code !== 0) {
      failed ??= `The agent exited with ${code}.`;
      for (const line of stderr.trim().split("\n").filter(Boolean).slice(-20)) pending.push({ kind: "note", text: line });
    }
    await flush();

    const built = await readBuilt(dir, traceDir, tree, traced, true);
    if (built.more) {
      pending.push({ kind: "note", text: `The repository has ${built.more} more files than Bakeoff keeps (${LIMITS.files}).` });
      await flush();
    }
    await sendBuilt(built);
    await flush();
    if (kit && !failed) {
      // The app: packed and signed in a container of its own.
      try {
        const app = await signApp(file, run.id, dir, {}, redact);
        pending.push({ kind: "note", text: `Packed and signed ${app.name} as ${app.did}, with a key made for this run and thrown away after.` });
      } catch (e) {
        failed = cut(`Bakeoff couldn't pack the app: ${e instanceof Error ? e.message : String(e)}`, LIMITS.error);
        pending.push({ kind: "note", text: failed });
      }
      await flush();
    }
    const commits = built.commits.map((c) => ({ ...c, subject: cut(redact(c.subject), LIMITS.subject) }));
    await file.call("finish", { id: run.id, status: failed ? "failed" : "done", commits, ...(failed && { error: cut(redact(failed), LIMITS.error) }) });
    say(`Run ${run.id}: ${failed ?? "done"} (${Object.keys(built.tree).length} files, ${commits.length} commits).`);
  } catch (error) {
    ended = true;
    const why = error instanceof SetupFailed ? error.message : `The runner failed: ${error instanceof Error ? error.message : String(error)}`;
    say(`Run ${run.id}: ${why}`);
    await flush();
    await file.call("finish", { id: run.id, status: "failed", commits: [], error: cut(redact(why), LIMITS.error) }).catch(() => {});
  } finally {
    live.delete(dir);
    rmSync(secrets, { recursive: true, force: true });
    spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    rmSync(dir, { recursive: true, force: true });
    rmSync(traceDir, { recursive: true, force: true });
  }
}

/**
 * Runs a Node script in a container of its own, with no network and no token, with `mounts` and a run's limits, as
 * `node`, in `work`: its stdout. Past SCRIPT_MS it's killed and its container ends (LIMITED); a container that outlives
 * `timeoutMs` anyway, the runner removes. The container's name ends in this runner's pid, as a run's does (sweep).
 */
export const script = (args: string[], input: string, mounts: string[], timeoutMs = SCRIPT_MS + SCRIPT_GRACE_MS, work = "/work") => {
  const name = `bakeoff-script-${randomUUID().slice(0, 8)}-${process.pid}`;
  return helper("docker", ["run", "--rm", "-i", "--name", name, ...CONTAINER_LIMITS, "--network", "none", "-e", "HOME=/home/node", ...mounts, "-w", work, IMAGE, ...LIMITED, "node", "--input-type=module", "-e", ...args], input, { timeoutMs }).catch((error: unknown) => {
    spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    throw error;
  });
};

/**
 * Fetches a run's base repository into its empty folder `dir` (base.sh), in a container of its own behind the run's
 * firewall, as `node` with no token, killed past SCRIPT_MS: the folder is then a repository whose first commit holds
 * the base's files. Answers the commit it fetched. While it runs, the disk watch can stop it, as it does a run.
 */
/** A base's setup command that failed: the run fails with this, as it is. */
class SetupFailed extends Error {}

/**
 * The base's setup commands (setup.mjs; undefined: those the base's bakeoff.json names) in the run's folder, in a
 * container of its own as the base's fetch is: behind the run's firewall, as `node` with every capability dropped, under
 * root's 5-minute timer it can't reach. Answers how each one it ran ended, and the failed one's output's end.
 */
export async function setUp(dir: string, commands: string[] | undefined): Promise<{ ran: SetupRan[]; tail?: string }> {
  const name = `bakeoff-script-${randomUUID().slice(0, 8)}-${process.pid}`;
  let halted: string | undefined;
  live.set(dir, (why) => {
    halted = why;
    spawn("docker", ["kill", name], { stdio: "ignore" });
  });
  const run = `exec timeout -s KILL ${SCRIPT_MS / 1000} setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs -- env HOME=/home/node node --input-type=module -e "$1" "$2"`;
  try {
    const out = await helper("docker", ["run", "--rm", "--name", name, ...SANDBOX, "-v", `${dir}:/work`, "-w", "/work", IMAGE, "bash", "-c", withFirewall(run), "setup", setupScript, JSON.stringify({ commands: commands ?? null, ignored: IGNORED })], "", { timeoutMs: SCRIPT_MS + SCRIPT_GRACE_MS });
    return JSON.parse(out.trim().split("\n").pop() ?? "") as { ran: SetupRan[]; tail?: string };
  } catch (error) {
    spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    throw new SetupFailed(halted ?? `Setup failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    live.delete(dir);
  }
}

export async function fetchBase(dir: string, url: string, ref = "", path = ""): Promise<{ commit: string }> {
  if (!url.startsWith("https://")) throw new Error("A base is fetched over https alone.");
  const name = `bakeoff-script-${randomUUID().slice(0, 8)}-${process.pid}`;
  let halted: string | undefined;
  live.set(dir, (why) => {
    halted = why;
    spawn("docker", ["kill", name], { stdio: "ignore" });
  });
  try {
    const out = await helper("docker", ["run", "--rm", "--name", name, ...SANDBOX, "-v", `${dir}:/work`, "-w", "/work", IMAGE, "bash", "-c", withFirewall(baseScript), "base", url, ref, path], "", { timeoutMs: SCRIPT_MS + SCRIPT_GRACE_MS });
    const { commit } = JSON.parse(out.trim().split("\n").pop() ?? "") as { commit?: unknown };
    if (typeof commit !== "string" || !/^[0-9a-f]{40,64}$/.test(commit)) throw new Error("It said no commit.");
    return { commit };
  } catch (error) {
    spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    throw new Error(halted ?? `Bakeoff couldn't fetch the base: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    live.delete(dir);
  }
}

/**
 * Packs and signs the app in `dir` (sign.mjs, with `options`) in a container with no network and no token, as the
 * did:key of a key made there for this run alone and gone with it, and sends it to the file (uploadApp).
 */
export const signApp = async (file: Pick<Bakeoff, "call">, id: number, dir: string, options: Record<string, unknown>, redact: (text: string) => string) =>
  uploadApp(file, id, await script([sign, JSON.stringify({ ...options, kit: KIT_MOUNT, max: LIMITS.app })], "", ["-v", `${dir}:/work:ro`, "-v", `${await ensureKit({ docs: false })}:${KIT_MOUNT}:ro`]), redact);

/**
 * Sends the app sign.mjs printed to the file with add_app, part by part, its name (the agent's manifest's) redacted.
 * Answers the app's name and did.
 */
export async function uploadApp(file: Pick<Bakeoff, "call">, id: number, signed: string, redact: (text: string) => string): Promise<{ name: string; did: string }> {
  const app = JSON.parse(signed) as { name: string; did: string; bundle: string };
  const bytes = (app.bundle.length * 3) / 4;
  if (bytes > LIMITS.app) throw new Error(`The app is ${Math.round(bytes / 1e6)} MB; Bakeoff keeps apps up to ${LIMITS.app / 1024 / 1024} MB.`);
  for (let part = 0; part * LIMITS.appPart < app.bundle.length; part++) {
    const last = (part + 1) * LIMITS.appPart >= app.bundle.length;
    await file.call("add_app", { id, part, data: app.bundle.slice(part * LIMITS.appPart, (part + 1) * LIMITS.appPart), ...(last && { app: { name: cut(redact(app.name), 100), did: app.did } }) });
  }
  return { name: redact(app.name), did: app.did };
}

/**
 * Removes what runs of a runner that no longer runs left on this machine: their folders, Antigravity sign-ins and
 * containers. A runner stopped during a run (launchctl bootout) runs none of its cleanup. Each names its runner's pid
 * (runDir); a name with none, from before, is a stopped runner's too.
 */
export function sweep() {
  const stopped = (name: string) => {
    const pid = Number(/-(\d+)(?:-trace)?$/.exec(name)?.[1]);
    if (pid === process.pid) return false;
    try {
      process.kill(pid, 0);
      return false;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code !== "EPERM";
    }
  };
  for (const dir of [RUNS, SECRETS]) {
    for (const name of existsSync(dir) ? readdirSync(dir) : []) if (name.startsWith("run-") && stopped(name)) rmSync(join(dir, name), { recursive: true, force: true });
  }
  const containers = docker(["ps", "-a", "--filter", "name=^bakeoff-", "--format", "{{.Names}}"]).split("\n").filter((n) => /^bakeoff-(?:\d+|script-[0-9a-f]{8})-\d+$/.test(n) && stopped(n));
  // One at a time: a container already going (its removal in progress, or gone since the list) is done, not a failure.
  for (const name of containers) {
    try {
      docker(["rm", "-f", name]);
    } catch (e) {
      if (!/already in progress|no such container/i.test(String((e as { stderr?: unknown }).stderr ?? ""))) throw e;
    }
  }
}

/** What a runner claims: the agents it runs, the kinds of run, and where it runs (claim's arguments). */
type Claims = { agents: readonly string[]; kinds: readonly string[]; on?: string };

/** Takes queued runs for good: claims one, runs it with `run`, and when none waits, waits for `queued`. */
export async function serve(file: Bakeoff, runner: string, claims: Claims, run: (run: Run) => Promise<void>): Promise<never> {
  let cursor: string | undefined;
  let low = false;
  for (;;) {
    try {
      if (lowOnDisk()) {
        if (!low) say(`Under ${minFree() / 1024 / 1024} MB, or a twentieth of the inodes, free under ${HOME}: claiming no runs until there's more.`);
        low = true;
        await sleep(DISK_MS);
        continue;
      }
      low = false;
      const { run: claimed } = await file.call<{ run: Run | null }>("claim", { runner, ...claims, ticket: randomUUID() });
      if (claimed) {
        await run(claimed);
        continue;
      }
      cursor = await file.queued(cursor, WAIT_MS);
    } catch (error) {
      if (error instanceof SignedOut) throw error;
      say(`${error instanceof Error ? error.message : String(error)}; again in 30s.`);
      await file.close();
      await sleep(30_000);
    }
  }
}

/** A Bakeoff file by its CLI URL, signed in as the Alto CLI is on this machine. */
export const fileAt = (link: string) => new Bakeoff(() => connect({ url: link, command: "bakeoff", endpoint: `${link}/mcp` }, { name: "bakeoff-runner", version: pkg.version }));
