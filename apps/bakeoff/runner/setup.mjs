// A run's base's setup (shared/runs.ts RunBase.setup: `npm install`), in the run's folder at /work, after its base's files
// and before the agent starts. runner.ts runs it in a container of the run's own, behind the run's firewall, as `node`
// with no capabilities, under root's 5-minute timer (setupScript), as base.sh runs. argv[1] is JSON: { commands, ignored }:
// the commands, or null for those the base's own bakeoff.json names ({ "setup": [...] }), if it has one; and what the
// runner never keeps (ignored.ts).
//
// Each command runs in bash in /work, one after another, stopping at the first that fails. What they change in the
// repository's tracked files goes into its first commit (the base's), so the run's files show none of it as the
// agent's; what git ignores stays out of it: the base's own .gitignore files, and IGNORED besides, as collect.mjs leaves
// them out. It
// prints one JSON line: { ran: [{ command, exit, ms }], tail? }, tail the end of the failed command's output.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

let { commands, ignored: IGNORED } = JSON.parse(process.argv[1]);
if (commands === null) {
  try {
    const declared = existsSync("bakeoff.json") ? JSON.parse(readFileSync("bakeoff.json", "utf8")).setup : undefined;
    commands = Array.isArray(declared) ? declared.filter((c) => typeof c === "string" && c.trim()).slice(0, 10) : [];
  } catch {
    commands = [];
  }
}
const ran = [];
let tail;
for (const command of commands) {
  const start = Date.now();
  const r = spawnSync("bash", ["-c", command], { cwd: "/work", encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
  const exit = r.status ?? (r.signal ? 128 : 1);
  ran.push({ command, exit, ms: Date.now() - start });
  if (exit !== 0) {
    tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-20).join("\n").slice(-4000);
    break;
  }
}
if (ran.length && !tail) {
  const excludes = "/tmp/bakeoff-setup-ignore";
  writeFileSync(excludes, `${IGNORED.join("\n")}\n`);
  const git = (args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", `core.excludesFile=${excludes}`, ...args], { cwd: "/work", encoding: "utf8" });
  git(["add", "-A"]);
  if (git(["status", "--porcelain"]).trim()) git(["-c", "user.name=Bakeoff runner", "-c", "user.email=runner@bakeoff.invalid", "commit", "-q", "--amend", "--no-edit", "--no-verify", "--no-gpg-sign"]);
}
process.stdout.write(`${JSON.stringify({ ran, ...(tail !== undefined && { tail }) })}\n`);
