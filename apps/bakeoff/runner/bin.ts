#!/usr/bin/env node
// bakeoff-runner's command line (runner.ts says what it does): `bakeoff-runner <link>` runs a file's queued runs,
// `bakeoff-runner --kind cloud <link>` runs its craft runs for Alto Cloud (cloud.ts), `bakeoff-runner copy <from> <to>`
// copies one file's ended runs into another. Apart from runner.ts, so a test can import that without starting it.
import { hostname } from "node:os";
import { SignedOut, bearer, signIn, signInAt } from "../../../packages/cli/src/auth.ts";
import { cloudSettings, runCloud, startClean } from "./cloud.ts";
import { CLAUDE_MODELS, runCraft } from "./craft.ts";
import { startKeyProxy } from "./keyproxy.ts";
import { IMAGE, ensureImage, say, sweep, watchDisk } from "./docker.ts";
import { copyRuns, fileAt } from "./report.ts";
import { hasAntigravity, runOne, serve } from "./runner.ts";
import { plural } from "./stream-parse.ts";

/** Ends the runner, saying why: one line, the message's first (a command's stderr after it stays out of the log). */
const fail = (error: unknown): never => {
  const first = (text: unknown) => String(text ?? "").split("\n").find((l) => l.trim())?.trim();
  const message = first(error instanceof Error ? error.message : error) ?? "failed";
  const stderr = first((error as { stderr?: unknown } | null)?.stderr);
  process.stderr.write(`bakeoff-runner: ${message}${stderr && !message.includes(stderr) ? `: ${stderr}` : ""}\n`);
  process.exit(1);
};
// Anything thrown that nothing caught ends the runner the same way, not as Node's printout of the throwing source line.
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);

if (process.argv[2] === "--kind" && process.argv[3] === "cloud") {
  // Alto Cloud's runner: one run at a time, as BAKEOFF_RUNNER_NAME (a claim fails the runs its name left running).
  const link = process.argv[4];
  const settings = cloudSettings(process.env);
  if (!link || !URL.canParse(link)) {
    process.stderr.write("usage: bakeoff-runner --kind cloud <the Bakeoff file's CLI URL>   (ANTHROPIC_API_KEY in the environment)\n");
    process.exit(2);
  }
  if ("error" in settings) {
    process.stderr.write(`bakeoff-runner: ${settings.error}\n`);
    process.exit(2);
  }
  const proxy = await startKeyProxy({ upstream: settings.upstream, apiKey: settings.apiKey, hosts: (port) => [`127.0.0.1:${port}`], models: CLAUDE_MODELS, say }).catch(fail);
  await startClean(settings.runUid).catch(fail);
  const claude = { proxy, base: `http://127.0.0.1:${proxy.port}`, key: settings.apiKey, tokens: settings.tokens };
  // Signed out (a new container's first start): the device grant, its link and code in the output, as `alto login`.
  await bearer({ url: link, name: "bakeoff" }).catch((error: unknown) => (error instanceof SignedOut ? signIn(signInAt(link), say) : Promise.reject(error)));
  say(`${settings.name} runs ${link}'s craft runs for Alto Cloud, one at a time, each up to ${settings.timeoutMs / 60_000} minutes and ${settings.tokens.toLocaleString("en")} tokens.`);
  const file = fileAt(link);
  watchDisk();
  await serve(file, settings.name, { agents: ["claude-code"], kinds: ["craft"], on: "cloud" }, (run) => runCloud(file, run, settings, claude)).catch(fail);
} else if (process.argv[2] === "copy") {
  // bakeoff-runner copy <from file's CLI URL> <to file's CLI URL>: the runs of one file into another, for good.
  const [, from, to] = process.argv.slice(2);
  if (!from || !to || !URL.canParse(from) || !URL.canParse(to)) {
    process.stderr.write("usage: bakeoff-runner copy <the Bakeoff file's CLI URL> <the file's CLI URL to copy its runs into>\n");
    process.exit(2);
  }
  const appOf = async (id: number) => {
    const res = await fetch(`${from}/runs/${id}/app.wbn`, { headers: { authorization: `Bearer ${await bearer({ url: from, name: "bakeoff" })}` } });
    if (!res.ok) throw new Error(`Run ${id}'s app didn't come (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const { copied, left, crafts, conflicts } = await copyRuns(fileAt(from), fileAt(to), appOf, say);
  say(
    `Copied ${plural(copied.length, "run")}${left.length ? `; left ${left.join(", ")}, not ended` : ""}${crafts.length ? `; left craft runs ${crafts.join(", ")}, which a copy can't carry whole` : ""}${conflicts.length ? `; left ${conflicts.join(", ")}, as the other file has, or may have, another run under their id or their source run's` : ""}.`,
  );
  process.exit(0);
} else {
  const [link] = process.argv.slice(2);
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "";
  // The key stays in this process alone (keyproxy.ts): gone from the environment before anything is started.
  const key = process.env.ANTHROPIC_API_KEY ?? "";
  const upstream = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_BASE_URL;
  const tokens = Number(process.env.BAKEOFF_RUN_TOKENS || 2_000_000);
  if (!link || !URL.canParse(link)) {
    process.stderr.write("usage: bakeoff-runner <the Bakeoff file's CLI URL>   (CLAUDE_CODE_OAUTH_TOKEN, and for craft runs ANTHROPIC_API_KEY, in the environment)\n");
    process.exit(2);
  }
  if (!token) {
    process.stderr.write("bakeoff-runner: CLAUDE_CODE_OAUTH_TOKEN isn't set: the agent's Claude account token.\n");
    process.exit(2);
  }
  if (!(Number.isSafeInteger(tokens) && tokens > 0)) {
    process.stderr.write("bakeoff-runner: BAKEOFF_RUN_TOKENS is a whole number of tokens, each craft run's budget.\n");
    process.exit(2);
  }
  const runner = (process.env.BAKEOFF_RUNNER || hostname().split(".")[0]!).slice(0, 100);
  const file = fileAt(link);
  say(`${runner} runs ${link}'s queued runs (${IMAGE}).`);
  ensureImage();
  sweep();
  // The agents it runs, which it says at every claim and the page offers: Claude Code, and Antigravity on a Mac where
  // agy is signed in.
  const agents = ["claude-code", ...(hasAntigravity() ? ["antigravity"] : [])];
  say(`It runs ${agents.join(", ")}.`);
  const proxy = key ? await startKeyProxy({ upstream, apiKey: key, hosts: (port) => [`host.docker.internal:${port}`], models: CLAUDE_MODELS, say }).catch(fail) : undefined;
  const claude = proxy && { proxy, base: `http://host.docker.internal:${proxy.port}`, key, tokens };
  say(claude ? `Craft runs reach Claude through the key proxy on port ${claude.proxy.port}.` : "ANTHROPIC_API_KEY isn't set: craft runs fail at once.");
  watchDisk();
  await serve(file, runner, { agents, kinds: ["build", "base", "convert", "craft"] }, (run) => (run.craft ? runCraft(file, run, claude) : runOne(file, run, token))).catch(fail);
}
