// Runs a test command with a TMPDIR of its own, which must be empty when it ends: whatever a test left there fails
// the run, by name ("left in TMPDIR: appos-git-abc123"), and is removed. Tests that left a folder per run filled this
// Mac's TMPDIR with a million entries, and each readdir of it took seconds (AUI-781). A folder of its own, not a count
// of the shared TMPDIR before and after: other runs write there at the same time. Its name is short: tests put
// sockets under it, and macOS caps a socket's path at 104 bytes.
//
// This file is the guard's one source. assistant-ui/board, harness-sdk and tracehub run copies of it, each at
// scripts/own-tmpdir.mjs, whose first line names the appOS commit they were copied from. A copy that was edited there
// refuses to run. After a change here lands, copy it into each of them with --copy-to and push it there.
//
//   node scripts/own-tmpdir.mjs <command> [args…]
//   node scripts/own-tmpdir.mjs --copy-to <checkout>…   (copies this file, as appOS's origin/main has it)
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The caches tools keep in TMPDIR under one name, meant to last from run to run: in the run's TMPDIR they are links to
 * the shared TMPDIR's: Node's compile cache (vite and tsc turn it on), Playwright's, jiti's and tsx's transforms, and
 * wrangler's update check.
 */
const CACHES = ["node-compile-cache", `playwright-transform-cache-${process.geteuid()}`, "jiti", `tsx-${process.geteuid()}`, "update-check"];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const self = readFileSync(import.meta.filename, "utf8");
const copied = /^\/\/ A copy of assistant-ui\/appOS scripts\/own-tmpdir\.mjs at \w+ \(sha256 (\w+)\)/.exec(self);
if (copied && sha256(self.slice(self.indexOf("\n") + 1)) !== copied[1]) {
  console.error(`${import.meta.filename} was edited here: change assistant-ui/appOS scripts/own-tmpdir.mjs, then copy it here with its --copy-to.`);
  process.exit(1);
}

if (process.argv[2] === "--copy-to") {
  if (copied) {
    console.error("This is a copy: run --copy-to in an appOS checkout.");
    process.exit(1);
  }
  const git = (...args) => execFileSync("git", ["-C", import.meta.dirname, ...args], { encoding: "utf8" });
  git("fetch", "-q", "origin", "main");
  const commit = git("rev-parse", "origin/main").trim();
  const text = git("show", `${commit}:scripts/own-tmpdir.mjs`);
  const header = `// A copy of assistant-ui/appOS scripts/own-tmpdir.mjs at ${commit} (sha256 ${sha256(text)}): change it there, then copy it here with its --copy-to.\n`;
  for (const checkout of process.argv.slice(3)) {
    writeFileSync(join(checkout, "scripts/own-tmpdir.mjs"), header + text);
    console.log(`${checkout}: scripts/own-tmpdir.mjs is appOS ${commit.slice(0, 12)}'s`);
  }
  process.exit(0);
}

const [command, ...args] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "ot-"));
for (const name of CACHES) {
  mkdirSync(join(tmpdir(), name), { recursive: true });
  symlinkSync(join(tmpdir(), name), join(dir, name));
}
const child = spawn(command, args, { stdio: "inherit", env: { ...process.env, TMPDIR: dir } });
// A run stopped by Ctrl-C, a timeout's SIGTERM or a closed terminal passes the signal on, and its folder goes once the
// tests have stopped.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", (error) => console.error(error.message));
child.on("close", (code) => {
  // pulse-*: PulseAudio's runtime folder, which the browsers' audio makes in TMPDIR on Linux when XDG_RUNTIME_DIR isn't
  // set (the CI container), not a test's.
  const left = readdirSync(dir)
    .filter((name) => !CACHES.includes(name) && !name.startsWith("pulse-"))
    .sort();
  // Processes the tests started may still be writing in it: the removal retries.
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  if (left.length) console.error(`\n${command} left ${left.length} in its TMPDIR, which a test must remove:\n${left.map((f) => `  left in TMPDIR: ${f}`).join("\n")}`);
  process.exitCode = code === 0 && !left.length ? 0 : code > 0 ? code : 1;
});
