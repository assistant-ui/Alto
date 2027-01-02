import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { LIMITS, type Commit, type File, type Run, type SetupRan } from "../shared/runs.ts";
import baseScript from "./base.sh?raw";
import collect from "./collect.mjs?raw";
import dockerfile from "./Dockerfile?raw";
import firewall from "./firewall.sh?raw";
import { IGNORED } from "./ignored.ts";
import { HOME } from "./kit.ts";
import setupScript from "./setup.mjs?raw";

/** A batch of files under the cloud's 1 MB request cap. */
export const BATCH_BYTES = 700 * 1024;
export const IMAGE = `bakeoff-agent:${createHash("sha256").update(dockerfile).digest("hex").slice(0, 12)}`;
export const RUNS = join(HOME, "runs");
export const SECRETS = join(HOME, "secrets");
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
export const minFree = () => Number(process.env.BAKEOFF_MIN_FREE_MB || 2048) * 1024 * 1024;
export const lowOnDisk = () => {
  const { bavail, bsize, files, ffree } = statfsSync(HOME);
  return bavail * bsize < minFree() || (files > 0 && ffree < files / 20);
};
/** How often a runner looks at its free space, with runs going or a claim waiting on it. */
export const DISK_MS = 10_000;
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

export const say = (line: string) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

/** The sandbox image, built from Dockerfile the first time this version of it is needed. */
export function ensureImage() {
  try {
    docker(["image", "inspect", IMAGE]);
  } catch {
    say(`Building ${IMAGE}…`);
    docker(["build", "-q", "--target", "sandbox", "-t", IMAGE, "-"], dockerfile);
  }
}

const scriptName = () => `bakeoff-script-${randomUUID().slice(0, 8)}-${process.pid}`;

/**
 * Runs a Node script in a container of its own, with no network and no token, with `mounts` and a run's limits, as
 * `node`, in `work`: its stdout. Past SCRIPT_MS it's killed and its container ends (LIMITED); a container that outlives
 * `timeoutMs` anyway, the runner removes. The container's name ends in this runner's pid, as a run's does (sweep).
 */
export const script = (args: string[], input: string, mounts: string[], timeoutMs = SCRIPT_MS + SCRIPT_GRACE_MS, work = "/work") => {
  const name = scriptName();
  return helper("docker", ["run", "--rm", "-i", "--name", name, ...CONTAINER_LIMITS, "--network", "none", "-e", "HOME=/home/node", ...mounts, "-w", work, IMAGE, ...LIMITED, "node", "--input-type=module", "-e", ...args], input, { timeoutMs }).catch((error: unknown) => {
    spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    throw error;
  });
};

/** A base's setup command that failed: the run fails with this, as it is. */
export class SetupFailed extends Error {}

/** Runs a script in a sandbox container behind the run's firewall, wired to `live` for disk-watch kills and cleaned up on failure. */
async function runFirewallScript<T>(dir: string, body: string, args: string[], parse: (last: string) => T, onError: (halted: string | undefined, message: string) => Error): Promise<T> {
  const name = scriptName();
  let halted: string | undefined;
  live.set(dir, (why) => {
    halted = why;
    spawn("docker", ["kill", name], { stdio: "ignore" });
  });
  try {
    const out = await helper("docker", ["run", "--rm", "--name", name, ...SANDBOX, "-v", `${dir}:/work`, "-w", "/work", IMAGE, "bash", "-c", withFirewall(body), ...args], "", { timeoutMs: SCRIPT_MS + SCRIPT_GRACE_MS });
    return parse(out.trim().split("\n").pop() ?? "");
  } catch (error) {
    spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    throw onError(halted, error instanceof Error ? error.message : String(error));
  } finally {
    live.delete(dir);
  }
}

/**
 * The base's setup commands (setupScript; undefined: those the base's bakeoff.json names) in the run's folder, in a
 * container of its own as the base's fetch is: behind the run's firewall, as `node` with every capability dropped, under
 * root's 5-minute timer it can't reach. Answers how each one it ran ended, and the failed one's output's end.
 */
export async function setUp(dir: string, commands: string[] | undefined): Promise<{ ran: SetupRan[]; tail?: string }> {
  const run = `exec ${LIMITED.join(" ")} env HOME=/home/node node --input-type=module -e "$1" "$2"`;
  return runFirewallScript(
    dir, run, ["setup", setupScript, JSON.stringify({ commands: commands ?? null, ignored: IGNORED })],
    (last) => JSON.parse(last) as { ran: SetupRan[]; tail?: string },
    (halted, message) => new SetupFailed(halted ?? `Setup failed: ${message}`),
  );
}

/**
 * Fetches a run's base repository into its empty folder `dir` (baseScript), in a container of its own behind the run's
 * firewall, as `node` with no token, killed past SCRIPT_MS: the folder is then a repository whose first commit holds
 * the base's files. Answers the commit it fetched, and the ref and folder as the repository has them. While it runs, the
 * disk watch can stop it, as it does a run.
 */
export async function fetchBase(dir: string, url: string, ref = "", path = ""): Promise<{ commit: string; ref: string; path: string }> {
  if (!url.startsWith("https://")) throw new Error("A base is fetched over https alone.");
  return runFirewallScript(
    dir, baseScript, ["base", url, ref, path],
    (last) => {
      const { commit, taken } = JSON.parse(last) as { commit?: unknown; taken?: number };
      if (typeof commit !== "string" || !/^[0-9a-f]{40,64}$/.test(commit)) throw new Error("It said no commit.");
      const folders = path.split("/");
      return { commit, ref: [ref, ...folders.slice(0, taken)].join("/"), path: folders.slice(taken).join("/") };
    },
    (halted, message) => new Error(halted ?? `Bakeoff couldn't fetch the base: ${message}`),
  );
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
