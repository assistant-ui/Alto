// pnpm land: puts a worktree's commits on main, for appOS (scripts/land.mjs) and every repo that lands the same way
// (the Board pins this package from git and runs it from its own scripts/land.mjs). Each repo says what it checks;
// the rest is the same everywhere:
//   1. fetch main, and rebase onto it (HEAD moved during the fetch stops it; a conflict stops it, naming the files; the
//      rebase is left for you to finish).
//      It refuses first a branch with a merge commit (a rebase would flatten it) and a commit subject over 72 characters.
//      pnpm land --run <agent id> (the builder's): each commit being landed gets a `Run: <id>` trailer (git rebase
//      --trailer), so a review finding about it reaches the builder that made it. Without it, no trailer.
//   2. install when the lockfile moved, and check what the branch's commits can break (the repo's `checks`, when it
//      has any: appOS has none, its build errors are caught when the release builds)
//   3. push what it rebased to main (HEAD moved meanwhile, by a branch switch or a commit, stops it). Main having moved
//      meanwhile: fetch, rebase and push again, up to 5 times, checking again only what came in touches, and whatever
//      wasn't checked before
// A land that fails at a step (fetch, rebase, install, the check, push) leaves a line in the machine's failure log,
// ~/.local/state/appos/land-failures.log (nomOS Server reads it as error cases): the repo, the step and the error's
// first line. It never stashes, force-pushes or skips the pre-push hook.
//
// land({ name, checks }) — `name` says whose land it is in the failure log ("appOS", "Board"); `checks` (optional):
//   step                    the check's name in land's lines and the failure log ("check")
//   ready()                 a reason the worktree can't be checked yet (no node_modules), or nothing
//   readers()               what the tree reads, computed once and handed to affected() (may be anything)
//   affected(changed, tree) the units changed files can break: { list: [{ name, … }], why }
//   run(list)               checks them; throws with what failed
//   names(list)             the units, as one line
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const TRIES = 5;
/** The longest commit subject land takes, in characters (Simon, Dec 12: "your PR commit names have gotten out of hand"). */
const SUBJECT_MAX = 72;

/** A command's exit code and output, from `cwd`; never throws. */
export function exec(cmd, args, { cwd, env } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, env: { ...process.env, ...env }, maxBuffer: 64 << 20 }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: `${stdout}${stderr}`, stdout }),
    );
  });
}

/** The files two commits differ in (`to` left out: the working tree). */
export async function changedFiles(from, to, cwd) {
  // -z: each path as it is, NUL-ended (by default Git quotes a path with non-ASCII bytes or a quote in it).
  const r = await exec("git", ["diff", "--name-only", "-z", "--no-renames", from, ...(to ? [to] : [])], { cwd });
  if (r.code !== 0) throw new Error(`git diff failed:\n${r.out.trim()}`);
  return r.stdout.split("\0").filter(Boolean);
}

/** One line, with its time, in the machine's land failure log; never throws. Not under tests. */
function appendFailure(line) {
  if (process.env.NOMOS_NO_REPORT || process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === "test" || process.env.VITEST) return;
  try {
    const home = process.env.HOME || homedir();
    const dir = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "appos");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "land-failures.log"), `${new Date().toISOString()} ${home && home !== "/" ? line.split(home).join("~") : line}\n`);
  } catch {}
}

export async function land({ name, checks, argv = process.argv.slice(2) }) {
  argv = argv.filter((a) => a !== "--");
  if (argv.length && (argv.length !== 2 || argv[0] !== "--run" || !/^[\w.-]{1,100}$/.test(argv[1]))) {
    console.error("usage: pnpm land [--run <agent id>]   (the id: letters, digits, ., _ and -)");
    process.exit(1);
  }
  /** The trailer each landed commit gets, when a run is named. */
  const TRAILER = argv.length ? ["--trailer", `Run: ${argv[1]}`] : [];
  // The on-disk spelling, not one reached through ~/Code on a case-insensitive disk.
  const ROOT = realpathSync.native(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim());
  process.chdir(ROOT);
  const run = (cmd, args, env) => exec(cmd, args, { cwd: ROOT, env });

  /** The step land is at, for its failure's line. */
  let step = "";

  /** A failed land, one line: the repository and the step are the case; the first error line and the run, its sample's. */
  function logFailure(message) {
    const first = (message.split("\n").find((l) => /\berror\b/i.test(l)) ?? message.split("\n", 1)[0]).trim().replace(/[()]/g, "").slice(0, 300);
    appendFailure(`${name} ${step} failed (${first}${TRAILER.length ? `; run ${argv[1]}` : ""})`);
  }

  async function git(args, env) {
    const r = await run("git", args, env);
    if (r.code !== 0) throw new Error(`git ${args[0]} failed:\n${r.out.trim()}`);
    return r.stdout;
  }

  let t = Date.now();
  /** One line per phase, with its time. */
  function phase(what, detail = "") {
    const now = Date.now();
    console.log(`land: ${what} ${((now - t) / 1000).toFixed(1)}s${detail ? `: ${detail}` : ""}`);
    t = now;
  }

  async function fetchMain() {
    await git(["fetch", "-q", "origin", "main"]);
    return (await git(["rev-parse", "refs/remotes/origin/main"])).trim();
  }

  /**
   * What land refuses to rebase, before it does: a merge commit (a rebase flattens it, and drops what its merge changed
   * beyond the two sides), and a subject over SUBJECT_MAX characters. Each says which commit.
   */
  async function refuseUnlandable(main, tip) {
    const merges = (await git(["rev-list", "--merges", `${main}..${tip}`])).trim();
    if (merges) {
      throw new Error(
        `land: ${merges.split("\n").map((c) => c.slice(0, 8)).join(", ")} ${merges.includes("\n") ? "are merge commits" : "is a merge commit"}; ` +
          "a rebase onto main would drop what a merge changed itself. Rebase the branch onto main yourself (git rebase origin/main), check the result, then pnpm land again.",
      );
    }
    const long = (await git(["log", "--format=%h %s", `${main}..${tip}`]))
      .split("\n")
      .filter(Boolean)
      .filter((line) => [...line.slice(line.indexOf(" ") + 1)].length > SUBJECT_MAX);
    if (long.length) {
      throw new Error(
        `land: a commit subject is at most ${SUBJECT_MAX} characters; shorten ${long.length === 1 ? "this one" : "these"} (git commit --amend, or git rebase -i for an older one):\n` +
          long.map((line) => `  ${line} (${[...line.slice(line.indexOf(" ") + 1)].length})`).join("\n"),
      );
    }
  }

  /**
   * Rebases onto origin/main. With a run named, each rebased commit ends with exactly one Run trailer, this run's: one
   * already there (another run's land that stopped after its rebase) is replaced (trailer.Run.ifExists=replace). A
   * conflict stops land with the rebase left in progress.
   */
  async function rebase(onto) {
    step = "rebase";
    // --reapply-cherry-picks: a commit whose change main once had too is applied, not skipped (main may have reverted
    // it since); one that main still has comes out empty, and is dropped.
    const r = await run("git", ["-c", "trailer.Run.ifExists=replace", "rebase", "-q", "--reapply-cherry-picks", ...TRAILER, onto]);
    if (r.code === 0) return;
    const conflicted = (await run("git", ["diff", "--name-only", "--diff-filter=U"])).stdout.split("\n").filter(Boolean);
    if (!conflicted.length) throw new Error(`git rebase failed:\n${r.out.trim()}`);
    throw new Error(
      `land: rebasing onto main conflicts in:\n${conflicted.map((f) => `  ${f}`).join("\n")}\n` +
        "Resolve them, git add them and git rebase --continue, then pnpm land again (or git rebase --abort).",
    );
  }

  /** pnpm install, when the lockfile changed between two commits. */
  async function installIfMoved(from, to) {
    if (!(await changedFiles(from, to, ROOT)).includes("pnpm-lock.yaml")) return;
    step = "install";
    const r = await run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
    if (r.code !== 0) throw new Error(`pnpm install failed:\n${r.out.trim()}`);
    phase("install", "the lockfile moved");
  }

  /** Pushes commit `sha` to main: "landed", "moved" (main moved first: try again), or throws. */
  async function push(sha) {
    step = "push";
    const r = await run("git", ["push", "--porcelain", "origin", `${sha}:refs/heads/main`]);
    if (r.code === 0) return "landed";
    if (/\[rejected\].*\((fetch first|non-fast-forward)\)|\[remote rejected\].*(cannot lock|incorrect old value|failed to update ref)/.test(r.out)) return "moved";
    throw new Error(`git push failed:\n${r.out.trim()}`);
  }

  try {
    if ((await git(["status", "--porcelain", "--untracked-files=no"])).trim()) {
      throw new Error("land: this worktree has uncommitted changes; commit them (or discard them) first.");
    }
    const notReady = checks?.ready?.();
    if (notReady) throw new Error(`land: ${notReady}`);
    const start = (await git(["rev-parse", "HEAD"])).trim();
    step = "fetch";
    let main = await fetchMain();
    phase("fetch", main.slice(0, 8));
    if ((await git(["rev-list", "--count", `${main}..${start}`])).trim() === "0") throw new Error("land: nothing to land; HEAD is on main already.");
    // The builder's to fix, not a failed land: no step for the failure log.
    step = "";
    await refuseUnlandable(main, start);
    // What it rebases is what it was started on: a checkout switched or committed to during the fetch stops it.
    const now = (await git(["rev-parse", "HEAD"])).trim();
    if (now !== start) {
      throw new Error(`land: HEAD moved from ${start.slice(0, 8)} to ${now.slice(0, 8)} while land fetched (a branch switch or a commit); nothing was rebased or pushed. Run pnpm land again.`);
    }
    await rebase(main);
    let prepared = (await git(["rev-parse", "HEAD"])).trim();
    phase("rebase", `${(await git(["rev-list", "--count", `${main}..HEAD`])).trim()} commit(s) onto main`);
    await installIfMoved(start, "HEAD");

    let checkedList = [];
    if (checks) {
      const first = await checks.affected(await changedFiles(main, "HEAD", ROOT));
      checkedList = first.list;
      step = checks.step;
      await checks.run(checkedList);
      phase(checks.step, `${checks.names(checkedList)}${first.why ? ` (${first.why})` : ""}`);
    }

    for (let attempt = 1; ; attempt++) {
      // What this attempt pushes is what it rebased (and installed and checked): a checkout switched or committed to
      // meanwhile stops it, never lands in its place.
      const head = (await git(["rev-parse", "HEAD"])).trim();
      if (head !== prepared) {
        step = "";
        throw new Error(`land: HEAD moved from ${prepared.slice(0, 8)} to ${head.slice(0, 8)} while land ran (a branch switch or a commit); nothing was pushed. Run pnpm land again.`);
      }
      const result = await push(head);
      if (result === "landed") {
        phase("push", attempt > 1 ? `try ${attempt}` : "");
        console.log(`land: landed ${head}`);
        break;
      }
      phase("push", `main moved (try ${attempt} of ${TRIES})`);
      if (attempt === TRIES) throw new Error(`land: main kept moving; ${TRIES} pushes refused. Run pnpm land again.`);
      const before = head;
      const oldMain = main;
      step = "fetch";
      main = await fetchMain();
      await rebase(main);
      prepared = (await git(["rev-parse", "HEAD"])).trim();
      phase("rebase", `onto ${main.slice(0, 8)}`);
      await installIfMoved(before, "HEAD");
      if (!checks) continue;
      // What the commits can break on the new main (what came in may have made another program read them), checked
      // again where what came in touches it too, and wherever it wasn't checked before.
      const tree = await checks.readers();
      const now = (await checks.affected(await changedFiles(main, "HEAD", ROOT), tree)).list;
      const touched = (await checks.affected(await changedFiles(oldMain, main, ROOT), tree)).list;
      const again = now.filter((p) => touched.some((c) => c.name === p.name) || !checkedList.some((c) => c.name === p.name));
      checkedList = now;
      if (again.length) {
        step = checks.step;
        await checks.run(again);
        phase(checks.step, checks.names(again));
      }
    }
  } catch (e) {
    console.error(e.message);
    // Before the first step (uncommitted changes, nothing to land) it's the builder's to fix, not a failed land.
    if (step) logFailure(String(e.message ?? e));
    process.exit(1);
  }
}
