// An example's Agent run tab: the agent run that built it, converted from the agent's own session files to a trajectory
// by @assistant-ui/trajectory's converters (as Bakeoff and Tracelake read traces), and written beside the example's
// README as trajectory.json, the format's in-memory document (TrajectoryDocument), which the gallery draws as a chat
// (gallery/transcript.tsx). The run is a Bakeoff run as `alto bakeoff get` gives it with its trace
// (`alto bakeoff get --id <n> --include '["trace"]' --json > run.json`): its agent (Claude Code, Antigravity) and its
// session files by their paths in the agent's store.
// The gallery is public, so email addresses in it (npm's maintainers, a git author) are written as <email>.
//
//   node scripts/trajectory.ts <run.json> <example folder, relative to examples/: 01-packing/01-hello>
import { converters, traceFiles } from "@assistant-ui/trajectory/convert";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/** Bakeoff's agents, by the converter that reads each one's files (apps/bakeoff's TRACE_CONVERTER). */
const CONVERTER: Record<string, string> = { "claude-code": "claude-code", antigravity: "antigravity-cli" };

const [file, folder] = process.argv.slice(2);
if (!file || !folder) {
  console.error("Usage: node scripts/trajectory.ts <run.json, from alto bakeoff get --include '[\"trace\"]' --json> <example folder>");
  process.exit(1);
}
let run = JSON.parse(readFileSync(file, "utf8"));
// The CLI's --json is the MCP answer, the run in its text.
if (run.content?.[0]?.text) run = JSON.parse(run.content[0].text);
const agent: string = run.run?.agent;
const converter = converters[CONVERTER[agent] ?? ""];
if (!converter || !Array.isArray(run.trace)) {
  console.error(`${file}: not a Bakeoff run with its trace, by an agent @assistant-ui/trajectory reads (${agent ?? "none"})`);
  process.exit(1);
}
const document = converter.convert(traceFiles(run.trace));
const out = resolve(import.meta.dirname, "../examples", folder, "trajectory.json");
const EMAIL = /[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi;
writeFileSync(out, `${JSON.stringify(document, null, 2).replace(EMAIL, "<email>")}\n`);
console.log(`Wrote ${out}: ${document.trajectories.reduce((n, t) => n + t.steps.length, 0)} steps.`);
