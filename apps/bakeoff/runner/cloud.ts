// appOS Cloud's runner: `bakeoff-runner --kind cloud <the Bakeoff file's link>`, in the runner image (Dockerfile's
// cloud stage) on a container host. It takes only craft runs queued for appOS Cloud, and runs each in its own folder
// in that one container, which started behind the run's firewall (firewall.sh), so nothing in it reaches the host, its
// LAN or its tailnet. Each slot has a user of its own (bakeoff1 to bakeoff8, the image's): a run's Craft Anything and
// the runner's scripts on it run as that user, in the run's folder, which only that user can enter, with a home and a
// temporary folder there (craft.sh), so one person's run can't read or change another's. When a run ends, whatever its
// user still runs is killed. The runner itself runs as root and keeps its appOS sign-in in a folder only root can read.
//
// assistant-ui is the party running Claude here, so Claude Code authenticates with an API key from the environment
// (ANTHROPIC_API_KEY, or ANTHROPIC_BASE_URL for a gateway), never a person's subscription: the runner won't start with
// CLAUDE_CODE_OAUTH_TOKEN set. What it takes on is held to limits: at most BAKEOFF_CONCURRENCY runs at once, each
// stopped past BAKEOFF_RUN_MINUTES or BAKEOFF_RUN_TOKENS, and only a Clean room craft of a web address: anything else
// fails at once, saying why. The time is the runner's own clock. The token count is Craft Anything's, kept in the run's
// folder, which the builder could change: it stops a run that runs away, not one that means to get past it. The API
// key's own spend limit is the hard one, until a gateway that meters each person's runs (the AI capability) is.
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { chmodSync, chownSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Run } from "../backend/src/store.ts";
import collect from "./collect.mjs?raw";
import craftSh from "./craft.sh?raw";
import { runCraft, type Sandbox } from "./craft.ts";
import sign from "./sign.mjs?raw";
import { ensureKit } from "./kit.ts";
import { collectArgs, uploadApp, type Bakeoff, type Built } from "./runner.ts";

/** What appOS Cloud's runner runs with, from its environment. */
export interface CloudSettings {
  /** What Claude Code gets to reach Claude with, and nothing else of the runner's. */
  claude: Record<string, string>;
  concurrency: number;
  timeoutMs: number;
  tokens: number;
}

const whole = (value: string | undefined, fallback: number, min: number, max: number, name: string): number | string => {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : `${name} is a whole number from ${min} to ${max}.`;
};

/** The settings in `env`, or why it can't run with them. */
export function cloudSettings(env: Record<string, string | undefined>): CloudSettings | { error: string } {
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return { error: "appOS Cloud's runner never uses a Claude Code sign-in: unset CLAUDE_CODE_OAUTH_TOKEN and give it ANTHROPIC_API_KEY (or ANTHROPIC_BASE_URL for a gateway)." };
  if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_BASE_URL) return { error: "Give appOS Cloud's runner ANTHROPIC_API_KEY, or ANTHROPIC_BASE_URL for a gateway: the account its builds are paid from." };
  const concurrency = whole(env.BAKEOFF_CONCURRENCY, 2, 1, 8, "BAKEOFF_CONCURRENCY");
  const minutes = whole(env.BAKEOFF_RUN_MINUTES, 30, 1, 120, "BAKEOFF_RUN_MINUTES");
  const tokens = whole(env.BAKEOFF_RUN_TOKENS, 2_000_000, 10_000, 50_000_000, "BAKEOFF_RUN_TOKENS");
  for (const v of [concurrency, minutes, tokens]) if (typeof v === "string") return { error: v };
  return {
    claude: Object.fromEntries((["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"] as const).filter((k) => env[k]).map((k) => [k, env[k]!])),
    concurrency: concurrency as number,
    timeoutMs: (minutes as number) * 60_000,
    tokens: tokens as number,
  };
}

/** Why appOS Cloud won't run `run`, or undefined: only a Clean room craft of a web address. */
export function cloudRefusal(run: Run): string | undefined {
  if (!run.craft) return "appOS Cloud runs only craft runs.";
  if (run.craft.mode !== "clean") return "appOS Cloud runs only Clean room crafts: run Deep on this computer.";
  if (!run.craft.target) return "appOS Cloud rebuilds a web address: queue it again with one, or run it on this computer.";
  return undefined;
}

/** A slot's user: the image has one for each slot (Dockerfile, cloud stage). */
export const slotUser = (slot: number) => `bakeoff${slot}`;
const idsOf = (user: string) => ({ uid: Number(execFileSync("id", ["-u", user], { encoding: "utf8" })), gid: Number(execFileSync("id", ["-g", user], { encoding: "utf8" })) });
/** setpriv to `user` with every capability dropped, as craft.sh runs Craft Anything. */
const as = (user: string) => [`--reuid=${user}`, `--regid=${user}`, "--init-groups", "--inh-caps=-all", "--bounding-set=-all", "--no-new-privs", "--"];

/**
 * Runs a Node script as `user` in `cwd`, with only PATH, a home and a temporary folder: none of the runner's own
 * environment (its API key, its sign-in's folder). Its stdout; a failure says what it printed last, as dockerAsync's
 * does.
 */
export const asUser = (user: string, args: string[], cwd: string, home: string, input = ""): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile("setpriv", [...as(user), "node", "--input-type=module", "-e", ...args], { cwd, env: { PATH: process.env.PATH ?? "", HOME: home, TMPDIR: join(home, "..", ".tmp") }, encoding: "utf8", maxBuffer: 1 << 30 }, (error, stdout, stderr) =>
      error ? reject(new Error(stderr.trim().split("\n").slice(-3).join(" ") || `It exited with ${error.code ?? error.signal}.`)) : resolve(stdout),
    );
    child.stdin?.end(input);
  });

/**
 * The sandbox in appOS Cloud's container: Craft Anything as the slot's user on the run's folder, which only that user
 * can enter, with Claude's key and nothing else of the runner's.
 */
export function processSandbox(run: Run, dir: string, claude: Record<string, string>, user: string): Sandbox {
  const { uid, gid } = idsOf(user);
  const home = join(dir, ".home");
  const tmp = join(dir, ".tmp");
  const app = join(dir, "project", "app");
  for (const d of [dir, home, tmp]) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    chownSync(d, uid, gid);
  }
  chmodSync(dir, 0o700);
  return {
    server: {
      command: "bash",
      args: ["-c", craftSh, "craft", run.craft!.mode],
      env: { PATH: process.env.PATH ?? "", WORK: dir, RUN_USER: user, ENABLE_CLAUDEAI_MCP_SERVERS: "false", DISABLE_AUTOUPDATER: "1", ...claude },
      stderr: "pipe",
    },
    work: dir,
    run: (source, args) => asUser(user, [source, JSON.stringify(args)], dir, home),
    built: async () => JSON.parse(await asUser(user, [collect, collectArgs(true, true)], app, home, "{}")) as Built,
    sign: async (file, id, name, redact) => uploadApp(file, id, await asUser(user, [sign, JSON.stringify({ craft: name, work: app, kit: ensureKit() })], dir, home), redact),
    // Whatever the run left running (a preview server, a browser) goes: every process of its slot's user, which
    // nothing else runs as.
    stop: () => void spawnSync("setpriv", [...as(user), "kill", "-KILL", "-1"], { stdio: "ignore" }),
  };
}

/** Runs one craft run claimed for appOS Cloud by slot `slot`, or fails it at once if it isn't one appOS Cloud runs. */
export async function runCloud(file: Pick<Bakeoff, "call">, run: Run, settings: CloudSettings, slot: number, open: (dir: string) => Sandbox = (dir) => processSandbox(run, dir, settings.claude, slotUser(slot))): Promise<void> {
  const refused = cloudRefusal(run);
  if (refused) {
    await file.call("finish", { id: run.id, status: "failed", commits: [], error: refused });
    return;
  }
  await runCraft(file, run, settings.claude, { open, timeoutMs: settings.timeoutMs, tokens: settings.tokens });
}
