#!/usr/bin/env node
// Starts the CLI. When its code doesn't load, and this is a release the CLI updated itself to (src/self-update.ts), the
// newest release before it that starts runs the command instead, and updates from it. All of that is in this one file:
// it can count on nothing beside it.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { constants } from "node:os";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

/**
 * The release before this one that starts: undefined for a CLI that isn't an install's current release (one an update is
 * only trying out must fail, so it is never installed), when ALTO_FALLBACK=0 (the updater's own check), or for none.
 */
function before() {
  const [, lib, release, name] = /^(.+)\/alto-cli-releases\/([^/]+)\/lib\/node_modules\/([^/]+)$/.exec(root) ?? [];
  if (!lib || process.env.ALTO_FALLBACK === "0") return undefined;
  try {
    if (realpathSync(`${lib}/node_modules/${name}`) !== realpathSync(root)) return undefined;
    const all = `${lib}/alto-cli-releases`;
    return readdirSync(all)
      .filter((dir) => dir !== release)
      // One another update sweeps meanwhile has no time any more.
      .map((dir) => ({ bin: `${all}/${dir}/lib/node_modules/${name}/bin/alto.js`, at: statSync(`${all}/${dir}`, { throwIfNoEntry: false })?.mtimeMs ?? 0 }))
      .filter(({ bin }) => existsSync(bin))
      .sort((a, b) => b.at - a.at)
      .find(({ bin }) => spawnSync(process.execPath, [bin, "--version"], { timeout: 20_000, env: { ...process.env, ALTO_AUTO_UPDATE: "0" } }).status === 0)?.bin;
  } catch {
    return undefined;
  }
}

/** Commands whose stderr a program reads or a harness shows, as src/alto.ts besideCommand has them: nothing is said there. */
const QUIET = /^(hook|stream|monitor|events|mcp|channel|headers|git-credential|session headers)( |$)/;

let start;
try {
  const [{ alto }, { runCli }] = await Promise.all([import("../dist/alto.js"), import("./run.js")]);
  start = () => runCli(alto, root);
} catch (error) {
  const bin = before();
  if (!bin) throw error;
  start = () => {
    const args = process.argv.slice(2);
    if (!args.includes("--json") && !QUIET.test(args.slice(args[0] === "board" ? 1 : 0).join(" "))) console.error(`alto: the newest release doesn't start (${String(error?.message ?? error).split("\n")[0].slice(0, 160)}), so the one before it runs this.`);
    const child = spawn(process.execPath, [bin, ...args], { stdio: "inherit" });
    // A terminal's Ctrl-C reaches both by itself: passed on too, it would cut short what the command does at the first.
    process.on("SIGINT", () => process.stdin.isTTY || child.kill("SIGINT"));
    for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
    child.on("error", (e) => {
      console.error(`alto: ${e.message}`);
      process.exitCode = 1;
    });
    child.on("exit", (code, signal) => process.exit(code ?? 128 + (constants.signals[signal] ?? 0)));
  };
}
start();
