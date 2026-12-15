#!/usr/bin/env node
// bakeoff-runner's command line (runner.ts says what it does): `bakeoff-runner <link>` runs a file's queued runs,
// `bakeoff-runner copy <from> <to>` copies one file's ended runs into another. Apart from runner.ts, so a test can
// import that without starting it.
import { hostname } from "node:os";
import { bearer } from "../../../packages/appos-cli/src/auth.ts";
import { IMAGE, copyRuns, ensureImage, fileAt, hasAntigravity, plural, say, serve, sweep } from "./runner.ts";

if (process.argv[2] === "copy") {
  // bakeoff-runner copy <from file's CLI URL> <to file's CLI URL>: the runs of one file into another, for good.
  const [, from, to] = process.argv.slice(2);
  if (!from || !to || !URL.canParse(from) || !URL.canParse(to)) {
    process.stderr.write("usage: bakeoff-runner copy <the Bakeoff file's CLI URL> <the file's CLI URL to copy its runs into>\n");
    process.exit(2);
  }
  const appOf = async (id: number) => {
    const res = await fetch(`${from}/runs/${id}/app.swbn`, { headers: { authorization: `Bearer ${await bearer({ url: from, name: "bakeoff" })}` } });
    if (!res.ok) throw new Error(`Run ${id}'s app didn't come (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const { copied, left, crafts, conflicts } = await copyRuns(fileAt(from), fileAt(to), appOf, say);
  say(
    `Copied ${plural(copied.length, "run")}${left.length ? `; left ${left.join(", ")}, not ended` : ""}${crafts.length ? `; left craft runs ${crafts.join(", ")}, which a copy can't carry whole` : ""}${conflicts.length ? `; left ${conflicts.join(", ")}, whose ids the other file has for its own runs` : ""}.`,
  );
  process.exit(0);
} else {
  const [link] = process.argv.slice(2);
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "";
  if (!link || !URL.canParse(link)) {
    process.stderr.write("usage: bakeoff-runner <the Bakeoff file's CLI URL>   (CLAUDE_CODE_OAUTH_TOKEN in the environment)\n");
    process.exit(2);
  }
  if (!token) {
    process.stderr.write("bakeoff-runner: CLAUDE_CODE_OAUTH_TOKEN isn't set: the agent's Claude account token.\n");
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
  await serve(file, runner, token, agents).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
