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
// sign-in, the owner's), it calls the file's MCP tools (bakeoffMcpTools). It waits for `queued` on the file's event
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
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { SignedOut } from "../../../packages/cli/src/auth.ts";
import { LIMITS, type File, type Run } from "../shared/runs.ts";
import commands from "./commands.bash?raw";
import { CLAUDE_ENV, DISK_MS, IMAGE, KIT_MOUNT, SANDBOX, SECRETS, SetupFailed, containerName, ensureImage, fetchBase, live, lowOnDisk, minFree, readBuilt, runDir, say, script, setUp, sleep, withFirewall, type Built, type Traced } from "./docker.ts";
import io from "./io.c?raw";
import { HOME, ensureKit } from "./kit.ts";
import { Refused, output, redactor, sendFiles, sendTrace, signApp, startTicker, stderrTail, type Bakeoff } from "./report.ts";
import sandbox from "./sandbox.sh?raw";
import seed from "./seed.mjs?raw";
import { agentLines, cut, plural } from "./stream-parse.ts";

/** How long a run may take before its container is stopped. */
const TIMEOUT_MS = 45 * 60_000;
/**
 * The longest line of the agent's output a run may write: readline holds a line until its newline, so a run that
 * writes past V8's string cap without one would crash the runner. Past this, the run is stopped.
 */
const LINE_MAX = 10 * 1024 * 1024;
/**
 * How often the working tree goes to the file while the agent works, besides after each tool result; and the least time
 * between two reads of it, so a burst of tool calls costs one.
 */
const SNAPSHOT_MS = 25_000;
const SNAPSHOT_GAP_MS = 5_000;
/**
 * How long one wait for `queued` holds its stream before the runner claims again anyway: a stream can outlive the
 * file's instance it was opened on (a host replacing it for a new build or a release keeps it running on the old one
 * a while), and then hears nothing of what the new one queues.
 */
const WAIT_MS = 2 * 60_000;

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
  const { pending, flush, last, finish, log, cancelled, model: saidModel } = output(file, run.id, redact);
  /** The tree the run's file holds: what each send leaves there. */
  let tree: Built["tree"] = {};
  /** The trace the run's file holds; once the file refuses some of it, no more is sent (its reason goes in a note). */
  const traced: Traced = {};
  let untraced = false;
  const sendBuilt = async (built: Built, to: Pick<Bakeoff, "call"> = file) => {
    try {
      await sendFiles(to, run.id, built.files, built.removed, redact);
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
      await sendTrace(to, run.id, built.trace, traced, redact);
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
  const ticker = startTicker(flush);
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
      const got = await fetchBase(dir, url, ref, path);
      const note = `Started from ${url}${got.ref ? ` ${got.ref}` : ""}${got.path ? `, its folder ${got.path}` : ""}, at commit ${got.commit}.`;
      await log({ entries: [{ kind: "note", text: cut(redact(note), LIMITS.entry) }], commit: got.commit, ...(got.ref !== (ref ?? "") && { ref: got.ref, path: got.path }) });
      snapshot();
    }
    if (run.from === undefined && run.base) {
      // The base's setup (`npm install`), before the agent starts: it fails the run when a command does.
      if (cancelled()) throw new SetupFailed("Stopped.");
      const { ran, tail } = await setUp(dir, run.base.setup);
      if (ran.length) {
        const secs = (ms: number) => `${Math.round(ms / 100) / 10}s`;
        const note = `Setup: ${ran.map((r) => `${r.command} ${r.exit === 0 ? "✓" : `✗ (exit ${r.exit})`} ${secs(r.ms)}`).join(", ")}`;
        // After the note on where it started from, which waits in pending.
        pending.push({ kind: "note", text: cut(redact(note), LIMITS.entry) });
        await flush();
        // On the run too (RunBase.ran), where the file takes it (a Bakeoff from before setup doesn't).
        await log({ entries: [], setup: ran.map((r) => ({ ...r, command: cut(redact(r.command), LIMITS.setupCommand) })) }).catch(() => {});
        const failed = ran.find((r) => r.exit !== 0);
        if (failed) throw new SetupFailed(cut(redact(`Setup failed: \`${failed.command}\` exited ${failed.exit}.${tail ? `\n${tail}` : ""}`), LIMITS.error));
        snapshot();
      }
    }
    if (cancelled()) throw new SetupFailed("Stopped.");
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
    const snapper = setInterval(snapshot, SNAPSHOT_MS);
    const code = await new Promise<number>((resolve) => agent.on("close", (c) => resolve(c ?? 1)));
    clearTimeout(timer);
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
    await sendBuilt(built, last);
    await flush();
    if (kit && !failed) {
      // The app: packed and signed in a container of its own.
      try {
        const app = await signApp(last, run.id, dir, {}, redact);
        pending.push({ kind: "note", text: `Packed and signed ${app.name} as ${app.did}, with a key made for this run and thrown away after.` });
      } catch (e) {
        failed = cut(`Bakeoff couldn't pack the app: ${e instanceof Error ? e.message : String(e)}`, LIMITS.error);
        pending.push({ kind: "note", text: failed });
      }
      await flush();
    }
    const commits = built.commits;
    if (await finish({ status: failed ? "failed" : "done", commits, ...(failed && { error: cut(redact(failed), LIMITS.error) }) })) say(`Run ${run.id}: ${failed ?? "done"} (${Object.keys(built.tree).length} files, ${commits.length} commits).`);
  } catch (error) {
    ended = true;
    // A read of the files so far ends before the folder goes and the run's end is sent.
    await snapping;
    const why = cancelled() ? "Stopped." : error instanceof SetupFailed ? error.message : `The runner failed: ${error instanceof Error ? error.message : String(error)}`;
    say(`Run ${run.id}: ${why}`);
    await finish({ status: "failed", commits: [], error: cut(redact(why), LIMITS.error) });
  } finally {
    clearInterval(ticker);
    live.delete(dir);
    rmSync(secrets, { recursive: true, force: true });
    spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    rmSync(dir, { recursive: true, force: true });
    rmSync(traceDir, { recursive: true, force: true });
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
