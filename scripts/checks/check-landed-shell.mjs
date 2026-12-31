#!/usr/bin/env node
// After a landing that changed what the shell is built from: whether an app's tab opens in the shell of the landed commit
// (check-shell-load.mjs). `pnpm land` starts it right after the push (scripts/land.mjs) and doesn't wait: nothing is held
// for it, the deploy either. It checks out the commit in a folder of its own, installs and builds there, so what happens
// in the lander's worktree meanwhile, or to it, doesn't matter.
//
// The look needs the live site, so a tab that doesn't open says nothing yet of whose fault it is: an outage, the app's
// own release and a fault older than this landing look the same. A comparison tells: main as it was before the landing
// is built and looked at too, by the landed commit's check, and then the landed shell once more. Its answers, each in
// the lander's terminal, when there is one:
//   it opens
//   it doesn't, and main before it does, twice over: this landing's fault. With the command that takes it back, and a
//     line in the log of Alto's health check (infra/health: "… alto health: …"), which nomOS's error sources read, with
//     whose commit it is: most landings have no terminal. The next landed shell that has the commit in it and opens an
//     app says the same after "over: "
//   it doesn't, and main before it doesn't either: not this landing. Said, with what the look saw; no command, no line
//   it didn't, main before it does, and at the second look it does: a fault that passed. Said; no command, no line
//   it couldn't look (no browser, an install that fails, a check that crashes, main before it that doesn't build): what is missing, and nothing
//     against the landing. In the log once, till a later look runs, which says it's over. Not there: a landed shell that
//     doesn't build, which the deploy says.
//   node scripts/checks/check-landed-shell.mjs <main before> <landed commit> [<run>]
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const [base, sha, run] = process.argv.slice(2);
const HEALTH = process.env.ALTO_HEALTH_LOGS ?? join(homedir(), ".alto-deploy-runner/logs/health");
const LOG = join(HEALTH, "health.log");
/** What its lines in the log begin with, after their time: a shell whose tab doesn't open, its commit next; and no look. */
const SHUT = "alto health: an app's tab doesn't open in the shell landed as ";
const BLIND = "alto health: landed shells aren't looked at ";
/** To the lander's terminal, which land.mjs hands over as this fd and which may be gone by now; run by hand, to this one. */
const LANDER = Number(process.env.LANDER_FD ?? 2);
function tell(line) {
  try {
    writeSync(LANDER, `${line}\n`);
  } catch {}
}

const root = process.cwd();
const exec = promisify(execFile);
const at = (cwd, limit = 5 * 60_000) => (cmd, ...args) => exec(cmd, args, { cwd, maxBuffer: 64 << 20, timeout: limit, killSignal: "SIGKILL" });
const clone = (await at(root)("git", "rev-parse", "--path-format=absolute", "--git-common-dir")).stdout.trim();
// Not in the lander's worktree: it may be removed meanwhile.
process.chdir(tmpdir());
const git = (...args) => at(tmpdir())("git", `--git-dir=${clone}`, ...args);
const short = sha.slice(0, 9);
const note = (line) => existsSync(HEALTH) && appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
const words = (e) => `${e.stdout ?? ""}${e.stderr ?? ""}`.trim() || e.message;

/** The part of a build's output that says why it failed: from its first error on, or its end. */
function whatFailed(out) {
  const lines = out.split("\n");
  const from = lines.findIndex((l) => /\berror\b/i.test(l));
  return (from < 0 ? lines.slice(-15) : lines.slice(from, from + 15)).map((l) => l.slice(0, 300)).join("\n");
}

/** One line for a shell: what takes the landing back, whole. */
async function takeBack() {
  const commits = (await git("rev-list", `${base}..${sha}`)).stdout.split("\n").filter(Boolean);
  const said = commits.map((c) => ` -m "This reverts commit ${c}."`).join("");
  return `cd '${root}' && git revert --no-commit ${base.slice(0, 9)}..${short} && git commit -m "Take back ${short}: no app's tab opened in its shell"${said} && pnpm land${run ? ` --run ${run}` : ""}`;
}

/** The lines in the log that begin with `start` and that no later one says is over. */
function open(start) {
  if (!existsSync(LOG)) return [];
  const lines = new Set();
  for (const line of readFileSync(LOG, "utf8").split("\n")) {
    const text = line.replace(/^\S+ /, "");
    if (text.startsWith(start)) lines.add(text);
    else if (text.startsWith(`over: ${start}`)) lines.delete(text.slice("over: ".length));
  }
  return [...lines];
}
const over = (lines) => lines.forEach((text) => note(`over: ${text}`));

/** It couldn't look: said, and in the log unless a line there says so already. */
function blind(why, logged = true) {
  tell(`\nland: ${short} is on main, and its shell wasn't looked at: ${why}`);
  // Its reason: the line that names an error, where there is one (a script that crashed begins with where, not why).
  const lines = why.split("\n");
  const first = (lines.find((l) => /\b\w*Error\b.*[:\]]/.test(l)) ?? lines.find((l) => /[a-z]/i.test(l)))?.trim().slice(0, 200);
  if (logged && !open(BLIND).length) note(`${BLIND}(${first})`);
}

/** This shell opens an app's tab: the lines that said a look couldn't be made, or that a shell this one has in it doesn't, are over. */
async function opens() {
  over(open(BLIND));
  for (const text of open(SHUT)) if (await git("merge-base", "--is-ancestor", text.slice(SHUT.length).split(" ")[0], sha).then(() => true, () => false)) over([text]);
}

const dir = mkdtempSync(join(tmpdir(), "alto-landed-"));
const tree = join(dir, "alto");
const before = join(dir, "before");
/** `commit` checked out in `to`, installed and its shell built; what the build said when it failed. */
async function built(commit, to) {
  await git("worktree", "add", "--detach", "--quiet", to, commit);
  await at(to)("pnpm", "install", "--frozen-lockfile", "--prefer-offline", "--ignore-scripts");
  return at(to)("pnpm", "dashboard:build:shell").then(() => undefined, words);
}
/** The landed commit's check on the shell built in `of`: its exit code (check-shell-load.mjs: 0 an app opened, 3 it didn't, anything else no look, a check that crashes too) and its words. */
const check = (of) => at(tree)("node", "scripts/checks/check-shell-load.mjs", join(of, "workers/dashboard/dist")).then(({ stdout }) => ({ code: 0, said: stdout.trim() }), (e) => ({ code: e.code, said: words(e) }));

/** Whether an app's tab opened, and whose fault it is when it didn't: told and logged. */
async function look() {
  const first = await check(tree);
  if (first.code === 0) return tell(`land: ${short}: ${first.said}`), opens();
  if (first.code !== 3) return blind(first.said);
  // It doesn't open. Main before the landing says whether that is the landing's.
  const failed = await built(base, before);
  const was = failed ? { said: `it doesn't build here:\n${whatFailed(failed)}` } : await check(before);
  if (was.code === 3) return tell(`\nland: ${short} is on main, and no app's tab opens in its shell, nor in the shell of main before it (${base.slice(0, 9)}): not this landing's.\n${first.said}`);
  if (was.code !== 0) return blind(`no app's tab opens in its shell, and main before it (${base.slice(0, 9)}) couldn't be looked at for comparison: ${was.said}\n${first.said}`);
  const again = await check(tree);
  if (again.code === 0) return tell(`\nland: ${short} is on main. No app's tab opened in its shell at first, and one does now, as in main before it: a fault that passed.\n${first.said}`), opens();
  if (again.code !== 3) return blind(again.said);
  over(open(BLIND));
  tell(`\n${"!".repeat(72)}\nland: ${short} is on main, and no app's tab opens in its shell, twice, while one does in main before it (${base.slice(0, 9)}):\n${again.said}\nThis takes it back:\n  ${await takeBack()}\n${"!".repeat(72)}`);
  const [author, subject] = (await git("log", "-1", "--format=%an%x00%s", sha)).stdout.trim().split("\0");
  note(`${SHUT}${short} (${(again.said.split("\n")[1] ?? again.said).trim().slice(0, 200)}; "${subject}" by ${author}${run ? `, run ${run}` : ""}; it goes back with git revert ${base.slice(0, 9)}..${short})`);
}

try {
  const failed = await built(sha, tree);
  if (failed) blind(`it doesn't build here:\n${whatFailed(failed)}`, false);
  else await look();
} catch (e) {
  blind(whatFailed(words(e)));
} finally {
  for (const made of [tree, before]) await git("worktree", "remove", "--force", made).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
