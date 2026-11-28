#!/usr/bin/env node
// Runs the CLI's tests (dist/**/*.test.js, built by `pnpm test` first). The Board module's tests that run a board on
// this machine need the Board's engine, from a Board checkout named in APPOS_BOARD_APP (src/dev/board-app.ts): without
// it they are left out, and this says how many. They run with APPOS_DORMANT=1, the Board CLI's rule that a session is
// dormant until it joins, and APPOS_REPLAY=0, a stream that keeps no lines for a restart (replay.ts), which they were
// written for; appos's own tests (appos-*.test.js) run without them.
//   node scripts/test.mjs [<file filter>]
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const cli = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(cli, "dist");
const filter = process.argv[2];

const tests = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name.endsWith(".test.js") && (!filter || path.includes(filter))) tests.push(path);
  }
};
walk(dist);

/** A test that starts a board here (the dev server) or reads the board app's own source. */
const needsBoard = (file) => /dev\/server\.js|dev\/board-app\.js/.test(readFileSync(file, "utf8"));
const haveBoard = !!process.env.APPOS_BOARD_APP;
const run = tests.filter((file) => haveBoard || !needsBoard(file));
const left = tests.length - run.length;

const own = run.filter((file) => relative(dist, file).startsWith("appos-"));
const module = run.filter((file) => !own.includes(file));
let failed = false;
for (const [files, env] of [
  [own, {}],
  [module, { APPOS_DORMANT: "1", APPOS_REPLAY: "0" }],
]) {
  if (!files.length) continue;
  const result = spawnSync(process.execPath, ["--test", "--test-timeout=60000", ...files], { stdio: "inherit", env: { ...process.env, ...env } });
  if (result.status !== 0) failed = true;
}
if (left) console.log(`\n${left} of ${tests.length} test files start a board here and were left out: name a Board checkout's apps/board in APPOS_BOARD_APP to run them.`);
process.exit(failed ? 1 : 0);
