#!/usr/bin/env node
// Alto's deploy runner (README.md): deploys main on every push, from one warm machine.
//
// A push reaches it from the relay Worker over a WebSocket, or as a GitHub webhook POSTed straight
// to /github; either way its signature is checked here. A push marks main dirty: when no deploy is running one starts,
// and pushes during a deploy are one more after it, of the newest main. A poll of main every minute (and each
// reconnect to the relay) catches a push whose event was lost.
//
// A deploy: fetch main into a warm checkout, install only when a lockfile or package.json moved (or pnpm did), then
// the commit's own scripts/deploy.mjs build, sign and deploy. It deploys
// newest-wins: main having moved meanwhile, or a newer commit being live, stops it. Every command has a time limit.
//
// A push from this Mac starts sooner: Alto's pre-push hook POSTs the commit to /prepush as git
// starts sending it. Nothing of it is fetched until GitHub says main is that commit, by its push event or an ls-remote
// every 300 ms, whichever comes first: then it's fetched from the Mac's Alto clone (its .git mounted read-only at
// /host/alto.git: builder worktrees share its objects), checked out, installed, built, signed and deployed as any
// push is, without the push event's ~1.5 s or a fetch from GitHub. A push GitHub refused, or main moving to another
// commit, drops it within 20 s, none of it having run. A commit that isn't in that clone waits for its push event.
//
// Install and build run as builder (uid 1001), sign and deploy as node (uid 1000), each in a checkout of its own; a new CLI
// release is signed only when checker (uid 1002), from a clean checkout and install, packs the same bytes; every
// process of builder's is ended before the build's output is copied. This process runs as root only to read the
// secrets, which stay root's alone in /run/secrets, to copy the build's output across, and to hand each step only the
// one it needs:
//   deploy_key             read-only SSH deploy key of assistant-ui/alto
//   webhook_secret         the GitHub webhook's secret (checked here, and handed to the relay on each connect, which
//                          keeps it in its storage and checks it too)
//   cloudflare_api_token   deploys Alto's Workers (appos, alto, appos-cloud and alto-sandbox)
//   built_files_r2_token   writes the site's built files to the bucket alto-built-files
//   alto_cli_release_key   signs the CLI's release (only the sign step has it)
//   github_app_id, github_app_key  the assistant-ui-harvest GitHub App, which posts each deploy's check
//
// Each run is a line of logs/runs.jsonl (its phases' times) and a line of logs/runner.log; its whole output is
// logs/runs/<sha>.log, and a commit's later runs <sha>-2.log and on, so a failed run's stays. A failed
// deploy's line says "deploy failed", and one says "deploy slow" when a push or the rolling distribution exceeds its budget (LIMITS): nomOS's error sources read both from the Mac.
// GET / is the runner's state and last runs, and which of its own files aren't main's (`outdated`); POST /kick deploys main now (even when deployed already, with the pre-push hook's header); GET /main is
// main's head on GitHub (the deploy asks it); GET /reads is what the deployed commit's shell was built from (pnpm land asks it); POST /prepush with a sha is the pre-push hook's.
import { spawn } from "node:child_process";
import { createHash, createHmac, createSign, timingSafeEqual } from "node:crypto";
import { chmodSync, chownSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { checksOf } from "./checks.mjs";

const DATA = process.env.DATA_DIR ?? "/data";
const LOGS = process.env.LOG_DIR ?? "/logs";
const SECRETS = process.env.SECRETS_DIR ?? "/run/secrets";
const REPO = process.env.REPO_URL ?? "git@github.com:assistant-ui/alto.git";
const BRANCH = process.env.BRANCH ?? "main";
const RELAY = process.env.RELAY_URL; // wss://…/runner
const PORT = Number(process.env.PORT ?? 8787);
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID ?? "5c52327048f352f85fb041947c406ab4";
// Three users, so the build's code can't change what runs with a secret: builder (no secret) installs and builds in a
// tree of its own; deployer (node) signs and deploys from a checkout of its own, with the build's output copied in; checker (no secret) packs a
// new CLI release again, in a checkout and install made for it (checkRelease).
const USERS = {
  builder: { uid: 1001, home: "/home/builder", cache: "/data/build-cache", tmp: "/data/build-tmp" },
  deployer: { uid: 1000, home: "/home/node", cache: "/data/deploy-cache", tmp: "/data/deploy-tmp" },
  checker: { uid: 1002, home: "/data/check/home", cache: "/data/check/cache", tmp: "/data/check/tmp" },
};
const POLL_MS = 60_000;
/** How long builder's checkout, store and caches stay warm before they are made anew. */
const BUILDER_FRESH_MS = 24 * 3600_000;

const MIRROR = join(DATA, "mirror.git"); // root's: the only place that holds the deploy key's fetches
// Each user owns a checkout and work folder. Only the installer sees the checker's retained downloads.
const CHECK = join(DATA, "check");
const SEALED = join(DATA, "checker-cache");
const TREES = {
  builder: { tree: join(DATA, "build"), store: join(DATA, "build-store"), work: join(DATA, "build-work") },
  deployer: { tree: join(DATA, "deploy"), store: join(DATA, "deploy-store"), work: join(DATA, "deploy-work") },
  checker: { tree: join(CHECK, "tree"), store: join(CHECK, "store"), work: join(CHECK, "work") },
};
// What the build makes that the deploy takes: copied, never run (deploy.mjs's own scripts are the deployer's checkout's).
const ARTIFACTS = ["workers/dashboard/dist", "workers/sandbox/dist"];
const STATE_FILE = join(DATA, "state.json");
/** What the deployed commit's shell was built from (its build's reads.txt, scripts/deploy.mjs): GET /reads, which pnpm land asks. */
const READS_FILE = join(DATA, "reads.json");
const HOST_GIT = process.env.HOST_GIT ?? "/host/alto.git"; // the Mac's clone, read-only (compose.yaml)
const CONFIRM_MS = 20_000;
const SSH_KEY = join(DATA, "ssh", "deploy_key");

const secret = (name) => {
  try {
    return readFileSync(join(SECRETS, name), "utf8").trim();
  } catch {
    return undefined;
  }
};
const webhookSecret = secret("webhook_secret");

const readState = () => {
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
};
const saveState = (s) => {
  writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(s, null, 2));
  renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
};
let state = readState();

/**
 * This folder as this runner was installed from it (install.sh, the Dockerfile's /app/installed): each file's git blob
 * id. A file main has otherwise is one install.sh hasn't put live: GET / names it, and the watchdog says so after an hour.
 */
const OWN = Object.fromEntries(
  readdirSync("/app/installed", { withFileTypes: true })
    .filter((f) => f.isFile() && f.name !== "README.md")
    .map(({ name }) => {
      const bytes = readFileSync(join("/app/installed", name));
      return [name, createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")];
    }),
);
/** The files of this folder that differ from the last deployed main's, by name; none before a deploy has read main's. */
const outdated = () => {
  const main = state.runnerFiles;
  return main ? [...new Set([...Object.keys(main), ...Object.keys(OWN)])].filter((name) => main[name] !== OWN[name]).sort() : [];
};

// logs-begin
// The logs folder is a volume now, root's (compose.yaml; the logs service mirrors it to the Mac), so builder can't write
// it. Still, as when it was a bind mount, which OrbStack lets every user in the container write: a symlink the build planted at a log's path would have root's appends land in any file it names (this
// script, deployer's tree). So the folder is held open, and each log is opened by name inside it, as openat would
// (/proc/self/fd/<fd>/<name>), with O_NOFOLLOW: a symlink, at the file or at runs/, is refused, never followed. And
// O_NONBLOCK, then only a regular file is read or written: a FIFO or a device planted there could hold root's open.
const { O_APPEND, O_CREAT, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY } = constants;
let logsFd;
function withLog(rel, flags, use) {
  logsFd ??= openSync(LOGS, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  const at = rel.lastIndexOf("/");
  const folder = at < 0 ? undefined : openSync(`/proc/self/fd/${logsFd}/${rel.slice(0, at)}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  try {
    const path = `/proc/self/fd/${folder ?? logsFd}/${rel.slice(at + 1)}`;
    const fd = openSync(path, flags | O_NOFOLLOW | O_NONBLOCK, 0o644);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile())
        throw Object.assign(new Error(`logs/${rel} isn't a file`), { code: "ENOTFILE" });
      return use(fd, stat.size);
    } finally {
      closeSync(fd);
    }
  } finally {
    if (folder !== undefined) closeSync(folder);
  }
}

/** Appends `text` to the log at `rel` under LOGS ("runner.log", "runs/<sha>.log"). */
function writeLog(rel, text) {
  withLog(rel, O_WRONLY | O_CREAT | O_APPEND, (fd) => writeSync(fd, text));
}
// logs-end

const log = (line) => {
  // One line each, whatever an error's message holds: a newline in one never starts a line of its own.
  const text = `${new Date().toISOString()} ${String(line).replace(/[\r\n\u2028\u2029]+/g, " ")}`;
  console.log(text);
  try {
    writeLog("runner.log", `${text}\n`);
  } catch {}
};

/**
 * Runs a command, its output appended to `out` (a run's log, as writeLog names it); resolves with its exit code. Past `limit` (2 minutes
 * unless said) its whole process group is stopped (SIGTERM, then SIGKILL 5 s on) and it fails, so a hung git or cf command fails the deploy, is logged
 * as one, and the next push runs.
 */
function run(cmd, args, { cwd = DATA, env = {}, as = "deployer", asRoot = as === "root", out, quiet = false, limit = 120_000 } = {}) {
  const user = USERS[as];
  return new Promise((done) => {
    const child = spawn(cmd, args, {
      cwd,
      env: {
        PATH: process.env.PATH,
        LANG: "C.UTF-8",
        CF_SEND_TELEMETRY: "false",
        WRANGLER_SEND_METRICS: "false",
        CI: "1",
        ...(asRoot ? { HOME: "/root" } : { HOME: user.home, XDG_CACHE_HOME: user.cache, TMPDIR: user.tmp }),
        ...env,
      },
      ...(asRoot ? {} : { uid: user.uid, gid: user.uid }),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let text = "";
    const take = (d) => {
      text += d;
      if (out && !quiet) {
        try {
          writeLog(out, d);
        } catch {}
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let timedOut = false;
    // SIGTERM first: scripts/deploy.mjs kills its parts (each in a process group of its own) on it; then SIGKILL.
    const kill = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {}
    };
    let hard;
    const timer = setTimeout(() => {
      timedOut = true;
      kill("SIGTERM");
      hard = setTimeout(() => kill("SIGKILL"), 5000);
    }, limit);
    let ended = false;
    const end = (r) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearTimeout(hard);
      done(r);
    };
    child.on("error", (e) => end({ code: 127, text: e.message }));
    child.on("close", (code) => end(timedOut ? { code: 124, text: `${text}\ntimed out after ${limit / 1000}s: killed\n` } : { code: code ?? 1, text }));
    // Killed for its time limit, it's done when it exits: its output pipes can stay open in what it handed them to (an
    // ssh client passes them to the kept master), and "close" would wait for that.
    child.on("exit", () => timedOut && end({ code: 124, text: `${text}\ntimed out after ${limit / 1000}s: killed\n` }));
  });
}
const must = async (label, ...a) => {
  const r = await run(...a);
  if (r.code !== 0) throw new Error(`${label} failed (exit ${r.code}): ${r.text.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`);
  return r.text;
};

// One SSH connection to GitHub kept open (the minute's poll keeps it up): a fetch skips the handshake, ~0.4 s. A git
// through it that fails or passes 8 s (one takes ~0.4 s) is killed, the connection's socket removed, and tried once more
// on a connection of its own, for 40 s, so a dead or stalled connection costs one git 8 s at most.
const CONTROL = join(DATA, "ssh", "github.sock");
const SSH = `ssh -i ${SSH_KEY} -o IdentitiesOnly=yes -o UserKnownHostsFile=/app/known_hosts -o StrictHostKeyChecking=yes -o ConnectTimeout=10`;
const SHARED = `${SSH} -o ControlMaster=auto -o ControlPath=${CONTROL} -o ControlPersist=5m`;
const ALONE = `${SSH} -o ControlMaster=no -o ControlPath=none`;

/** git on GitHub, as root with the deploy key: through the kept connection, else on a connection of its own. */
async function rootGit(args, out) {
  const git = (ssh, limit) => run("git", ["-C", MIRROR, ...args], { asRoot: true, cwd: DATA, env: { GIT_SSH_COMMAND: ssh }, out, limit });
  let r = await git(SHARED, 8000);
  if (r.code !== 0) {
    rmSync(CONTROL, { force: true });
    log(`ssh: git ${args[0]} through the kept connection ${r.code === 124 ? "passed 8 s" : "failed"}; its socket removed, trying on a connection of its own`);
    r = await git(ALONE, 40_000);
  }
  if (r.code !== 0) throw new Error(`git ${args[0]} failed (exit ${r.code}): ${r.text.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`);
  return r.text;
}

/** A user's folders, its alone: no other can read its tree's .git, its store or its home either. */
function makeFolders(as) {
  const { uid, home, cache, tmp } = USERS[as];
  for (const d of [...Object.values(TREES[as]), home, cache, tmp]) {
    mkdirSync(d, { recursive: true });
    chownSync(d, uid, uid);
    chmodSync(d, 0o700);
  }
}

function setup() {
  for (const d of [DATA, LOGS, join(LOGS, "runs"), join(DATA, "ssh")]) mkdirSync(d, { recursive: true });
  for (const as of ["builder", "deployer"]) makeFolders(as);
  const key = secret("deploy_key");
  if (!key) throw new Error(`no deploy_key in ${SECRETS}`);
  writeFileSync(SSH_KEY, `${key}\n`, { mode: 0o600 });
  if (!existsSync(join(MIRROR, "HEAD"))) {
    mkdirSync(MIRROR, { recursive: true });
    return run("git", ["init", "-q", "--bare", MIRROR], { asRoot: true, cwd: DATA }).then(() => run("git", ["-C", MIRROR, "remote", "add", "origin", REPO], { asRoot: true, cwd: DATA }));
  }
}

/** main's head on GitHub, without fetching. */
async function remoteHead() {
  const text = await rootGit(["ls-remote", "origin", `refs/heads/${BRANCH}`]);
  // Its line among ssh's (a kept connection that broke says so, and ssh connects anew by itself).
  const sha = /^([0-9a-f]{40})\s+refs\/heads\//m.exec(text)?.[1];
  if (!sha) throw new Error(`ls-remote said: ${text.trim() || "nothing"}`);
  return sha;
}

const RECENT_LIMIT = 20;

/** A deploy can change the check of a run before a restart. Keep the same runs as deploy does, newest first. */
function readRecent() {
  let lines;
  try {
    lines = withLog("runs.jsonl", O_RDONLY, (fd, size) => {
      // Read at most the last MiB. The first line may start before it and the last append may lack its newline.
      const tail = Buffer.alloc(Math.min(size, 1 << 20));
      const start = size - tail.length;
      let n = 0;
      while (n < tail.length) {
        const got = readSync(fd, tail, n, tail.length - n, start + n);
        if (!got) break;
        n += got;
      }
      const rows = tail.toString("utf8", 0, n).split("\n");
      return rows.slice(start ? 1 : 0, -1);
    });
  } catch (e) {
    if (e.code !== "ENOENT") log(`logs/runs.jsonl not read: ${e.code ?? e.message}`);
    return [];
  }
  const runs = [];
  while (lines.length && runs.length < RECENT_LIMIT) {
    const line = lines.pop();
    if (!line) continue;
    try {
      const run = JSON.parse(line);
      if (typeof run?.sha !== "string") continue;
      const reasons = run.reasons ?? [];
      if (Array.isArray(reasons) && reasons.every(Boolean)) runs.push(run);
    } catch {
      // An append after an interrupted write can leave a broken line further back, too.
    }
  }
  return runs;
}

// ---- Coalescing: one deploy at a time, at most one more queued, always of the newest main.
let running = false;
let dirty = false;
let pending = []; // what asked since the deploy that's running started
let current;
const recent = readRecent();

function kick(reason) {
  if (!reason.force && reason.after && (pending.some((r) => r.after === reason.after) || (current?.sha === reason.after && current.phase !== "confirm"))) return;
  pending.push({ ...reason, at: Date.now() });
  dirty = true;
  if (!running) void loop();
}

async function loop() {
  running = true;
  while (dirty) {
    dirty = false;
    const reasons = pending;
    pending = [];
    current = undefined;
    try {
      await deploy(reasons);
    } catch (e) {
      log(`deploy failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  running = false;
  current = undefined;
}

/** The lockfile, the workspace file and every package.json, by their blob ids: an install is due when this moves. */
async function installKey(as) {
  const text = await must("git ls-tree", "git", ["ls-tree", "-r", "HEAD"], { as, cwd: TREES[as].tree, quiet: true });
  const lines = text.split("\n").filter((l) => /\t(pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|(.*\/)?package\.json)$/.test(l));
  return createHash("sha256").update(`${process.env.PNPM_VERSION ?? ""}\n${lines.join("\n")}`).digest("hex").slice(0, 24);
}

/** What else was asked alongside a pre-push that's dropped (a push, a kick) is asked again. */
function requeue(reasons) {
  const rest = reasons.filter((r) => !r.prepush);
  if (rest.length) {
    pending.unshift(...rest);
    dirty = true;
  }
}

/** Push events by commit, for a pre-push run waiting on its own. */
const pushSeen = new Map();

/**
 * Whether GitHub took a commit pushed from this Mac: main is it, by its push event or an ls-remote every 300 ms, within
 * 20 s. Main moving to a third commit (neither the one it was nor this) is a no.
 */
function confirmation(sha) {
  let settle;
  let done = false;
  const promise = new Promise((resolve) => (settle = (r) => done || ((done = true), pushSeen.delete(sha), resolve({ ...r, at: Date.now() }))));
  pushSeen.set(sha, () => settle({ ok: true, by: "push event" }));
  void (async () => {
    const until = Date.now() + CONFIRM_MS;
    let before;
    while (!done && Date.now() < until) {
      const head = await remoteHead().catch(() => undefined);
      if (head === sha) return settle({ ok: true, by: "ls-remote" });
      if (head && before === undefined) before = head;
      else if (head && head !== before) return settle({ ok: false, why: `main moved to ${head.slice(0, 8)}` });
      await new Promise((r) => setTimeout(r, 300));
    }
    settle({ ok: false, why: `main wasn't it within ${CONFIRM_MS / 1000} s` });
  })();
  return { promise, stop: () => settle({ ok: false, why: "stopped" }) };
}

/**
 * Ends every process of `as`, builder or checker (any of its real, effective, saved or filesystem uids), so nothing the install or
 * build started outlives it: such a process could swap a file for a link while it's copied. Fails when some remain.
 */
async function stopUser(as) {
  const uid = String(USERS[as].uid);
  const left = () =>
    readdirSync("/proc").filter((pid) => {
      if (!/^\d+$/.test(pid)) return false;
      try {
        const status = readFileSync(`/proc/${pid}/status`, "utf8");
        // A zombie holds nothing; init (tini) reaps it.
        if (/^State:\s+Z/m.test(status)) return false;
        return /^Uid:(.*)$/m.exec(status)?.[1].trim().split(/\s+/).includes(uid) ?? false;
      } catch {
        return false; // gone meanwhile
      }
    });
  for (let i = 0; i < 50; i++) {
    const pids = left();
    if (!pids.length) return;
    for (const pid of pids) {
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`${as}'s processes won't stop: ${left().slice(0, 5).join(", ")}`);
}

/**
 * The build's output into deployer's checkout and folder, copied by root (neither user can read the other's): only
 * plain files and folders, so a link the build left can't make root read anything else. Each is deployer's after.
 */
async function copyArtifacts(out) {
  const b = TREES.builder;
  const d = TREES.deployer;
  const pairs = [...ARTIFACTS.map((p) => [join(b.tree, p), join(d.tree, p)]), [join(b.work, "run", "cli"), join(d.work, "run", "cli")]];
  for (const [from, to] of pairs) {
    if (!existsSync(from)) throw new Error(`the build made no ${from}`);
    const odd = await must("find", "find", [from, "!", "-type", "f", "!", "-type", "d"], { as: "root", out });
    if (odd.trim()) throw new Error(`the build left something that isn't a file or folder in ${from}: ${odd.trim().split("\n")[0]}`);
    if (to === join(d.work, "run", "cli") && existsSync(to)) {
      const previous = join(d.work, "run", "previous");
      rmSync(previous, { recursive: true, force: true });
      renameSync(to, previous);
    }
    rmSync(to, { recursive: true, force: true });
    mkdirSync(dirname(to), { recursive: true });
    await must("copy", "cp", ["-RP", "--no-preserve=all", from, to], { as: "root", out });
    await must("chown", "chown", ["-R", `${USERS.deployer.uid}:${USERS.deployer.uid}`, to], { as: "root", out });
    // What deployer opens with a secret: the copy itself, checked again.
    const copied = await must("find", "find", [to, "!", "-type", "f", "!", "-type", "d"], { as: "root", out });
    if (copied.trim()) throw new Error(`the copy has something that isn't a file or folder: ${copied.trim().split("\n")[0]}`);
  }
  chownSync(dirname(join(d.work, "run", "cli")), USERS.deployer.uid, USERS.deployer.uid);
}

/** `path`'s bytes, when it is a plain file (never through a link, never a FIFO that would hold root's open). */
function plainFile(path) {
  const fd = openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${path} isn't a file`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** A site that can still serve the last signed downloads goes live while the verifier packs their replacements. */
async function releasePlan(base, out) {
  const { tree, work } = TREES.deployer;
  const options = { cwd: tree, env: base, out };
  const cli = join(work, "run", "cli");
  const said = await must("cli unsigned", "node", ["packages/cli/scripts/site.mjs", "--unsigned", cli], options);
  const names = /^unsigned:(.*)$/m.exec(said)?.[1].trim().split(" ").filter(Boolean);
  if (!names) throw new Error("site.mjs didn't say which releases need a signature");
  if (!names.length || !state.deployed) return { names, split: false };
  // A change to the protocol, Workers, signing keys or release tooling must ship together.
  const diff = await run("git", ["diff", "--name-only", "--no-renames", "-z", state.deployed, base.ALTO_DEPLOY_SHA], { ...options, quiet: true });
  const independent = (path) => /^(apps\/|workers\/dashboard\/src\/|packages\/cli\/(src\/|agent-host\.json$))/.test(path) && path !== "packages/cli/src/release.ts";
  if (diff.code !== 0 || !diff.text.split("\0").filter(Boolean).every(independent)) return { names, split: false };
  const last = await run("node", ["packages/cli/scripts/site.mjs", "--current", join(work, "run", "previous")], options);
  return { names, split: last.code === 0 };
}

/** Only the installer can reach its downloads. It copies packages, never links them into the tree that runs pack. */
async function installChecker(out) {
  const { tree, store } = TREES.checker;
  mkdirSync(SEALED, { recursive: true, mode: 0o700 });
  const saved = join(SEALED, "store");
  const warm = existsSync(saved);
  if (warm) renameSync(saved, store);
  const args = ["--filter", "alto-cli...", "--filter", "@alto-internal/app-bundle...", "install", "--ignore-scripts", "--ignore-pnpmfile", "--frozen-lockfile", "--config.package-import-method=copy", "--prefer-offline", "--store-dir", store];
  const install = () => must("pnpm install (checker)", "pnpm", args, { as: "checker", cwd: tree, out, limit: 600_000 });
  try {
    await install();
  } catch (error) {
    if (!warm) throw error;
    await stopUser("checker");
    rmSync(store, { recursive: true, force: true });
    makeFolders("checker");
    await install();
  }
  await stopUser("checker");
  const linked = await must("check store", "find", [store, "-type", "f", "-links", "+1", "-print", "-quit"], { as: "checker", out });
  if (!linked.trim()) renameSync(store, saved);
}

/** A fresh checkout and install, apart from the builder. Compare both the archives and their release metadata before signing. */
async function checkRelease({ names, checkout, step, out, record }) {
  const cli = join(TREES.deployer.work, "run", "cli");
  await stopUser("checker");
  rmSync(CHECK, { recursive: true, force: true });
  mkdirSync(CHECK, { recursive: true });
  makeFolders("checker");
  try {
    const { work } = TREES.checker;
    await checkout("checker");
    const start = Date.now();
    await installChecker(out);
    record.parts["checker install"] = { ms: Date.now() - start };
    await step("pack", "checker", {});
    await stopUser("checker");
    for (const name of names) {
      for (const file of [`${name}.tgz`, `${name}.json`]) {
        if (!plainFile(join(cli, file)).equals(plainFile(join(work, "run", "cli", file)))) throw new Error(`${file} isn't what a clean install packs from this commit: not signed`);
      }
    }
  } finally {
    await stopUser("checker").catch(() => {});
    rmSync(CHECK, { recursive: true, force: true });
  }
}

/**
 * The live CLI and Alto Agent Host releases, as JSON for site.mjs's ALTO_CLI_LIVE, the same for the build's pack and the checker's: what the
 * site answers, or what this runner last put live (state.cli) when that is newer. Just after a deploy the site still
 * answers with the release before for some seconds, and an unchanged CLI would be signed as a new release. The site's is
 * the newer one when somebody deployed from elsewhere since. One that is in neither is left out.
 */
async function liveCli() {
  const read = async (path) => {
    try {
      const res = await fetch(`${LIVE_URL}/${path}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      return res.ok ? await res.json() : undefined;
    } catch {
      return undefined;
    }
  };
  const newest = (name, site) => {
    const kept = state.cli?.[name];
    if (!kept || site?.build >= kept.build) return site;
    log(`the site answers with ${name}'s release ${site?.build ?? "(none)"}, older than ${kept.build}, which this runner put live: compared with that one`);
    return kept;
  };
  const [alto, appos, host] = await Promise.all([read("alto-cli.json?names=alto-cli"), read("appos-cli.json"), read("alto-agent-host.json")]);
  return JSON.stringify({ "alto-cli": newest("alto-cli", alto), "appos-cli": newest("appos-cli", appos), "alto-agent-host": newest("alto-agent-host", host) });
}

/** The CLI and Alto Agent Host releases a deploy just put live, from what it deployed: the signed ones. */
function deployedCli() {
  const read = (name) => {
    try {
      const release = JSON.parse(plainFile(join(TREES.deployer.work, "run", "cli", `${name}.json`)).toString());
      return release.signature && Number.isInteger(release.build) ? release : undefined;
    } catch {
      return undefined;
    }
  };
  return { "alto-cli": read("alto-cli"), "appos-cli": read("appos-cli"), "alto-agent-host": read("alto-agent-host") };
}

async function deploy(reasons) {
  const t0 = Date.now();
  const times = {};
  let t = t0;
  const lap = (name) => {
    const now = Date.now();
    times[name] = now - t;
    t = now;
  };

  // 1. The newest main: fetched into root's mirror with the deploy key, then into node's checkout from there. Or a
  // commit being pushed from this Mac (the last thing asked was its pre-push), from the Mac's clone.
  const prepush = reasons.at(-1)?.prepush;
  let sha;
  let confirmed;
  if (prepush) {
    if ((await run("git", ["-C", HOST_GIT, "cat-file", "-e", `${prepush}^{commit}`], { cwd: DATA, quiet: true, limit: 5000 })).code !== 0) {
      log(`pre-push ${prepush.slice(0, 8)}: not in ${HOST_GIT}; its push event deploys it`);
      requeue(reasons);
      return;
    }
    sha = prepush;
    confirmed = confirmation(sha);
  } else {
    await rootGit(["fetch", "-q", "--depth=1", "--no-tags", "origin", `+refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    sha = (await must("git rev-parse", "git", ["-C", MIRROR, "rev-parse", BRANCH], { asRoot: true, cwd: DATA })).trim();
  }
  // A kick, or a deploy that found an older commit's Worker under a newer dashboard, deploys main even when it's
  // deployed already (each Worker unchanged from what's live is skipped).
  const force = reasons.some((r) => r.force);
  if (sha === state.deployed && !force) {
    confirmed?.stop();
    log(`main ${sha.slice(0, 8)} is deployed already (${reasons.map((r) => r.why).join(", ")})`);
    if (prepush) requeue(reasons);
    return;
  }
  // A commit that failed is tried again only when asked (its push, or POST /kick), not on every poll or reconnect.
  if (sha === state.failed && !reasons.some((r) => r.after === sha || r.force || r.prepush === sha)) return;
  let out = `runs/${sha}.log`;
  for (let n = 2; existsSync(join(LOGS, out)); n++) out = `runs/${sha}-${n}.log`;
  try {
    writeLog(out, `${new Date().toISOString()} deploying ${sha} for ${JSON.stringify(reasons)}\n`);
  } catch (e) {
    log(`logs/${out} not written: ${e.code ?? e.message}`);
  }
  current = { sha, startedAt: new Date(t0).toISOString(), phase: "fetch", ...(prepush && { prepush: true }) };
  const record = { sha, log: out, startedAt: new Date(t0).toISOString(), reasons, times, parts: {}, ...(prepush && { prepush: true }) };
  const event = reasons.find((r) => r.after === sha);
  if (event) {
    record.queued = Math.max(0, t0 - event.at);
    if (event.pushedAt) record.eventAfter = event.at - event.pushedAt;
  }
  // A queued delivery may be delayed or out of order. Only main itself can supersede the running commit.
  const moved = async () => {
    if (!pending.some((r) => r.after && r.after !== sha)) return false;
    const head = await remoteHead().catch(() => undefined);
    if (!head || head === sha) return false;
    record.superseded = head;
    return true;
  };
  try {
    // Each user's own checkout of the commit: init (once), fetch, check out, clean (node_modules stay).
    const checkout = async (as) => {
      const { tree } = TREES[as];
      const git = (label, args) => must(label, "git", args, { as, cwd: tree, out });
      if (!existsSync(join(tree, ".git"))) await git("git init", ["init", "-q", tree]);
      if (prepush) await git("git fetch", ["fetch", "-q", "--depth=1", "--no-tags", "--upload-pack=git -c uploadpack.allowAnySHA1InWant=true upload-pack", HOST_GIT, sha]);
      else await git("git fetch", ["fetch", "-q", "--depth=1", "--no-tags", MIRROR, `+refs/heads/${BRANCH}:refs/remotes/mirror/${BRANCH}`]);
      await git("git checkout", ["checkout", "-qf", "--detach", sha]);
      await git("git clean", ["clean", "-qffdx", "-e", "node_modules"]);
    };
    // Install only when the lockfile or a package.json moved since that user's last install.
    const install = async (as) => {
      const { tree, store } = TREES[as];
      const key = await installKey(as);
      const at = `installed_${as}`;
      if (key === state[at] && existsSync(join(tree, "node_modules", ".modules.yaml"))) return;
      // Forgotten first: an install that fails halfway leaves node_modules that match no key, so the next run installs.
      state = { ...state, [at]: undefined };
      saveState(state);
      await must(`pnpm install (${as})`, "pnpm", ["install", "--frozen-lockfile", "--ignore-scripts", "--prefer-offline", "--store-dir", store], { as, cwd: tree, out, limit: 600_000 });
      state = { ...state, [at]: key };
      saveState(state);
      record.installed = [...(record.installed ?? []), as];
    };

    if (prepush) {
      // Nothing of the commit runs, nor is checked out or installed, until GitHub's main is it.
      current.phase = "confirm";
      const c = await confirmed.promise;
      lap("confirm");
      if (!c.ok) {
        log(`pre-push ${sha.slice(0, 8)} dropped: ${c.why}`);
        Object.assign(record, { dropped: c.why, total: Date.now() - t0 });
        return;
      }
      record.confirmedBy = c.by;
      record.confirmedAt = new Date(c.at).toISOString();
    }

    // The commit's own scripts/deploy.mjs: build as builder, in its tree, with no secret; a new CLI release packed
    // again as checker (checkRelease); then sign (the release
    // key alone) and deploy (the two Cloudflare tokens alone) as deployer, from deployer's checkout, with the build's output
    // (ARTIFACTS and the CLI's release) copied in by root. The build's code can change its own tree, node_modules and
    // pnpm store, never deployer's: what runs with a secret is the commit's files and the lockfile's packages.
    const releases = liveCli();
    const base = { ALTO_DEPLOY_SHA: sha, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
    const step = async (name, as, env) => {
      if (name !== "pack") current.phase = name;
      const start = Date.now();
      // Longer than deploy.mjs's own deadline (4 min), which kills its parts first.
      const r = await run("node", ["scripts/deploy.mjs", name, join(TREES[as].work, "run")], { as, cwd: TREES[as].tree, env: { ...base, ...env }, out, limit: 300_000 });
      const summary = JSON.parse(/^deploy\.mjs: (.*)$/m.exec(r.text)?.[1] ?? "{}");
      for (const [part, detail] of Object.entries(summary.parts ?? {})) record.parts[name === "release" ? "release " + part : part] = detail;
      if (r.code === 3) return { ...summary, olderUnder: true };
      if (r.code !== 0) throw new Error(`${name} failed (exit ${r.code}): ${(summary.errors ?? []).join("; ") || r.text.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`);
      if (name === "pack") record.parts["checker pack"] = { ms: Date.now() - start };
      else lap(name);
      return summary;
    };
    current.phase = "checkout";
    // Builder's folders start over once a day, so nothing a build left there lasts longer than that.
    if (!(Date.now() - (state.builderFresh ?? 0) < BUILDER_FRESH_MS)) {
      await stopUser("builder");
      for (const d of [...Object.values(TREES.builder), USERS.builder.home, USERS.builder.cache, USERS.builder.tmp]) rmSync(d, { recursive: true, force: true });
      makeFolders("builder");
      state = { ...state, installed_builder: undefined, builderFresh: Date.now() };
      saveState(state);
    }
    const builder = (async () => {
      await checkout("builder");
      await install("builder");
    })();
    // Deployer's checkout and install go alongside the build.
    const deployer = (async () => {
      await checkout("deployer");
      await install("deployer");
    })().catch((e) => {
      throw Object.assign(e, { phase: "deployer's checkout or install" });
    });
    // Each failure is this deploy's; neither part is left running into the next.
    const settled = async (...parts) => {
      const results = await Promise.allSettled(parts);
      const failed = results.find((r) => r.status === "rejected");
      if (failed) throw failed.reason;
    };
    await settled(builder.then(async () => {
      base.ALTO_CLI_LIVE = await releases;
      lap("checkout and install");
      if (!(await moved())) await step("build", "builder", {});
    }), deployer);
    if (record.superseded || (await moved())) return;
    current.phase = "copy";
    await stopUser("builder");
    await copyArtifacts(out);
    // The build's word on what it read, taken as text while builder is stopped; kept once this commit is live.
    let reads;
    try {
      const bytes = plainFile(join(TREES.builder.work, "run", "reads.txt"));
      if (bytes.length < 4 << 20) reads = bytes.toString().split("\n").filter((line) => line && !line.startsWith("/") && !line.includes(".."));
    } catch {}
    lap("copy");
    const token = secret("cloudflare_api_token");
    if (!token) throw new Error(`no cloudflare_api_token in ${SECRETS}`);
    const builtFiles = secret("built_files_r2_token");
    const main = `http://127.0.0.1:${PORT}/main`;
    const publish = (name) => step(name, "deployer", { CLOUDFLARE_API_TOKEN: token, ALTO_DEPLOY_MAIN_URL: main, ...(builtFiles && { ALTO_BUILT_FILES_R2_TOKEN: builtFiles }) });
    const releaseKey = secret("alto_cli_release_key");
    let deployed;
    if (releaseKey) {
      current.phase = "check";
      const { names, split } = await releasePlan(base, out);
      if (names.length) {
        record.releases = names;
        const check = checkRelease({ names, checkout, step, out, record });
        if (split) {
          await settled(check, publish("site").then((site) => {
            if (site.superseded || site.olderUnder) deployed = site;
            else record.siteAt = new Date().toISOString();
          }));
        } else await check;
        lap("check");
      }
      if (!deployed && (await moved())) return;
      if (!deployed) await step("sign", "deployer", { ALTO_CLI_RELEASE_KEY: releaseKey });
    }
    deployed ??= await publish(record.siteAt ? "release" : "deploy");
    if (deployed.olderUnder) {
      log(`${sha.slice(0, 8)}'s cloud or sandbox may be live under a newer dashboard (${(deployed.live ?? deployed.main)?.slice(0, 8)}): deploying main again`);
      record.superseded = deployed.live ?? deployed.main;
      kick({ why: "older Worker under a newer dashboard", force: true });
      return;
    }
    if (deployed.superseded) {
      // Main moved: its newest deploys next, push event or not.
      if (deployed.main) dirty = true;
      log(`${sha.slice(0, 8)} not deployed: ${deployed.main ? `main moved to ${deployed.main.slice(0, 8)}` : `${deployed.live?.slice(0, 8)}, newer, is live`}`);
      record.superseded = deployed.main ?? deployed.live;
      return;
    }

    const tree = await run("git", ["ls-tree", "HEAD", "infra/deploy-runner/"], { as: "deployer", cwd: TREES.deployer.tree, quiet: true });
    const files = [...tree.text.matchAll(/^\d+ blob ([0-9a-f]{40})\tinfra\/deploy-runner\/(.+)$/gm)].filter(([, , name]) => name !== "README.md").map(([, id, name]) => [name, id]);
    state = { ...state, deployed: sha, failed: undefined, cli: deployedCli(), ...(files.length && { runnerFiles: Object.fromEntries(files) }) };
    saveState(state);
    try {
      if (reads) writeFileSync(READS_FILE, JSON.stringify({ sha, files: reads }));
      else rmSync(READS_FILE, { force: true });
    } catch {}
    const liveAt = Date.now();
    // The push of this sha, when its event came: GitHub's pushed_at is whole seconds, so push to live is ±1 s.
    const push = event?.pushedAt ? event : undefined;
    Object.assign(record, { ok: true, total: liveAt - t0, liveAt: new Date(liveAt).toISOString(), ...(push && { pushToLive: liveAt - push.pushedAt, eventAfter: push.at - push.pushedAt }) });
    // A pre-push run: from GitHub having the commit (its first sight of it) to live.
    if (record.confirmedAt) record.confirmedToLive = liveAt - Date.parse(record.confirmedAt);
    const since = push ? ` (push to live ${secs(record.pushToLive)})` : record.confirmedAt ? ` (pre-push; on GitHub to live ${secs(record.confirmedToLive)}, seen by ${record.confirmedBy})` : "";
    log(`deployed ${sha.slice(0, 8)} in ${secs(record.total)}${since}: ${Object.entries(times).map(([k, v]) => `${k} ${secs(v)}`).join(", ")}; ${summarize(record.parts)}`);
    keepTime(record);
  } catch (e) {
    if (current && e?.phase) current.phase = e.phase;
    lap(current?.phase ?? "fail");
    Object.assign(record, { ok: false, total: Date.now() - t0, error: e instanceof Error ? e.message : String(e) });
    state = { ...state, failed: sha };
    saveState(state);
    log(`deploy failed: ${sha.slice(0, 8)} at ${current?.phase}: ${record.error} (logs/${out})`);
  } finally {
    for (const as of ["builder", "checker"]) await stopUser(as).catch((e) => log(`after ${sha?.slice(0, 8)}: ${e.message}`));
    confirmed?.stop();
    // A pre-push GitHub didn't confirm, dropped or failed (its fetch, say): what came with it is asked again.
    if (prepush && !record.confirmedAt) requeue(reasons);
    else void report(record, reasons).catch((e) => log(`check: not posted for ${sha.slice(0, 8)}: ${e.message}`));
    try {
      writeLog("runs.jsonl", `${JSON.stringify(record)}\n`);
    } catch (e) {
      log(`logs/runs.jsonl not written: ${e.code ?? e.message}`);
    }
    recent.unshift(record);
    recent.length = Math.min(recent.length, RECENT_LIMIT);
  }
}

const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

// Main's confirmation is the start of a local push. A remote push includes delivery and time in the queue.
const LIMITS = { p50: 6000, p95: 8000, p99: 10000 };
const SITE_SIGNALS = { p50: "site median", p95: "site slowest twentieth", p99: "site slowest hundredth" };

function keepTime(record) {
  const elapsed = record.confirmedToLive ?? record.pushToLive;
  if (elapsed === undefined) return;
  const { parts, times, sha } = record;
  const at = sha.slice(0, 8);
  const unchanged = ["cloud", "sandbox", "dashboard promote"].every((part) => parts[part]?.skipped);
  const kind = record.releases ? "release" : unchanged ? "unchanged" : "site";
  const budget = kind === "unchanged" ? 1000 : LIMITS.p99;
  if (elapsed > budget) {
    const phases = Object.entries(times).filter(([name]) => name !== "confirm");
    if (!record.confirmedAt) phases.push(["delivery", record.eventAfter ?? 0], ["queue", record.queued ?? 0]);
    const [name, ms] = phases.sort((a, b) => b[1] - a[1])[0];
    record.overBudget = { kind, budget, elapsed, longest: name, ms };
    log(`deploy budget: ${at} ${kind} ${secs(elapsed)}; longest phase ${name} ${secs(ms)}`);
  }
  const slow = { ...state.slow };
  // The words before the parentheses identify the case. Numbers don't distinguish signals.
  const signal = (key, late, detail) => {
    if (late || slow[key]) log(`${late ? "" : "over: "}deploy slow: ${key} (${detail})`);
    slow[key] = late;
  };
  signal("single push", elapsed > 15000, `${at}, ${kind}, ${secs(elapsed)}, limit 15s`);
  const samples = { ...state.samples, [kind]: [...(state.samples?.[kind] ?? []), elapsed].slice(-100) };
  const sorted = [...samples[kind]].sort((a, b) => a - b);
  const stats = Object.fromEntries(Object.keys(LIMITS).map((p) => [p, sorted[Math.ceil(sorted.length * Number(p.slice(1)) / 100) - 1]]));
  record.latency = { kind, count: sorted.length, ...stats };
  if (sorted.length === 100 && kind === "site") {
    for (const [p, limit] of Object.entries(LIMITS)) {
      const key = SITE_SIGNALS[p];
      if ((stats[p] > limit) !== !!slow[key]) signal(key, stats[p] > limit, `${secs(stats[p])} over 100 pushes, limit ${secs(limit)}`);
    }
  }
  state = { ...state, samples, slow };
  saveState(state);
}

// ---- GitHub: each deploy as a check run named "Deploy" on its commit, from GitHub having the push (its pushed_at, or
// a pre-push's confirmation) to live. Posted as a GitHub App (github_app_id and
// github_app_key in /run/secrets; the App needs Checks: write on Alto), with a token of checks: write alone.
// By GitHub's id, which a rename (appOS to alto) keeps: the token, the installation and the checks never name the repo.
const GITHUB_REPO_ID = 1459748389;
const LIVE_URL = "https://alto-os.com";
const appId = secret("github_app_id");
const appKey = secret("github_app_key");
let appToken; // { token, until }

async function github(path, { method = "GET", body, token } = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "alto-deploy-runner", ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${answer.message ?? ""}`.trim());
  return answer;
}

/** An installation token for Alto that can write checks and nothing else, kept until 5 minutes before it ends. */
async function checksToken() {
  if (appToken && appToken.until > Date.now()) return appToken.token;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const jwt = `${head}.${createSign("RSA-SHA256").update(head).sign(appKey).toString("base64url")}`;
  const { id } = await github(`/repositories/${GITHUB_REPO_ID}/installation`, { token: jwt });
  const t = await github(`/app/installations/${id}/access_tokens`, { method: "POST", token: jwt, body: { repository_ids: [GITHUB_REPO_ID], permissions: { checks: "write" } } });
  appToken = { token: t.token, until: Date.parse(t.expires_at) - 5 * 60_000 };
  return appToken.token;
}

/** The run's check, and one for each push it took the place of. */
async function report(record, reasons) {
  if (!appId || !appKey) return;
  const token = await checksToken();
  const at = (sha) => {
    if (sha === record.sha && record.confirmedAt) return Date.parse(record.confirmedAt);
    const times = reasons.filter((r) => r.after === sha).map((r) => r.pushedAt ?? r.at);
    return times.length ? Math.min(...times) : Date.parse(record.startedAt);
  };
  const post = (sha, conclusion, title, summary, end = Date.now()) =>
    github(`/repositories/${GITHUB_REPO_ID}/check-runs`, {
      method: "POST",
      token,
      body: { name: "Deploy", head_sha: sha, status: "completed", conclusion, started_at: new Date(Math.min(at(sha), end)).toISOString(), completed_at: new Date(end).toISOString(), details_url: LIVE_URL, output: { title, summary } },
    });
  const phases = [
    "| phase | time |",
    "| --- | --- |",
    ...Object.entries(record.times).map(([k, v]) => `| ${k} | ${secs(v)} |`),
    ...Object.entries(record.parts).map(([k, v]) => `| ${k} | ${v.skipped ? "unchanged, " : ""}${secs(v.ms)} |`),
  ];
  if (record.eventAfter !== undefined) phases.push(`| delivery | ${secs(record.eventAfter)} |`);
  if (record.queued !== undefined) phases.push(`| queue | ${secs(record.queued)} |`);
  if (record.siteAt) phases.push(`| site live | ${secs(Date.parse(record.siteAt) - at(record.sha))} |`);
  if (record.latency) {
    const { kind, count, p50, p95, p99 } = record.latency;
    phases.push("", `${kind} (last ${count}) · P50 ${secs(p50)} · P95 ${secs(p95)} · P99 ${secs(p99)}`);
  }
  const liveAt = record.ok ? Date.parse(record.liveAt) : undefined;
  const checks = checksOf(record, reasons, { recent, state, times: { live: record.ok && secs(liveAt - at(record.sha)), phases: phases.join("\n") } });
  for (const { sha, conclusion, title, summary } of checks) await post(sha, conclusion, title, summary, sha === record.sha ? liveAt : undefined);
}
/** Each part's time, and whether it was unchanged and skipped (the Worker deploy's own line). */
const summarize = (parts) => Object.entries(parts).map(([k, v]) => `${k} ${v.skipped ? "unchanged " : ""}${secs(v.ms)}`).join(", ");

// ---- Events: GitHub's push webhook, straight or through the relay.
function verified(body, signature) {
  if (!webhookSecret || typeof signature !== "string" || !signature.startsWith("sha256=")) return false;
  const want = Buffer.from(`sha256=${createHmac("sha256", webhookSecret).update(body).digest("hex")}`);
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** A delivery: kicks a deploy when it's a push to main. */
function onDelivery({ event, delivery, signature, body }, via) {
  if (!verified(body, signature)) {
    // Nothing of the delivery's own text: it's anyone's.
    log(`webhook: refused a delivery via ${via} with a bad signature${/^[0-9a-f-]{36}$/.test(delivery ?? "") ? ` (${delivery})` : ""}`);
    return 401;
  }
  if (event !== "push") return 204;
  const push = JSON.parse(body);
  if (push.ref !== `refs/heads/${BRANCH}` || push.deleted) return 204;
  const confirm = pushSeen.get(push.after);
  if (confirm) {
    confirm();
    return 202;
  }
  kick({ why: `push ${String(push.after).slice(0, 8)} via ${via}`, delivery, after: push.after, pushedAt: typeof push.repository?.pushed_at === "number" ? push.repository.pushed_at * 1000 : undefined });
  return 202;
}

let relayDown = 0; // failed connects in a row: the next waits longer, up to a minute, and only the first is logged
function connectRelay() {
  if (!RELAY || !webhookSecret) return;
  // The relay lets in a runner whose key hashes to the SHA-256 in its config: this HMAC of the webhook's secret, so
  // there's no second secret to keep (relay/cloudflare.config.ts says how to get the hash).
  // "appos-deploy-runner", not Alto: the relay holds this key's hash (RUNNER_KEY_SHA256), so the string stays.
  const key = createHmac("sha256", webhookSecret).update("appos-deploy-runner").digest("hex");
  let alive = Date.now();
  let pinger;
  const ws = new WebSocket(`${RELAY}?key=${key}`);
  ws.onopen = () => {
    relayDown = 0;
    // The relay checks each delivery's signature with it.
    ws.send(JSON.stringify({ secret: webhookSecret }));
    log("relay: connected");
    pinger = setInterval(() => {
      if (Date.now() - alive > 75_000) ws.close();
      else ws.send("ping");
    }, 30_000);
    // A push while it was away: the relay sends its last delivery, and this checks main besides.
    kick({ why: "relay connected" });
  };
  ws.onmessage = (m) => {
    alive = Date.now();
    if (m.data === "pong") return;
    try {
      onDelivery(JSON.parse(m.data), "relay");
    } catch (e) {
      log("relay: a message that isn't a delivery, ignored");
    }
  };
  ws.onclose = (e) => {
    clearInterval(pinger);
    const wait = Math.min(60_000, 1000 * 2 ** relayDown++);
    if (relayDown === 1) log(`relay: closed (${e.code}); trying again, every minute at most`);
    setTimeout(connectRelay, wait);
  };
  ws.onerror = () => {};
}

async function poll() {
  try {
    if (!running && (await remoteHead()) !== state.deployed) kick({ why: "poll" });
  } catch (e) {
    log(`poll: ${e.message}`);
  }
}

const server = createServer((req, res) => {
  const reply = (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body, null, 2));
  };
  if (req.method === "GET" && req.url === "/") return reply(200, { deployed: state.deployed, running: current ?? false, queued: dirty, relay: RELAY ?? null, outdated: outdated(), recent });
  if (req.method === "GET" && req.url === "/reads") {
    try {
      const body = readFileSync(READS_FILE);
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(body);
    } catch {
      return reply(404, { error: "none" });
    }
  }
  if (req.method === "GET" && req.url === "/main") {
    remoteHead().then(
      (sha) => (res.writeHead(200, { "content-type": "text/plain" }), res.end(sha)),
      (e) => (res.writeHead(502), res.end(e.message)),
    );
    return;
  }
  // Both POSTs carry the hook's header, which a web page can't send without a CORS preflight this never answers.
  if (req.method === "POST" && req.url === "/kick") {
    if (req.headers["x-alto-prepush"] !== "1") return reply(403);
    kick({ why: "kick", force: true });
    return reply(202, { queued: true });
  }
  if (req.method === "POST" && req.url === "/prepush") {
    // A commit, from the Mac's pre-push hook (the port is bound to its loopback). It must carry the hook's header,
    // which a web page can't send without a CORS preflight this never answers. Its commit is only fetched until
    // GitHub's main is it.
    if (req.headers["x-alto-prepush"] !== "1") return reply(403);
    let body = "";
    req.on("data", (c) => (body += c).length > 100 && req.destroy());
    req.on("end", () => {
      const sha = body.trim();
      if (!/^[0-9a-f]{40}$/.test(sha)) return reply(400);
      kick({ why: `pre-push ${sha.slice(0, 8)}`, prepush: sha });
      reply(202, { queued: true });
    });
    return;
  }
  if (req.method === "POST" && req.url === "/github") {
    const chunks = [];
    let size = 0;
    // GitHub's push payloads are a few KB; the relay takes as much.
    req.on("data", (c) => ((size += c.length) > 1 << 20 ? req.destroy() : chunks.push(c)));
    req.on("end", () => {
      const h = req.headers;
      try {
        reply(onDelivery({ event: h["x-github-event"], delivery: h["x-github-delivery"], signature: h["x-hub-signature-256"], body: Buffer.concat(chunks).toString("utf8") }, "webhook"));
      } catch {
        reply(400);
      }
    });
    return;
  }
  reply(404);
});

await setup();
server.listen(PORT, () => log(`listening on :${PORT}; relay ${RELAY ?? "off"}; deployed ${state.deployed ?? "nothing yet"}`));
connectRelay();
setInterval(poll, POLL_MS);
kick({ why: "start" });
