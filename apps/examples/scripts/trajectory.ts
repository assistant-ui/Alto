// An example's Trajectory tab: the agent run that built it, converted from the agent's own session log to ATIF v2.0
// by appOS's converter (packages/atif, as Bakeoff and Tracelake read traces), and written beside the example's README
// as trajectory.atif.json, the draft's in-memory document (AtifTrajectoriesDocument), which the gallery draws with
// atif-ui. Claude Code's log is the session's <session id>.jsonl (Bakeoff keeps a run's as trace-<session id>.jsonl).
// The gallery is public, so email addresses in it (npm's maintainers, a git author) are written as <email>.
//
//   node scripts/trajectory.ts <session log .jsonl> <example folder, relative to examples/: 01-packing/01-hello>
import { claudeCode } from "atif";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const [log, folder] = process.argv.slice(2);
if (!log || !folder) {
  console.error("Usage: node scripts/trajectory.ts <session log .jsonl> <example folder>");
  process.exit(1);
}
const session = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(basename(log))?.[1];
if (!session) {
  console.error(`${log}: not a Claude Code session log, named for its session id (<uuid>.jsonl)`);
  process.exit(1);
}
// The converter reads a session's files by their paths under ~/.claude/projects: <project>/<session id>.jsonl.
const document = claudeCode.convert(new Map([[`run/${session}.jsonl`, readFileSync(log, "utf8")]]));
const out = resolve(import.meta.dirname, "../examples", folder, "trajectory.atif.json");
const EMAIL = /[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi;
writeFileSync(out, `${JSON.stringify(document, null, 2).replace(EMAIL, "<email>")}\n`);
console.log(`Wrote ${out}: ${document.trajectories.reduce((n, t) => n + t.steps.length, 0)} steps.`);
