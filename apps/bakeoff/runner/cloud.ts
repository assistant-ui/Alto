// appOS Cloud's runner: `bakeoff-runner --kind cloud <the Bakeoff file's link>`, in the runner image (Dockerfile's
// cloud stage) on a container host. It takes only craft runs queued for appOS Cloud, one at a time; more runs at once
// are more containers, each a runner of its own name and sign-in (README). Its container started behind the run's
// firewall (firewall.sh), so nothing in it reaches the host's private addresses, its LAN or its tailnet (the host's
// public address is the deploy's to keep closed: README). The runner runs as root, holding the key (in its key proxy)
// and its appOS sign-in in a folder only root can read; a run's Craft Anything and the runner's scripts on it run as the
// image's run user, behind the runner for CPU and memory and capped in processes (RUN_USER, BEHIND, CAPPED), so the
// run can't read the runner's environment or starve it. When a run ends, whatever the run user still runs is killed,
// and what it left in SysV IPC, /tmp, /var/tmp, /dev/shm, /dev/mqueue and the run folders is removed before the next
// claim; if anything of it won't go, the runner exits, and the container restarts clean.
//
// assistant-ui is the party running Claude here, so Claude Code is paid from an API key (ANTHROPIC_API_KEY, sent to
// Anthropic or to a gateway at ANTHROPIC_BASE_URL), never a person's subscription: the runner won't start with
// CLAUDE_CODE_OAUTH_TOKEN set. The key never reaches a run: the runner's key proxy (keyproxy.ts) holds it, and a run
// gets a token of its own. What it takes on is held to limits: each run is stopped past BAKEOFF_RUN_MINUTES (the
// runner's own clock) or BAKEOFF_RUN_TOKENS (counted by the proxy from Anthropic's answers), and only a Clean room
// craft of a web address runs: anything else fails at once, saying why. The key's Console workspace spend limit (or a
// gateway's own) is the one past which nothing on this host can spend.
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { chmodSync, chownSync, mkdirSync, readFileSync, readdirSync, rmSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { LIMITS, type Run } from "../backend/src/store.ts";
import collect from "./collect.mjs?raw";
import craftSh from "./craft.sh?raw";
import { runCraft, type Claude, type Sandbox } from "./craft.ts";
import sign from "./sign.mjs?raw";
import { ensureKit } from "./kit.ts";
import { RUNS, SCRIPT_MS, collectArgs, helper, say, sleep, uploadApp, type Bakeoff, type Built } from "./runner.ts";

/** What appOS Cloud's runner runs with, from its environment. */
interface CloudSettings {
  /** The runner's name, the same at every start, so a claim fails the runs it left running when it stopped. */
  name: string;
  /** The run user's uid, which no other container on the host has (firewall.sh sets it): the kernel's per-uid limits are the host's. */
  runUid: number;
  /** Where Claude is (Anthropic's API, or a gateway), and the key it's sent, which only the key proxy holds. */
  upstream: string;
  apiKey: string;
  timeoutMs: number;
  tokens: number;
}

const whole = (value: string | undefined, fallback: number, min: number, max: number, name: string): number | string => {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : `${name} is a whole number from ${min} to ${max}.`;
};

/** The settings in `env`, or why it can't run with them; the key and the upstream are gone from `env` after. */
export function cloudSettings(env: Record<string, string | undefined>): CloudSettings | { error: string } {
  if (!env.BAKEOFF_RUNNER_NAME) return { error: "Give each appOS Cloud runner a name of its own that stays the same when its container restarts: BAKEOFF_RUNNER_NAME." };
  if (!env.BAKEOFF_RUN_UID) return { error: "Give each appOS Cloud runner on a host a uid of its own for its runs, the same when its container restarts: BAKEOFF_RUN_UID." };
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return { error: "appOS Cloud's runner never uses a Claude Code sign-in: unset CLAUDE_CODE_OAUTH_TOKEN and give it ANTHROPIC_API_KEY (with ANTHROPIC_BASE_URL for a gateway)." };
  // A run's requests leave from the runner's address, so a gateway that takes them without a key would let a run past
  // the key proxy (its token, budget and checks): a gateway checks the key, which only the proxy holds.
  if (!env.ANTHROPIC_API_KEY) return { error: env.ANTHROPIC_BASE_URL ? "ANTHROPIC_BASE_URL's gateway needs ANTHROPIC_API_KEY too, a key the gateway checks: without one, a run could call the gateway itself, past the key proxy's budget." : "Give appOS Cloud's runner ANTHROPIC_API_KEY: the account its builds are paid from." };
  // The run shares the container's loopback: over plain http, it could listen where a gateway should be and take the key.
  if (env.ANTHROPIC_BASE_URL && !(URL.canParse(env.ANTHROPIC_BASE_URL) && new URL(env.ANTHROPIC_BASE_URL).protocol === "https:")) return { error: "ANTHROPIC_BASE_URL is an https address here." };
  const minutes = whole(env.BAKEOFF_RUN_MINUTES, 30, 1, 120, "BAKEOFF_RUN_MINUTES");
  const tokens = whole(env.BAKEOFF_RUN_TOKENS, 2_000_000, 10_000, 50_000_000, "BAKEOFF_RUN_TOKENS");
  const runUid = whole(env.BAKEOFF_RUN_UID, 0, 2000, 59999, "BAKEOFF_RUN_UID");
  for (const v of [minutes, tokens, runUid]) if (typeof v === "string") return { error: v };
  const settings = {
    name: env.BAKEOFF_RUNNER_NAME.slice(0, 100),
    runUid: runUid as number,
    upstream: env.ANTHROPIC_BASE_URL || "https://api.anthropic.com",
    apiKey: env.ANTHROPIC_API_KEY,
    timeoutMs: (minutes as number) * 60_000,
    tokens: tokens as number,
  };
  // Before anything is started, which would inherit them (keyproxy.ts).
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_BASE_URL;
  return settings;
}

/** Why appOS Cloud won't run `run`, or undefined: only a Clean room craft of a web address. */
function cloudRefusal(run: Run): string | undefined {
  if (!run.craft) return "appOS Cloud runs only craft runs.";
  if (run.craft.mode !== "clean") return "appOS Cloud runs only Clean room crafts: run Deep on this computer.";
  if (!run.craft.target) return "appOS Cloud rebuilds a web address: queue it again with one, or run it on this computer.";
  return undefined;
}

/** The user a run runs as (Dockerfile, cloud stage), which nothing else runs as. */
const RUN_USER = "bakeoff";
/** What a process the runner starts gets of its environment, unless it says more: none of the runner's own. */
const bare = () => ({ PATH: process.env.PATH ?? "" });
const idsOf = (user: string) => ({ uid: Number(execFileSync("id", ["-u", user], { encoding: "utf8", env: bare() })), gid: Number(execFileSync("id", ["-g", user], { encoding: "utf8", env: bare() })) });
/**
 * What everything the runner starts as the run user starts behind (prlimit's arguments): at most 2,048 processes, the
 * run's and the runner's scripts on it together (the kernel counts them per uid, across the host: hence each container's
 * own BAKEOFF_RUN_UID), so the run can't take the pids the runner needs. The README's --pids-limit is sized by it.
 */
const CAPPED = ["--nproc=2048", "--"];
/** setpriv's arguments to the run user with every capability dropped, as craft.sh runs Craft Anything; after CAPPED. */
const AS_RUN = ["setpriv", `--reuid=${RUN_USER}`, `--regid=${RUN_USER}`, "--init-groups", "--inh-caps=-all", "--bounding-set=-all", "--no-new-privs", "--"];
/**
 * What the run's long-running processes start behind (nice's arguments): niced, which they can't undo, and the first
 * the kernel kills when memory runs out, at a floor they can't lower (the runner holds CAP_SYS_RESOURCE, README), so a
 * run that hogs CPU or memory can't starve or take down the runner and its proxy.
 */
const BEHIND = ["-n", "10", "choom", "-n", "1000", "--"];
/** How long a command the runner runs as the run user to clean up may take: the run could stop it (SIGSTOP) to hold the runner. */
const CLEAN_COMMAND_MS = 10_000;
/** nobody's id, which nothing in the container runs as: killAll's killer is nobody but in effect. */
const NOBODY = 65_534;
/**
 * Kills every process of the run user. First one kill(-1) as the run user, which the kernel sends to all of them at
 * once, so none can fork past it (a fork bomb, R24b), from a process the run can't signal or stop (R24): its real and
 * saved uid are nobody's, only its effective uid the run user's. Killing from root, process by process, let a fork bomb
 * through even with all of it seen stopped first. Then, from the runner (root), what kill(-1) can't reach: a process
 * that runs as the run user only in effect.
 */
const killAll = () => {
  const { uid } = idsOf(RUN_USER);
  const killer = `import os; os.setgroups([]); os.setresgid(${NOBODY}, ${NOBODY}, ${NOBODY}); os.setresuid(${NOBODY}, ${uid}, ${NOBODY}); os.kill(-1, 9)`;
  spawnSync("python3", ["-I", "-c", killer], { stdio: "ignore", env: bare() });
  for (const pid of processesAs(uid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {} // Gone since.
  }
};
/**
 * The tmpfs folders every user can write, and the most inodes each may hold (the README's nr_inodes): an empty file
 * there costs no bytes, but kernel memory that no limit of the container's holds. (The run can't write /run/lock,
 * Dockerfile; /dev/mqueue is held by the kernel's own queue limits.)
 */
const SHARED = { "/tmp": 65_536, "/var/tmp": 65_536, "/dev/shm": 4_096 };
/** The processes (not zombies) that run as `uid`, really or in effect. */
const processesAs = (uid: number) =>
  readdirSync("/proc")
    .filter((pid) => /^\d+$/.test(pid))
    .flatMap((pid) => {
      try {
        const status = readFileSync(`/proc/${pid}/status`, "utf8");
        const [real, effective] = /^Uid:\s+(\d+)\s+(\d+)/m.exec(status)!.slice(1).map(Number);
        return !/^State:\s+Z/m.test(status) && (real === uid || effective === uid) ? [Number(pid)] : [];
      } catch {
        return []; // Gone since.
      }
    });

/**
 * Runs a Node script as the run user in `cwd`, with only PATH, a home and a temporary folder: none of the runner's own
 * environment (its API key, its sign-in's folder). Its stdout, held to what helper keeps.
 */
const asRun = (args: string[], cwd: string, home: string, input = ""): Promise<string> =>
  helper("nice", [...BEHIND, "prlimit", ...CAPPED, ...AS_RUN, "node", "--input-type=module", "-e", ...args], input, { cwd, env: { ...bare(), HOME: home, TMPDIR: join(home, "..", ".tmp") }, timeoutMs: SCRIPT_MS });
/**
 * asRun once the run is stopped (reading and signing what it built): nothing of the run user outlives it, a process a
 * git filter left included.
 */
const asRunStopped = (...args: Parameters<typeof asRun>) => asRun(...args).finally(killAll);

/**
 * The sandbox in appOS Cloud's container: Craft Anything as the run user on the run's folder, with `env` (what Claude
 * Code gets) and nothing else of the runner's.
 */
function processSandbox(run: Run, dir: string, env: Record<string, string>): Sandbox {
  const { uid, gid } = idsOf(RUN_USER);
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
      command: "prlimit",
      args: [...CAPPED, "bash", "-c", craftSh, "craft", run.craft!.mode],
      env: { ...bare(), WORK: dir, RUN_USER, ...env },
      stderr: "pipe",
    },
    work: dir,
    run: (source, args) => asRun([source, JSON.stringify(args)], dir, home),
    built: async () => JSON.parse(await asRunStopped([collect, collectArgs(true, true)], app, home, "{}")) as Built,
    sign: async (file, id, name, redact) => uploadApp(file, id, await asRunStopped([sign, JSON.stringify({ craft: name, work: app, kit: await ensureKit({ docs: false }), max: LIMITS.app })], dir, home), redact),
    // Whatever the run left running (a preview server, a browser) goes.
    stop: killAll,
  };
}

/** How long the cleanup waits for the run user's processes to go: one killed in the kernel (in sync) dies once it's back. */
const CLEAN_MS = 30_000;

/**
 * Clears what a run left before the next claim: no process of the run user (killed again while one is, for up to
 * CLEAN_MS), none of its SysV shared memory, semaphores or message queues, none of its files in the folders every
 * user can write, and no run folder (one run at a time: any left is stale, and readable by the next run). If a process
 * won't go, the runner exits, and its container restarts clean.
 */
export async function cleanUp(): Promise<void> {
  const { uid } = idsOf(RUN_USER);
  for (const until = Date.now() + CLEAN_MS; processesAs(uid).length; await sleep(200)) {
    if (Date.now() > until) {
      say(`A process of ${RUN_USER} outlived its run and its kill: the runner exits, so its container restarts clean.`);
      process.exit(1);
    }
    killAll();
  }
  spawnSync("prlimit", [...CAPPED, ...AS_RUN, "ipcrm", "--all"], { stdio: "ignore", env: bare(), timeout: CLEAN_COMMAND_MS, killSignal: "SIGKILL" });
  await new Promise((resolve) => execFile("find", [...Object.keys(SHARED), "/dev/mqueue", "-xdev", "-user", String(uid), "-delete"], { env: bare() }, resolve));
  rmSync(RUNS, { recursive: true, force: true });
  mkdirSync(RUNS, { recursive: true });
}

/** A script that tries to lower its own oom_score_adj: "lowered" if it could. */
const LOWER = `import { writeFileSync } from "node:fs";
try { writeFileSync("/proc/self/oom_score_adj", "0"); process.stdout.write("lowered"); } catch { process.stdout.write("kept"); }`;

/**
 * Starts the runner clean: the run user at `runUid` (firewall.sh set it), the shared folders' inodes capped, nothing of
 * the run user left (a restarted container's run folders included), and the run held behind the runner (it can't lower
 * its oom_score_adj: the runner needs CAP_SYS_RESOURCE for that, README). Throws if not.
 */
export async function startClean(runUid: number): Promise<void> {
  if (idsOf(RUN_USER).uid !== runUid) throw new Error(`appOS Cloud's run user isn't at BAKEOFF_RUN_UID (${runUid}): start the runner with its image's entrypoint, whose firewall.sh sets it.`);
  // statfs counts a tmpfs without a cap as 0 inodes, and one at the kernel's default as half the host's memory pages.
  const uncapped = Object.entries(SHARED).filter(([dir, most]) => {
    const { files } = statfsSync(dir);
    return files === 0 || files > most;
  });
  if (uncapped.length) throw new Error(`appOS Cloud's runner needs ${uncapped.map(([dir, most]) => `${dir} at nr_inodes=${most}`).join(", ")} or fewer (README): an empty file there takes the host's memory, which no limit of the container's holds.`);
  await cleanUp();
  if ((await asRun([LOWER], "/", "/tmp")) !== "kept") throw new Error("appOS Cloud's runner can't keep a run behind it on this host: the run can lower its oom_score_adj (run it with --cap-add SYS_RESOURCE, README).");
}

/**
 * Runs one craft run claimed for appOS Cloud, or fails it at once if it isn't one appOS Cloud runs; then cleans up,
 * whether the run ended or threw.
 */
export async function runCloud(file: Pick<Bakeoff, "call">, run: Run, settings: CloudSettings, claude: Claude): Promise<void> {
  const refused = cloudRefusal(run);
  if (refused) {
    await file.call("finish", { id: run.id, status: "failed", commits: [], error: refused });
    return;
  }
  try {
    await runCraft(file, run, claude, { open: (dir, env) => processSandbox(run, dir, env), timeoutMs: settings.timeoutMs });
  } finally {
    await cleanUp();
  }
}
