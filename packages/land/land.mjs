// A check that Alto, Inbox and nomOS all run stands beside this file, once (agents-paths.mjs); each of them only calls it.
//
// pnpm land: puts a worktree's commits on main, for Alto and every repo that lands the same way
// (the Board and nomOS pin this package from git and run it from their own land scripts). Each repo may check the rebased
// branch (`check`) and do something of its own after a landing (`landed`); the rest is the same everywhere:
//   1. fetch main, and rebase onto it (HEAD moved during the fetch stops it; a conflict stops it, naming the files; the
//      rebase is left for you to finish).
//      It refuses first a branch with a merge commit (a rebase would flatten it) and a commit subject over 72 characters.
//      pnpm land --run <agent id> (the builder's): each commit being landed gets a `Run: <id>` trailer (git rebase
//      --trailer), so a review finding about it reaches the builder that made it. Without it, no trailer.
//      A rebase gives each commit a new hash. TraceHub finds a commit's trace by its Assisted-by trailer, which a rebase
//      keeps, or, for one traced after it was made (`tracehub backfill`), by its hash, which a rebase loses: its
//      pre-push hook would then refuse the rebased commit. So before rebasing, a commit with no Assisted-by trailer
//      that TraceHub has a trace of gets that trace's trailer (carryTraces).
//   2. install when the lockfile moved, and run the repo's `check`, when it has one
//   3. name the files about to go out, those that go back to an earlier version first, and stop when they take a commit of
//      another run's back whole (undoneBy): an old tree committed over a newer main (read-tree, reset or checkout of an
//      old commit) is an ordinary edit to git, and rebases without a conflict. A git revert goes through by itself;
//      anything else meant that way with pnpm land --undo "<why>", which each landed commit keeps as an `Undo:` trailer.
//   4. take this machine's turn for the repository (below), then push what it rebased to main (HEAD moved meanwhile, by
//      a branch switch or a commit, stops it). Main having moved
//      meanwhile (git says so, or after another refusal a fetch shows it): fetch, rebase, install, check, look at the files and push again, up to 5 times. The pre-push hook's notes ("pre-push: note: …") are passed on
//   5. say which landed files .github/CODEOWNERS gives to someone else, and to whom (noteOwners); it stops nothing
// Turns: with many lands on one machine, main moved under each push and five refused pushes ended a land. So the last
// part, from a fetch of main to the push, is one land at a time for a repository (its origin), first come first
// served: a land waits in a line (a file each, by its time, in ~/.local/state/alto/land-turns/<origin>/) and goes when
// it is the first whose process still runs, saying meanwhile who is ahead. The turn ends with the push or the process.
// LAND_FIRST=1 puts a land at the front of those waiting (one that holds Alto's cloud turn already).
// What is slow before it (the first rebase, an install, the check) is done outside the turn; main as it is when the
// turn comes is fetched inside it. A push from elsewhere can still move main: that is what the tries are left for.
// A land that fails at a step (fetch, rebase, install, check, push) leaves a line in the machine's failure log,
// ~/.local/state/alto/land-failures.log (nomOS Server reads it as error cases): the repo, the step and the error's
// first line. It never stashes, force-pushes or skips the pre-push hook.
//
// land({ name, check, landed }) — `name` says whose land it is in the failure log ("Alto", "Board"). `check` (optional) looks at the
// branch as it would be on main, after each rebase and its install: it throws with what fails, which stops the landing, or
// answers what it checked, for land's line. `landed` (optional) is called once the push is through, with { base, sha, run, files }: main before it, the landed commit, the run named and the files it
// changed. It starts what the repo looks at after a landing and returns: the landing is done.
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const TRIES = 5;
/** How often a fetch refused because another worktree's was writing the same ref is asked again. */
const FETCH_TRIES = 5;
/** Where a TraceHub trailer points (the hook reads the trace id at its end). */
const TRACEHUB_WEB = "https://tracehub.aui.dev";
/** A trace id in an Assisted-by trailer, anywhere in a message (TraceHub's own pattern). */
const ASSISTED_BY = /^[ \t]*Assisted-by:[ \t]*(?:\S*\/)?[0-9a-f]{16}[ \t]*$/m;
/** The longest commit subject land takes, in characters (Simon, Dec 12: "your PR commit names have gotten out of hand"). */
const SUBJECT_MAX = 72;
/** How far back land looks for work on main that a landing would undo. */
const UNDO_DAYS = 14;
/** How many of the files going out land names. */
const FILES_SHOWN = 30;

// During a Node upgrade even a git hook can die before it starts. A wrapper may pass on only dyld's message.
function aborted(error) {
  if (error?.signal === "SIGABRT" || error?.code === 134 || error?.status === 134) return true;
  return /Library not loaded|\bSIGABRT\b|\bexit(?:ed)?(?: with)?(?: code)? 134\b/.test(error?.out ?? error?.message ?? error);
}

async function waitForNode(command) {
  console.error(`land: ${command} aborted. Node may be updating. Waiting 90 seconds before trying again.`);
  await new Promise((done) => setTimeout(done, 90_000));
}

/** A command's exit code and output, from `cwd`; never throws. */
export function exec(cmd, args, { cwd, env } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, env: { ...process.env, ...env }, maxBuffer: 64 << 20 }, (err, stdout, stderr) => {
      // A repo's check may pass just the output on in its error.
      const why = err?.signal === "SIGABRT" ? "SIGABRT" : err?.code === 134 ? "exit 134" : "";
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: `${stdout}${stderr}${why ? `\n${why}` : ""}`, stdout });
    });
  });
}

/** The files two commits differ in (`to` left out: the working tree). */
export async function changedFiles(from, to, cwd) {
  // -z: each path as it is, NUL-ended (by default Git quotes a path with non-ASCII bytes or a quote in it).
  const r = await exec("git", ["diff", "--name-only", "-z", "--no-renames", from, ...(to ? [to] : [])], { cwd });
  if (r.code !== 0) throw new Error(`git diff failed:\n${r.out.trim()}`);
  return r.stdout.split("\0").filter(Boolean);
}

/** What a landing changes on main, file by file: { status: "A" | "M" | "D" | …, path, blob } (blob: its new content's id; zeros when it goes). */
export async function landingFiles(main, head, cwd) {
  // -M: a file that moved is its new path's, not a deleted one.
  const r = await exec("git", ["diff", "--raw", "-z", "--no-abbrev", "-M", main, head], { cwd });
  if (r.code !== 0) throw new Error(`git diff failed:\n${r.out.trim()}`);
  const files = [];
  const parts = r.stdout.split("\0");
  for (let i = 0; i + 1 < parts.length; ) {
    const [, , , blob, status] = parts[i++].split(" ");
    if (/^[RC]/.test(status)) i++; // the path it came from
    files.push({ status: status[0], path: parts[i++], blob });
  }
  return files;
}

/**
 * What a landing takes back of main's last UNDO_DAYS:
 *   back   path → the commits undone there, newest first, for each file whose new content is one main had before them
 *   whole  the commits it takes back whole, newest first, each with its `files`: every file the commit changed is as it
 *          was before it. An old tree committed over a newer main does that; ordinary work that puts one file back (6% of
 *          landings do) leaves the rest of the commit standing. A file the commit added may stay where the commit edited
 *          others too (`git checkout <old commit> -- .` leaves it); one that only added files goes whole only with all of
 *          them. A file the landing deletes counts for the commit that added it, not for each that edited it since. Left
 *          out: a commit of the landing's own run, and one the landing says it reverts, by its hash ("This reverts commit
 *          <sha>") or its subject ("Revert "<subject>""), as git revert writes them.
 */
export async function undoneBy(main, head, files, cwd, now = Date.now()) {
  const git = async (args) => {
    const r = await exec("git", args, { cwd });
    if (r.code !== 0) throw new Error(`git ${args[0]} failed:\n${r.out.trim()}`);
    return r.stdout;
  };
  const RUN = "%(trailers:key=Run,valueonly,separator=%x20)";
  const [log, landing] = await Promise.all([
    // Main's own steps (a merge is one, against its first parent), with every file: a commit's others say whether it goes whole.
    git(["log", "--first-parent", "--diff-merges=first-parent", `--since=${Math.floor(now / 1000) - UNDO_DAYS * 86400}`, "--raw", "-z", "--no-abbrev", "--no-renames", `--format=%x01%H%x02%an%x02%ct%x02${RUN}%x02%s`, main]),
    git(["log", `--format=%x01${RUN}%x02%B`, `${main}..${head}`]),
  ]);
  const messages = landing.split("\x01").slice(1).map((m) => m.split("\x02"));
  const runs = new Set(messages.map(([run]) => run).filter(Boolean));
  const said = messages.map(([, message]) => message).join("\n");
  const hashes = [...said.matchAll(/\bThis reverts commit ([0-9a-f]{7,40})\b/g)].map((m) => m[1]);

  const none = (blob) => /^0+$/.test(blob);
  const commits = [];
  /** Per path of the landing, main's commits to it, newest first, with the content each replaced. */
  const past = new Map(files.map((f) => [f.path, []]));
  for (const entry of log.split("\x01").slice(1)) {
    const [header, ...parts] = entry.split("\0");
    const [sha, author, at, run, subject] = header.split("\x02");
    const raw = parts.filter(Boolean);
    const commit = { sha, subject, author, run, at: new Date(Number(at) * 1000), changed: [], files: [] };
    commits.push(commit);
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const change = { path: raw[i + 1], replaced: raw[i].trim().split(" ")[2] };
      commit.changed.push(change);
      past.get(change.path)?.push({ commit, replaced: change.replaced });
    }
  }
  const back = new Map();
  for (const { path, blob } of files) {
    const at = past.get(path).findIndex((c) => c.replaced === blob);
    if (at < 0) continue;
    const undone = past.get(path).slice(0, at + 1);
    back.set(path, undone.map((c) => c.commit));
    for (const { commit, replaced } of undone) if (!none(blob) || none(replaced)) commit.files.push(path);
  }
  const landed = new Set(files.map((f) => f.path));
  /** Whether the commit did more than add files. */
  const edited = (c) => c.changed.some((f) => !none(f.replaced));
  const whole = commits.filter(
    (c) =>
      c.files.length &&
      c.changed.every((f) => c.files.includes(f.path) || (none(f.replaced) && !landed.has(f.path) && edited(c))) &&
      !runs.has(c.run) &&
      !hashes.some((h) => c.sha.startsWith(h)) &&
      !said.includes(`Revert "${c.subject}"`),
  );
  return { back, whole };
}

/** Whether a CODEOWNERS pattern covers a file (as .gitignore's: a slash before its end ties it to the root; a folder covers all in it). */
function covers(pattern, file) {
  const path = pattern.replace(/^\//, "").replace(/\/$/, "");
  const glob = path.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ "**/": "(.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[m]);
  return new RegExp(`^${/\/./.test(pattern) ? "" : "(.*/)?"}${glob}${pattern.endsWith("/") ? "/" : "(/|$)"}`).test(file);
}

/** The files `login` doesn't own by a CODEOWNERS text, by their owners ("@a @b" → files). The last matching line wins. */
export function ownedByOthers(codeowners, files, login) {
  const rules = codeowners.split("\n").map((l) => l.replace(/(^|\s)#.*/, "").trim().split(/\s+/)).filter(([p]) => p);
  const others = new Map();
  for (const file of files) {
    const [, ...owners] = rules.findLast(([p]) => covers(p, file)) ?? [];
    if (!owners.length || owners.some((o) => o.toLowerCase() === `@${login}`.toLowerCase())) continue;
    const key = owners.join(" ");
    others.set(key, [...(others.get(key) ?? []), file]);
  }
  return others;
}

const STATE = () => join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "alto");
const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

/**
 * This machine's turn to land in the repository whose origin is `origin`: resolves when it is this process's, first
 * come first served, with `release()` (also run when the process ends). `who` is what the others read of it; `say`
 * gets a line whenever who is ahead changes. A turn whose process is gone is nobody's.
 */
export async function turn(origin, who, say = () => {}) {
  const dir = join(STATE(), "land-turns", createHash("sha256").update(origin).digest("hex").slice(0, 16));
  mkdirSync(dir, { recursive: true });
  // By the time it came, then by its process: two that come in the same millisecond still have one order. One that goes
  // first (LAND_FIRST: a landing that holds another turn already, Alto's cloud turn) counts as come at the beginning.
  const mine = `${String(process.env.LAND_FIRST ? 0 : Date.now()).padStart(15, "0")}-${String(process.pid).padStart(8, "0")}`;
  const [waits, holds] = [join(dir, `wait-${mine}`), join(dir, `hold-${mine}`)];
  const release = () => (rmSync(waits, { force: true }), rmSync(holds, { force: true }));
  process.on("exit", release);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));
  writeFileSync(waits, who);
  /** The others' files of a kind whose process still runs, in order; one whose process is gone is removed. */
  const others = (kind) =>
    readdirSync(dir)
      .sort()
      .filter((name) => name.startsWith(kind) && !name.endsWith(mine) && (running(Number(name.split("-")[2])) || (rmSync(join(dir, name), { force: true }), false)));
  for (let said; ; await new Promise((r) => setTimeout(r, 200))) {
    // Whoever has the turn keeps it, also from one that goes first; then whoever came before.
    let ahead = others("hold-")[0] ?? others("wait-").find((name) => name < `wait-${mine}`);
    if (!ahead) {
      // Two that took it at once see each other's now: the earlier keeps it.
      writeFileSync(holds, who);
      ahead = others("hold-").find((name) => name < `hold-${mine}`);
      if (!ahead) return release;
      rmSync(holds, { force: true });
    }
    let holder = "another land";
    try {
      holder = readFileSync(join(dir, ahead), "utf8") || holder;
    } catch {}
    if (holder !== said) say((said = holder));
  }
}

/** One line, with its time, in the machine's land failure log; never throws. Not under tests. */
function appendFailure(line) {
  if (process.env.NOMOS_NO_REPORT || process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === "test" || process.env.VITEST) return;
  try {
    const home = process.env.HOME || homedir();
    const dir = STATE();
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "land-failures.log"), `${new Date().toISOString()} ${home && home !== "/" ? line.split(home).join("~") : line}\n`);
  } catch {}
}

export async function land({ name, check, landed, argv = process.argv.slice(2), ...unknown }) {
  // One it had once must not go quiet at a caller's next pin.
  if (Object.keys(unknown).length) throw new Error(`land() doesn't take ${Object.keys(unknown).join(", ")}: packages/land/land.mjs says what it does.`);
  argv = argv.filter((a) => a !== "--");
  const takes = { "--run": /^[\w.-]{1,100}$/, "--undo": /^[^\n]{1,300}$/ };
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1]?.trim() ?? "";
    if (argv[i] in flags || !takes[argv[i]]?.test(value)) {
      console.error('usage: pnpm land [--run <agent id>] [--undo "<why>"]   (the id: letters, digits, ., _ and -; why this landing takes back work on main: one line)');
      process.exit(1);
    }
    flags[argv[i]] = value;
  }
  const { "--run": runId, "--undo": undo } = flags;
  /** The trailers each landed commit gets: the run, when one is named, and why it takes back work on main. */
  const TRAILER = [...(runId ? ["--trailer", `Run: ${runId}`] : []), ...(undo ? ["--trailer", `Undo: ${undo}`] : [])];
  // The on-disk spelling, not one reached through ~/Code on a case-insensitive disk.
  const ROOT = realpathSync.native(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim());
  process.chdir(ROOT);
  async function run(cmd, args, env) {
    const result = await exec(cmd, args, { cwd: ROOT, env });
    const safe = (cmd === "git" && args[0] === "fetch") || (cmd === "pnpm" && args[0] === "install");
    if (safe && result.code && aborted(result)) {
      await waitForNode(`${cmd} ${args[0]}`);
      return exec(cmd, args, { cwd: ROOT, env });
    }
    return result;
  }

  /** The step land is at, for its failure's line. */
  let step = "";

  /** A failed land, one line: the repository and the step are the case; the first error line and the run, its sample's. */
  function logFailure(message) {
    const first = (message.split("\n").find((l) => /\berror\b/i.test(l)) ?? message.split("\n", 1)[0]).trim().replace(/[()]/g, "").slice(0, 300);
    appendFailure(`${name} ${step} failed (${first}${runId ? `; run ${runId}` : ""})`);
  }

  async function git(args, env) {
    const r = await run("git", args, env);
    if (r.code !== 0) throw new Error(`git ${args[0]} failed:\n${r.out.trim()}`);
    return r.stdout;
  }

  /** A git command given `input` on stdin; its output, or throws. */
  function gitIn(args, input, env) {
    return new Promise((resolve, reject) => {
      const child = execFile("git", args, { cwd: ROOT, env: { ...process.env, ...env } }, (err, out, errOut) =>
        err ? reject(new Error(`git ${args[0]} failed:\n${`${errOut}`.trim() || err.message}`)) : resolve(out),
      );
      child.stdin.end(input);
    });
  }

  let t = Date.now();
  /** One line per phase, with its time. */
  function phase(what, detail = "") {
    const now = Date.now();
    console.log(`land: ${what} ${((now - t) / 1000).toFixed(1)}s${detail ? `: ${detail}` : ""}`);
    t = now;
  }

  /**
   * main, fetched. Worktrees of one clone share origin/main: while another's fetch writes it, this one is refused
   * ("cannot lock ref"), so it is asked again a few times, a moment later, before that is a failure.
   */
  async function fetchMain() {
    for (let tries = 1; ; tries++) {
      const r = await run("git", ["fetch", "-q", "origin", "main"]);
      if (r.code === 0) break;
      if (tries === FETCH_TRIES || !/cannot lock ref|unable to (create|update|lock)|\.lock': File exists/i.test(r.out)) throw new Error(`git fetch failed:\n${r.out.trim()}`);
      await new Promise((done) => setTimeout(done, 300 * tries));
    }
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
    const r = await run("git", ["-c", "trailer.Run.ifExists=replace", "-c", "trailer.Undo.ifExists=replace", "rebase", "-q", "--reapply-cherry-picks", ...TRAILER, onto]);
    if (r.code === 0) return;
    const conflicted = (await run("git", ["diff", "--name-only", "--diff-filter=U"])).stdout.split("\n").filter(Boolean);
    if (!conflicted.length) throw new Error(`git rebase failed:\n${r.out.trim()}`);
    throw new Error(
      `land: rebasing onto main conflicts in:\n${conflicted.map((f) => `  ${f}`).join("\n")}\n` +
        "Resolve them, git add them and git rebase --continue, then pnpm land again (or git rebase --abort).",
    );
  }

  /**
   * Gives each commit of main..tip with no Assisted-by trailer the trailer of the trace TraceHub has linked to its hash
   * (a backfilled one), so the trace stays with it through the rebase. The rewrite keeps the commits' authors, dates
   * and trees, and runs no hook. Returns the new tip (tip itself when nothing needed it). Without tracehub, or with no
   * trace found, a commit stays as it is and the pre-push hook says what's missing.
   */
  async function carryTraces(main, tip) {
    const shas = (await git(["rev-list", "--reverse", `${main}..${tip}`])).split("\n").filter(Boolean);
    if (!shas.length) return tip;
    let parent = (await git(["rev-parse", `${shas[0]}^`])).trim();
    let moved = false;
    for (const sha of shas) {
      // The message exactly as stored: after the header's blank line.
      const raw = await git(["cat-file", "commit", sha]);
      const message = raw.slice(raw.indexOf("\n\n") + 2);
      let url;
      if (!ASSISTED_BY.test(message)) {
        const r = await run("tracehub", ["show", sha, "--json"]);
        let doc;
        try {
          doc = r.code === 0 ? JSON.parse(r.stdout) : undefined;
        } catch {}
        const trace = doc?.traces?.find((t) => /^[0-9a-f]{16}$/.test(t.traceId ?? ""));
        if (trace) url = `${TRACEHUB_WEB}/t/${doc.owner.toLowerCase()}/${doc.repo.toLowerCase()}/${trace.traceId}`;
      }
      if (!url && !moved) {
        parent = sha;
        continue;
      }
      const [an, ae, ad, cn, ce, cd, tree] = (await git(["log", "-1", "--format=%an%x00%ae%x00%ad%x00%cn%x00%ce%x00%cd%x00%T", "--date=raw", sha])).trim().split("\0");
      let msg = message;
      if (url) {
        msg = await gitIn(["interpret-trailers", "--trailer", `Assisted-by: ${url}`], message);
        console.log(`land: ${sha.slice(0, 8)} carries its TraceHub trace ${url.slice(-16)} as a trailer`);
      }
      const env = { GIT_AUTHOR_NAME: an, GIT_AUTHOR_EMAIL: ae, GIT_AUTHOR_DATE: ad, GIT_COMMITTER_NAME: cn, GIT_COMMITTER_EMAIL: ce, GIT_COMMITTER_DATE: cd };
      parent = (await gitIn(["commit-tree", tree, "-p", parent, "-F", "-"], msg, env)).trim();
      moved = true;
    }
    if (!moved) return tip;
    // Only from tip: a commit or branch switch meanwhile fails it, and nothing moves.
    await git(["update-ref", "-m", "land: carry TraceHub traces", "HEAD", parent, tip]);
    return parent;
  }

  /** pnpm install, when the lockfile changed between two commits. */
  async function installIfMoved(from, to) {
    if (!(await changedFiles(from, to, ROOT)).includes("pnpm-lock.yaml")) return;
    step = "install";
    const r = await run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
    if (r.code !== 0) throw new Error(`pnpm install failed:\n${r.out.trim()}`);
    phase("install", "the lockfile moved");
  }

  /** Stops land when HEAD is no longer `sha`: a branch switched, or a commit made, in this worktree while land ran. */
  async function stillAt(sha) {
    const now = (await git(["rev-parse", "HEAD"])).trim();
    if (now === sha) return;
    // The builder's to fix, not a failed land.
    step = "";
    throw new Error(`land: HEAD moved from ${sha.slice(0, 8)} to ${now.slice(0, 8)} while land ran (a branch switch or a commit); nothing was pushed. Run pnpm land again.`);
  }

  /** The repo's own check of the branch, on main as it was last fetched. */
  async function checkBranch() {
    if (!check) return;
    step = "check";
    try {
      phase("check", await check());
    } catch (error) {
      if (!aborted(error)) throw error;
      await waitForNode("check");
      phase("check", await check());
    }
  }

  /** Says which landed files belong to someone else by CODEOWNERS, and to whom. Only a note: nothing waits or stops for it. */
  async function noteOwners(base, sha) {
    try {
      const text = readFileSync(join(ROOT, ".github/CODEOWNERS"), "utf8");
      const files = await changedFiles(base, sha, ROOT);
      const who = await run("gh", ["api", "user", "--jq", ".login"]);
      const login = who.code === 0 && who.stdout.trim();
      if (!login) return; // whose land it is isn't known, so neither is which files are someone else's
      for (const [owners, list] of ownedByOthers(text, files, login)) {
        const shown = list.slice(0, 5).join(", ") + (list.length > 5 ? ` and ${list.length - 5} more` : "");
        console.log(`land: note: ${owners} own${owners.includes(" ") ? "" : "s"} ${shown}. It lands all the same; tell them if they should know.`);
      }
    } catch {}
  }

  /** Names the files main..head changes, and stops a landing that takes a commit back whole without --undo. */
  async function lookOver(main, head) {
    step = "undo check";
    const files = await landingFiles(main, head, ROOT);
    const { back, whole } = await undoneBy(main, head, files, ROOT);
    phase("files", `${files.length} going out`);
    const sorted = [...files].sort((a, b) => back.has(b.path) - back.has(a.path));
    for (const { status, path } of sorted.slice(0, FILES_SHOWN)) {
      console.log(`  ${status} ${path}${back.has(path) ? ` (as it was before ${back.get(path).at(-1).sha.slice(0, 9)})` : ""}`);
    }
    if (files.length > FILES_SHOWN) console.log(`  and ${files.length - FILES_SHOWN} more`);
    if (!whole.length) return;
    const when = (at) => at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    const list = whole.map((c) => `  ${c.sha.slice(0, 9)} ${c.subject} (${c.author}${c.run ? `, run ${c.run}` : ""}, ${when(c.at)})\n${c.files.map((f) => `    ${f}`).join("\n")}`).join("\n");
    if (undo) {
      console.log(`land: takes back, as --undo says (${undo}):\n${list}`);
      return;
    }
    // The builder's to fix, not a failed land.
    step = "";
    throw new Error(
      `land: stopped, nothing was pushed: this landing takes back work that is on main. These files would be as they were before:\n${list}\n` +
        "This happens when an old tree is committed over a newer main (git read-tree, reset or checkout of an old commit).\n" +
        "Not meant: take main's version of each file (git checkout origin/main -- <file>; git rm one that main no longer has), make your own change to it again, commit, and pnpm land again.\n" +
        'Meant: pnpm land again with --undo "<why>"; the reason goes into your commits. (A git revert needs no flag: its message names the commit.)',
    );
  }

  /**
   * Pushes commit `sha`, rebased onto `base`, to main: "landed", "moved" (main moved first: try again), or throws.
   * Git says itself when main moved, but only if the push gets that far: a pre-push hook that needs the remote's main
   * here (TraceHub's) refuses first, in its own words. So after any other failure main is fetched once: with `sha` on
   * it, the push got there and only its answer was lost (landed, also with somebody else's work on top since); no longer
   * `base`, it moved, whatever was said; still `base`, the failure is what it says.
   */
  async function push(sha, base, retried = false) {
    step = "push";
    const r = await run("git", ["push", "--porcelain", "origin", `${sha}:refs/heads/main`]);
    if (r.code === 0) {
      // What the pre-push hook has to say of a push it lets through.
      for (const note of r.out.match(/^pre-push: note: .*$/gm) ?? []) console.log(note);
      return "landed";
    }
    if (/\[rejected\].*\((fetch first|non-fast-forward)\)|\[remote rejected\].*(cannot lock|incorrect old value|failed to update ref)/.test(r.out)) return "moved";
    const retry = !retried && aborted(r);
    if (retry) await waitForNode("git push");
    const now = retry ? await fetchMain() : await fetchMain().catch(() => base);
    if (now !== base) return (await run("git", ["merge-base", "--is-ancestor", sha, now])).code === 0 ? "landed" : "moved";
    if (retry) {
      await stillAt(sha);
      return push(sha, base, true);
    }
    throw new Error(`git push failed:\n${r.out.trim()}`);
  }

  try {
    if ((await git(["status", "--porcelain", "--untracked-files=no"])).trim()) {
      throw new Error("land: this worktree has uncommitted changes; commit them (or discard them) first.");
    }
    const start = (await git(["rev-parse", "HEAD"])).trim();
    step = "fetch";
    let main = await fetchMain();
    phase("fetch", main.slice(0, 8));
    if ((await git(["rev-list", "--count", `${main}..${start}`])).trim() === "0") throw new Error("land: nothing to land; HEAD is on main already.");
    // The builder's to fix, not a failed land: no step for the failure log.
    step = "";
    await refuseUnlandable(main, start);
    // What it rebases is what it was started on: a checkout switched or committed to during the fetch stops it.
    await stillAt(start);
    step = "trace";
    await carryTraces(main, start);
    await rebase(main);
    let prepared = (await git(["rev-parse", "HEAD"])).trim();
    phase("rebase", `${(await git(["rev-list", "--count", `${main}..HEAD`])).trim()} commit(s) onto main`);
    await installIfMoved(start, "HEAD");
    await checkBranch();

    // From here to the push, one land at a time on this machine. Main as it is now first: what landed while this one
    // waited is rebased onto here, not found out by a refused push.
    step = "turn";
    const origin = (await git(["remote", "get-url", "origin"])).trim();
    const release = await turn(origin, `${runId ?? "a land"} in ${ROOT}`, (ahead) => console.log(`land: waiting for its turn behind ${ahead}`));
    phase("turn");
    for (let attempt = 1; ; attempt++) {
      // What this attempt pushes is what it rebased (and installed and checked): a checkout switched or committed to
      // meanwhile stops it, never rebases or lands in its place.
      await stillAt(prepared);
      const oldMain = main;
      step = "fetch";
      main = await fetchMain();
      if (main !== oldMain) {
        await stillAt(prepared);
        const before = prepared;
        await rebase(main);
        prepared = (await git(["rev-parse", "HEAD"])).trim();
        phase("rebase", `onto ${main.slice(0, 8)}`);
        await installIfMoved(before, "HEAD");
        await checkBranch();
        await stillAt(prepared);
      }
      await lookOver(main, prepared);
      const result = await push(prepared, main);
      if (result === "landed") {
        release();
        phase("push", attempt > 1 ? `try ${attempt}` : "");
        await noteOwners(main, prepared);
        console.log(`land: landed ${prepared}`);
        try {
          await landed?.({ base: main, sha: prepared, run: runId, files: await changedFiles(main, prepared, ROOT) });
        } catch (e) {
          // It is on main: what comes after can't make it a failed land.
          console.error(`land: what follows a landing didn't start: ${e.message}`);
        }
        break;
      }
      // Only a push from elsewhere does this now.
      phase("push", `main moved (try ${attempt} of ${TRIES})`);
      if (attempt === TRIES) throw new Error(`land: main kept moving; ${TRIES} pushes refused. Run pnpm land again.`);
    }
  } catch (e) {
    console.error(e.message);
    // Before the first step (uncommitted changes, nothing to land) it's the builder's to fix, not a failed land.
    if (step) logFailure(String(e.message ?? e));
    process.exit(1);
  }
}
