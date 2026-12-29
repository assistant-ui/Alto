// A craft run (shared/craft.ts): Craft Anything rebuilding a target from the run's prompt, driven over its MCP
// server, which runs in the run's sandbox and keeps the build going inside it for as long as it lives:
//
//   1. The sandbox starts Craft Anything's MCP server (craft.sh: as `node` with no capabilities behind the run's
//      firewall, Claude Code as its builder, Clean room or Deep as the run asks), on the run's folder: in a container
//      of the run's own on this computer (dockerSandbox), or in Alto Cloud's runner container (cloud.ts). Claude Code
//      reaches Claude through the runner's key proxy (keyproxy.ts) with a token for this run alone: the key itself
//      never enters the run, whose builder a hostile site could steer into reading anything the run can.
//   2. rebuild_start makes the project at <folder>/project and starts it. Craft Anything asks before it runs a coding
//      agent; the person said yes by queuing the run, so allow-start.mjs answers that one approval, in a container of
//      its own with no network.
//   3. Every POLL_MS: rebuild_status (its status and whether it still runs), project_show (its step, the questions and
//      approvals it waits on, its checks) and rebuild_activity_show (what it did, line by line). The activity's new
//      lines go to the run's output as entries (activityParser); the state goes to the file with `progress`, which
//      answers the cards the page answered since, each handed to Craft Anything with project_inbox_answer. A check's
//      pictures are read with no network (images.mjs) and sent with `add_image`, once each.
//   4. When Craft Anything stops, Ready is done and anything else failed (outcome). Its sandbox is stopped and its
//      token revoked; then the app it built in the project's app/ is read as the run's files (collect.mjs, which makes
//      it a repository first), and on Ready packed and signed as an Alto app as a convert run's is (sign.mjs). Then
//      `finish`, and the folder goes.
//
// A run that takes longer than TIMEOUT_MS, or whose builder uses its budget of tokens (the proxy counts them), is
// stopped with rebuild_stop and fails.
import { mkdirSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport, type StdioServerParameters } from "@modelcontextprotocol/client/stdio";
import { CRAFT_LIMITS, IMAGE_NAME, MODES, STEPS, type Answer, type Check, type Report, type Step } from "../shared/craft.ts";
import { LIMITS, type Commit, type Run } from "../shared/runs.ts";
import allowStart from "./allow-start.mjs?raw";
import craftSh from "./craft.sh?raw";
import imagesScript from "./images.mjs?raw";
import pkg from "./package.json" with { type: "json" };
import type { KeyProxy } from "./keyproxy.ts";
import { CLAUDE_SETTINGS, IMAGE, SANDBOX, containerName, ensureImage, live, readBuilt, runDir, say, script, sleep, withFirewall, type Built } from "./docker.ts";
import { FLUSH_MS, Refused, output, redactor, sendFiles, signApp, type Bakeoff, type Sent } from "./report.ts";
import { cut } from "./stream-parse.ts";

/** How often the runner looks at Craft Anything. */
const POLL_MS = 3_000;
/** How long a craft run may take before it's stopped. */
const TIMEOUT_MS = 60 * 60_000;
/**
 * How long past its deadline a run that hasn't stopped (its loop held up: a helper the run stopped, say) is torn down
 * whatever it waits on: its sandbox stopped, its token revoked.
 */
const GRACE_MS = 60_000;
/** How long one call to Craft Anything may take: rebuild_start waits for its approval and makes the project. */
const CALL_MS = 5 * 60_000;
/**
 * How many looks in a row may fail before the run does. Craft Anything rewrites its project's files by renaming a new
 * copy over them, and on a Mac's bind mount a read can land in between and find no project; the next look finds it.
 */
const MISSED_LOOKS = 5;
/** Why a craft run fails on a runner with no key. */
const NO_KEY = "This runner has no ANTHROPIC_API_KEY: set it to run crafts on this computer.";
/** How much of a program's printed line (Craft Anything's `out`) the output keeps. */
const OUT_MAX = 500;

/** rebuild_status's answer, as far as the runner reads it. */
interface Status {
  status: string;
  status_label: string;
  note?: string | null;
  running: boolean;
  waiting: number;
}
/** A question or approval in Craft Anything's inbox (its Request). */
interface Request {
  id: string;
  kind: string;
  title: string;
  detail?: string;
  choices?: string[];
  allow_text?: boolean;
}
/** project_show's answer, as far as the runner reads it. */
interface Shown {
  name?: string;
  status: string;
  status_label: string;
  note?: string | null;
  questions: Request[];
  checks: { round: number; check: string; passed: boolean; similarity?: number | null; note: string; artifacts?: string[]; claims?: { title: string; passed: boolean; detail?: string }[] }[];
  conversation: { items: unknown[] };
}

/** One line of Craft Anything's activity log: its time, what happened and the rest ("19:24:10 start web site open"). */
const LINE = /^\d\d:\d\d:\d\d (\S+) +(.*)$/;

/**
 * Craft Anything's activity, a batch of lines at a time, as the run's output: a step it starts is a tool call (start),
 * its end a result with the same call (done, or FAIL with error), what the builder said is text, and the rest notes.
 */
function activityParser(): (lines: readonly string[]) => Sent[] {
  const open: { text: string; call: string }[] = [];
  let calls = 0;
  return (lines) =>
    lines.flatMap((line): Sent[] => {
      const m = LINE.exec(line);
      if (!m) return line.trim() ? [{ kind: "note", text: line }] : [];
      const [, verb, text] = m as unknown as [string, string, string];
      if (verb === "start") {
        const call = `craft-${calls++}`;
        open.push({ text, call });
        return [{ kind: "tool", text, call }];
      }
      if (verb === "done" || verb === "FAIL") {
        // Its end names the step again ("web site open (31 s)", "Writing index.html: ok"): the longest that it starts
        // with (style.css.map's end starts with style.css too), the newest of the same name.
        let i = -1;
        for (const [j, o] of open.entries()) if (text.startsWith(o.text) && (i < 0 || o.text.length >= open[i]!.text.length)) i = j;
        if (i < 0) return [{ kind: "note", text: verb === "FAIL" ? `Failed: ${text}` : text }];
        const { call } = open.splice(i, 1)[0]!;
        return [{ kind: "result", text, call, ...(verb === "FAIL" && { error: true as const }) }];
      }
      if (verb === "said") return [{ kind: "text", text }];
      if (verb === "ERROR") return [{ kind: "note", text: `Error: ${text}` }];
      if (verb === "out") return [{ kind: "note", text: cut(text, OUT_MAX) }];
      return [{ kind: "note", text }];
    });
}

/** A check picture's name on the run, from its path in the project (checks/round-1/screenshot-1440.png). */
const imageName = (path: string): string | undefined => {
  const name = path.replace(/^checks\//, "").replaceAll("/", "-");
  return IMAGE_NAME.test(name) ? name : undefined;
};

const text = (value: unknown, max: number = CRAFT_LIMITS.text) => cut(String(value ?? ""), max);

/** The step each of Craft Anything's working statuses is in. */
const STATUS_STEP: Record<string, Step> = { inspecting: "study", building: "build", checking: "check", ready: "done" };

/**
 * What the runner reports to the file: Craft Anything's state, its questions waiting, and its checks with the pictures
 * sent so far. The step is its status's (rebuild_status, read after project_show, is the newer), or while it waits or
 * has stopped, the last its conversation reached.
 */
function reportOf(status: Status, shown: Shown, images: ReadonlyMap<string, string>): Report {
  let step: Step | undefined = STATUS_STEP[status.status];
  for (const item of step ? [] : shown.conversation.items) {
    const said = (item as { Step?: { step?: unknown } } | null)?.Step?.step;
    if (typeof said === "string" && Object.hasOwn(STEPS, said)) step = said as Step;
  }
  return {
    status: text(status.status, 100),
    label: text(status.status_label, 100),
    ...(step && { step }),
    ...(status.note && { note: text(status.note) }),
    questions: shown.questions.slice(0, CRAFT_LIMITS.cards).map((q) => ({
      id: q.id,
      kind: q.kind === "approval" ? "approval" : "question",
      title: text(q.title),
      ...(q.detail && { detail: text(q.detail) }),
      choices: (q.choices ?? []).slice(0, CRAFT_LIMITS.choices).map((c) => text(c, 100)),
      text: q.allow_text === true,
    })),
    checks: shown.checks.slice(-CRAFT_LIMITS.checks).map(
      (c): Check => ({
        round: c.round,
        check: text(c.check, 100),
        passed: c.passed,
        ...(typeof c.similarity === "number" && { similarity: Math.max(0, Math.min(100, c.similarity)) }),
        note: text(c.note),
        images: (c.artifacts ?? []).map((a) => images.get(a)).filter((n): n is string => !!n),
        claims: (c.claims ?? []).slice(0, 50).map((x) => ({ title: text(x.title), passed: x.passed, ...(x.detail && { detail: text(x.detail) }) })),
      }),
    ),
  };
}

/**
 * Whether Craft Anything is done: undefined while it runs (or waits on a card), done once it's Ready and stopped, and
 * failed with why once it stopped otherwise (its last error in the conversation, or its note).
 */
function outcome(status: Status, shown: Shown): { failed?: string } | undefined {
  if (status.running) return undefined;
  if (status.status === "ready") return {};
  let error: string | undefined;
  for (const item of shown.conversation.items) {
    const e = (item as { Error?: { message?: unknown } } | null)?.Error?.message;
    if (typeof e === "string") error = e;
  }
  if (status.status === "stopped") return { failed: "Craft Anything paused the build." };
  return { failed: cut(`Craft Anything stopped (${status.status_label}): ${error ?? status.note ?? "it didn't say why."}`, LIMITS.error) };
}

/** Where a craft run's Craft Anything runs, and how the runner reaches what it made. */
export interface Sandbox {
  /** Craft Anything's MCP server, on stdio. */
  server: StdioServerParameters;
  /** The run's folder as Craft Anything sees it. */
  work: string;
  /** Runs one of the runner's scripts (allow-start.mjs, images.mjs) on the run's folder, with `args` as argv[1]: its stdout. */
  run(source: string, args: unknown): Promise<string>;
  /** The files of the app Craft Anything built (collect.mjs). */
  built(): Promise<Built>;
  /** Packs and signs that app as `name` and sends it to the file (sign.mjs), its name redacted. */
  sign(file: Pick<Bakeoff, "call">, id: number, name: string, redact: (text: string) => string): Promise<{ name: string; did: string }>;
  stop(): void;
}

/** The models a craft run's Claude Code uses: Opus 5.5 builds (a craft run picks none), Haiku 5.5 in the background. */
const OPUS = "claude-opus-5-5";
const HAIKU = "claude-haiku-5-5";
/**
 * The models a craft run's Claude Code may ask the key proxy for: exactly those, whose prices the budget counts.
 * proxyEnv pins Claude Code's model aliases to them, so a subagent the builder asks for as Sonnet or Fable runs on Opus
 * instead of being refused, and a builder steered elsewhere can't spend the budget on another model.
 */
export const CLAUDE_MODELS = new RegExp(`^(${OPUS}|${HAIKU})$`);

/**
 * What Claude Code (under Craft Anything) gets to reach Claude: the key proxy at `base` and the run's token. It takes
 * that address as the host's (a project's settings can't point it elsewhere), and sends nothing anywhere else.
 */
const proxyEnv = (base: string, token: string) => ({
  ANTHROPIC_BASE_URL: base,
  ANTHROPIC_AUTH_TOKEN: token,
  CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  ANTHROPIC_DEFAULT_OPUS_MODEL: OPUS,
  ANTHROPIC_DEFAULT_SONNET_MODEL: OPUS,
  ANTHROPIC_DEFAULT_FABLE_MODEL: OPUS,
  ANTHROPIC_DEFAULT_HAIKU_MODEL: HAIKU,
  ...CLAUDE_SETTINGS,
});

/**
 * The sandbox on this machine: Craft Anything in a container of the run's own (the image's craft-anything-cli), with
 * `env` in its environment; its firewall lets it reach the key proxy's port on host.docker.internal
 * (BAKEOFF_PROXY_PORT).
 */
function dockerSandbox(run: Run, dir: string, env: Record<string, string>): Sandbox {
  ensureImage();
  const name = containerName(run);
  // What the run built is read and signed from a mount of the folder the runner made, at its place in the container: a
  // link the run left as project/app resolves inside the container, never to a folder of this Mac's.
  const app = "/work/project/app";
  return {
    server: {
      command: "docker",
      args: [
        "run", "--rm", "-i", "--init", "--name", name, ...SANDBOX, "--shm-size", "1g",
        "-v", `${dir}:/work`, "-w", "/work", ...Object.keys(env).flatMap((name) => ["-e", name]),
        IMAGE, "bash", "-c", withFirewall(craftSh), "craft", run.craft!.mode,
      ],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
      stderr: "pipe",
    },
    work: "/work",
    run: (source, args) => script([source, JSON.stringify(args)], "", ["-v", `${dir}:/work`]),
    built: () => readBuilt(dir, undefined, {}, {}, true, true, app),
    sign: (file, id, appName, redact) => signApp(file, id, dir, { craft: appName, work: app }, redact),
    stop: () => void spawn("docker", ["rm", "-f", name], { stdio: "ignore" }),
  };
}

type Result = { content?: { type: string; text?: string }[]; structuredContent?: { result?: unknown }; isError?: boolean };

/** Sends a picture as add_image parts. */
async function sendImage(file: Pick<Bakeoff, "call">, id: number, name: string, data: string) {
  for (let part = 0; part === 0 || part * LIMITS.appPart < data.length; part++) {
    await file.call("add_image", { id, name, part, data: data.slice(part * LIMITS.appPart, (part + 1) * LIMITS.appPart) });
  }
}

/** How a craft run runs: its sandbox (by the run's folder and what Claude Code gets), and how long it may take. */
interface CraftOptions {
  open?: (dir: string, env: Record<string, string>) => Sandbox;
  timeoutMs?: number;
}

/**
 * What craft runs reach Claude with: the runner's key proxy at `base` (the address a run is given), its key (to
 * redact), and each run's budget of tokens.
 */
export interface Claude {
  proxy: KeyProxy;
  base: string;
  key: string;
  tokens: number;
}

/** Runs one claimed craft run to its end, reporting as it goes; without `claude`, fails it at once. */
export async function runCraft(file: Pick<Bakeoff, "call">, run: Run, claude: Claude | undefined, { open = (dir, env) => dockerSandbox(run, dir, { ...env, BAKEOFF_PROXY_PORT: String(claude!.proxy.port) }), timeoutMs = TIMEOUT_MS }: CraftOptions = {}): Promise<void> {
  if (!claude) {
    await file.call("finish", { id: run.id, status: "failed", commits: [], error: NO_KEY });
    return void say(`Run ${run.id}: ${NO_KEY}`);
  }
  const craft = run.craft!;
  const { proxy, key, tokens } = claude;
  /** Why the proxy is done with the run, once it is. */
  let ended: "spent" | "struck" | undefined;
  const token = proxy.issue(run.id, tokens, (why) => void (ended ??= why));
  const redact = redactor({ ANTHROPIC_API_KEY: key, ANTHROPIC_AUTH_TOKEN: token });
  const dir = runDir(run);
  mkdirSync(dir, { recursive: true });
  const { pending, flush } = output(file, run.id, redact);
  const ticker = setInterval(() => void flush(), FLUSH_MS);
  const client = new Client({ name: "bakeoff-runner", version: pkg.version });
  let sandbox: Sandbox | undefined;
  let stderr = "";
  let failed: string | undefined;
  let commits: Commit[] = [];
  const late = `Stopped after ${Math.round(timeoutMs / 60_000)} minutes.`;
  // One deadline, its setup included; the backstop goes once the loop is done with, so what it built is read and
  // signed whatever the time (each of those steps has its own limit).
  const deadline = Date.now() + timeoutMs;
  let tornDown = false;
  const backstop = setTimeout(() => {
    tornDown = true;
    sandbox?.stop();
    proxy.revoke(token);
    void client.close();
  }, timeoutMs + GRACE_MS);
  /** Why the runner wants this run stopped (watchDisk, or cancel), once it does. */
  let stopFor: string | undefined;
  live.set(dir, (why) => (stopFor = why));
  try {
    sandbox = open(dir, proxyEnv(claude.base, token));
    const box = sandbox;
    const project = `${box.work}/project`;
    say(`Run ${run.id}: started (Craft Anything, ${MODES[craft.mode]}).`);
    pending.push({ kind: "note", text: `Craft Anything, ${MODES[craft.mode]}, ${craft.target ? `rebuilding ${craft.target}` : "from the request alone"}.` });
    const transport = new StdioClientTransport(box.server);
    transport.stderr?.on("data", (chunk: Buffer) => void (stderr = (stderr + chunk.toString()).slice(-4000)));
    await client.connect(transport);
    const call = async <T>(name: string, args: Record<string, unknown>, timeout = CALL_MS): Promise<T> => {
      const r = (await client.callTool({ name, arguments: args }, { timeout })) as Result;
      if (r.isError) throw new Error(`${name}: ${r.content?.map((c) => c.text ?? "").join(" ") || "it failed"}`);
      return (r.structuredContent?.result ?? r.structuredContent) as T;
    };

    const allowed = box.run(allowStart, { inbox: `${box.work}/inbox`, waitMs: 60_000 });
    const started = call<{ started?: boolean; queued?: number }>("rebuild_start", { request: run.prompt, target: craft.target ?? "-", project_folder: project });
    const [answered] = await Promise.all([allowed, started]);
    if ((JSON.parse(answered) as { answered: string | null }).answered) pending.push({ kind: "note", text: "Allowed Craft Anything to start its builder: you queued this run." });

    const parse = activityParser();
    const images = new Map<string, string>();
    let seen = 0;
    let missed = 0;
    let shown: Shown | undefined;
    /** Answers that didn't reach Craft Anything yet, and the cards whose answers did (the file hands the rest again). */
    let retry: (Answer & { id: string })[] = [];
    const delivered = new Set<string>();
    for (;; await sleep(POLL_MS)) {
      let status: Status;
      let activity: { lines: string[]; total_lines_read: number };
      try {
        status = await call<Status>("rebuild_status", { project });
        shown = await call<Shown>("project_show", { project });
        activity = await call<{ lines: string[]; total_lines_read: number }>("rebuild_activity_show", { project, limit: 2000 });
        missed = 0;
      } catch (e) {
        if (++missed >= MISSED_LOOKS) throw e;
        say(`Run ${run.id}: a look at Craft Anything failed, again in ${POLL_MS} ms: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      if (activity.total_lines_read < seen) seen = 0;
      const fresh = activity.total_lines_read - seen;
      if (fresh > activity.lines.length) pending.push({ kind: "note", text: `${fresh - activity.lines.length} lines of Craft Anything's activity came too fast to keep.` });
      // Redacted before anything cuts it, so a secret cut short can't slip past.
      if (fresh > 0) pending.push(...parse(activity.lines.slice(-fresh).map(redact)));
      seen = activity.total_lines_read;

      // A picture whose path holds a secret isn't sent: its name would too, and a redacted name isn't one the file takes.
      const unsent = shown.checks.flatMap((c) => c.artifacts ?? []).filter((a) => !images.has(a) && imageName(a) && redact(a) === a);
      if (unsent.length) {
        const read = JSON.parse(await box.run(imagesScript, { project, paths: unsent, max: CRAFT_LIMITS.image })) as { images: { path: string; data?: string; skipped?: string }[] };
        for (const image of read.images) {
          const name = imageName(image.path)!;
          images.set(image.path, "");
          if (image.data === undefined) {
            pending.push({ kind: "note", text: `Left out ${image.path}: ${image.skipped}.` });
            continue;
          }
          // A picture is an extra: one the file won't keep (a host with no blob storage, or past its limits) is a note.
          try {
            await sendImage(file, run.id, name, image.data);
            images.set(image.path, name);
          } catch (e) {
            if (!(e instanceof Refused)) throw e;
            pending.push({ kind: "note", text: `The file didn't keep ${image.path}: ${e.message}` });
          }
        }
      }

      // Every word of it is the builder's or the target's, which could repeat a secret: redacted, as the output is,
      // before reportOf cuts any of it.
      const clean = <T>(value: T) => JSON.parse(redact(JSON.stringify(value))) as T;
      const { answers, stop } = await file.call<{ answers: (Answer & { id: string })[]; stop?: true }>("progress", { id: run.id, ...reportOf(clean(status), clean(shown), images), delivered: [...delivered].slice(-CRAFT_LIMITS.cards) });
      // Someone on the file stopped the run (cancel).
      if (stop) stopFor ??= "Stopped.";
      // The file counts an answer sent once it hands it over, so one that fails is kept here and tried again at each
      // look while Craft Anything still waits on its question.
      const waiting = new Set(shown.questions.map((q) => q.id));
      const tried = new Set(retry.map((a) => a.id));
      const sending = [...retry.filter((a) => !answers.some((b) => b.id === a.id)), ...answers].filter((a) => waiting.has(a.id) && !delivered.has(a.id));
      retry = [];
      for (const answer of sending) {
        try {
          const { shown: said } = await call<{ shown: string }>("project_inbox_answer", { project, ...answer });
          pending.push({ kind: "note", text: `Answered: ${said}` });
          delivered.add(answer.id);
        } catch (e) {
          retry.push(answer);
          if (!tried.has(answer.id)) pending.push({ kind: "note", text: `Your answer didn't reach Craft Anything, trying again: ${e instanceof Error ? e.message : String(e)}` });
        }
      }

      const end = outcome(status, shown);
      if (end && !(ended && end.failed)) {
        failed = end.failed;
        break;
      }
      // Once the proxy is done with the run it refuses the builder: Craft Anything is stopped, or stopped for that.
      if (ended) {
        failed =
          ended === "spent"
            ? `Stopped at its budget of ${tokens.toLocaleString("en")} tokens (the builder had used ${proxy.used(token).toLocaleString("en")}).`
            : "Stopped: its builder sent requests Claude Code never sends, which the key proxy refused.";
        await call("rebuild_stop", { project }).catch(() => {});
        break;
      }
      const stopped = Date.now() > deadline ? late : stopFor;
      if (stopped) {
        failed = stopped;
        await call("rebuild_stop", { project }).catch(() => {});
        break;
      }
    }

    clearTimeout(backstop);
    // Done with the run itself: what it built is read and signed with nothing of it running and its token gone.
    box.stop();
    proxy.revoke(token);
    // What it built, whether or not it got to Ready.
    try {
      const built = await box.built();
      if (built.more) pending.push({ kind: "note", text: `The app has ${built.more} more files than Bakeoff keeps (${LIMITS.files}).` });
      await sendFiles(file, run.id, built.files, built.removed, redact);
      commits = built.commits.map((c) => ({ ...c, subject: cut(redact(c.subject), LIMITS.subject) }));
    } catch (e) {
      pending.push({ kind: "note", text: `Bakeoff couldn't read the app's files: ${e instanceof Error ? e.message : String(e)}` });
    }
    if (!failed) {
      try {
        const app = await box.sign(file, run.id, shown?.name || "App", redact);
        pending.push({ kind: "note", text: `Packed and signed ${app.name} as ${app.did}, with a key made for this run and thrown away after.` });
      } catch (e) {
        failed = cut(`Bakeoff couldn't pack the app: ${e instanceof Error ? e.message : String(e)}`, LIMITS.error);
        pending.push({ kind: "note", text: failed });
      }
    }
  } catch (error) {
    failed = tornDown ? late : `The runner failed: ${error instanceof Error ? error.message : String(error)}`;
    for (const line of stderr.trim().split("\n").filter(Boolean).slice(-20)) pending.push({ kind: "note", text: line });
  } finally {
    clearInterval(ticker);
    clearTimeout(backstop);
    await client.close().catch(() => {});
    sandbox?.stop();
    proxy.revoke(token);
    await flush();
    await file.call("finish", { id: run.id, status: failed ? "failed" : "done", commits, ...(failed && { error: cut(redact(failed), LIMITS.error) }) }).catch((e: unknown) => void say(`Run ${run.id}: couldn't finish: ${e instanceof Error ? e.message : String(e)}`));
    say(`Run ${run.id}: ${failed ?? "done"}.`);
    live.delete(dir);
    rmSync(dir, { recursive: true, force: true });
  }
}
