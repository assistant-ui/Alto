#!/usr/bin/env node
// The deploy runner's watchdog, on the Mac beside the container, every 2 minutes (launchd; install.sh copies it to
// ~/.alto-deploy-runner). With no workflow behind the runner, a runner that's down posts nothing, so this says so:
// the runner not answering, or main's head not live 5 minutes after the watchdog first saw it (and nothing deploying),
// is a "deploy failed" line on its output, logs/watch.log (install.sh), which nomOS's error sources turn into an error
// case. So is a runner that hasn't been main's for an hour ("deploy runner outdated"), whose case the same line after
// "over: " closes, once install.sh has put main's live. Each problem is said once.
// Where Alto's health check runs too (infra/health: its logs folder, logs/health, is here), it says "alto health: …" on
// the same output when the check hasn't finished a round for 30 minutes (the check writes health.json at each: a stopped
// container or a Chromium that doesn't start is silent otherwise), and the same after "over: " once one has, or once
// the check is off (its compose.yaml: the container down and that folder removed). It only reads that folder, which the
// check's container writes: all it says is on its own output.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const dir = join(homedir(), ".alto-deploy-runner");
const STATE = join(dir, "watch.json");
const RUNNER = process.env.ALTO_DEPLOY_RUNNER_URL ?? "http://127.0.0.1:47870";
const LATE_MS = 5 * 60_000;
const OUTDATED_MS = 60 * 60_000;
const HEALTH = join(dir, "logs", "health");
const HEALTH_OLD_MS = 30 * 60_000;

let state = {};
try {
  state = JSON.parse(readFileSync(STATE, "utf8"));
} catch {}
const said = new Set(state.said ?? []);
/** A line on the output, with its time. */
const log = (words) => console.log(`${new Date().toISOString()} ${words}`);
const say = (key, line) => {
  if (said.has(key)) return;
  said.add(key);
  log(`deploy failed: ${line}`);
};
const get = async (path) => {
  // /main can take up to ~50 s (an ls-remote, then one more on a connection of its own).
  const res = await fetch(`${RUNNER}${path}`, { signal: AbortSignal.timeout(path === "/main" ? 60_000 : 15_000) });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res;
};

const now = Date.now();
let runner;
try {
  runner = await get("/").then((r) => r.json());
  state.down = undefined;
} catch (e) {
  // Once per outage: said again only after it answered in between.
  state.down ??= now;
  say(`down ${state.down}`, `the deploy runner isn't answering on localhost:47870 (${e.message}): docker ps; sh infra/deploy-runner/install.sh`);
}
if (runner) {
  // main's head, which the runner reads from GitHub: when GitHub can't be reached, nothing is said (the runner's own
  // poll says so in its log), and the wait goes on.
  const main = await get("/main")
    .then((r) => r.text())
    .then((t) => t.trim())
    .catch(() => undefined);
  if (main === runner.deployed || runner.running) state.waiting = undefined;
  else if (main) {
    if (state.waiting?.sha !== main) state.waiting = { sha: main, since: now };
    if (now - state.waiting.since > LATE_MS) say(`late ${main}`, `main ${main.slice(0, 8)} isn't live ${Math.round((now - state.waiting.since) / 60_000)} minutes after it was pushed (live: ${runner.deployed?.slice(0, 8) ?? "nothing"}; curl -s localhost:47870)`);
  }
}
// Undefined: a runner from before it said so.
if (runner?.outdated) {
  const line = "deploy runner outdated: the running one isn't main's: sh infra/deploy-runner/install.sh from main, while nothing deploys";
  if (runner.outdated.length) {
    state.outdated ??= { since: now };
    if (!state.outdated.said && now - state.outdated.since > OUTDATED_MS) {
      log(`${line} (since ${new Date(state.outdated.since).toISOString()}: ${runner.outdated.join(", ")})`);
      state.outdated.said = true;
    }
  } else {
    if (state.outdated?.said) log(`over: ${line}`);
    state.outdated = undefined;
  }
}
{
  const line = "alto health: the check itself hasn't finished a round for 30 minutes (docker ps -a; docker logs alto-health)";
  state.health ??= {};
  // No folder: the check isn't installed here, or is off.
  let written = now;
  if (existsSync(HEALTH)) {
    try {
      written = statSync(join(HEALTH, "health.json")).mtimeMs;
      state.health.missing = undefined;
    } catch {
      // Never written: counted from when it was first seen missing.
      written = state.health.missing ??= now;
    }
  } else state.health.missing = undefined;
  if (now - written > HEALTH_OLD_MS) {
    if (!state.health.said) log(line);
    state.health.said = true;
  } else {
    if (state.health.said) log(`over: ${line}`);
    state.health.said = undefined;
  }
}
state.said = [...said].slice(-50);
writeFileSync(STATE, JSON.stringify(state));
