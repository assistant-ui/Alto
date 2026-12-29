#!/usr/bin/env node
// Copies what the TraceHub app (apps/tracehub) runs of TraceHub itself (assistant-ui/tracehub) into
// apps/tracehub/upstream, at one commit of TraceHub's main, each file with the commit in its first line: the trace
// format and its parser (src/protocol), the redaction (src/redact/redact.ts), the Worker's trace storage
// (tracehub/src/storage). The app host stores and redacts traces with TraceHub's own code; its page draws them with
// @assistant-ui/trajectory (its fromTracehub and transcript), not TraceHub's pages. Change them in TraceHub, then run this.
//
//   pnpm tracehub:sync [<TraceHub commit>]     (TRACEHUB_REPO: a TraceHub checkout, default ~/code/tracehub)
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { copiedSources } from "../../scripts/build/copied-sources.mjs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const FILES = [
  "src/protocol/context.ts",
  "src/protocol/harness.ts",
  "src/protocol/pages.ts",
  "src/protocol/sessionRef.ts",
  "src/protocol/trace.ts",
  "src/protocol/trailers.ts",
  "src/redact/redact.ts",
  "tracehub/src/storage/bucket.ts",
  "tracehub/src/storage/keys.ts",
  "tracehub/src/storage/traces.ts",
];

const repo = process.env.TRACEHUB_REPO ?? join(homedir(), "code/tracehub");
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "buffer", maxBuffer: 64 << 20 });
if (!process.argv[2]) git("fetch", "-q", "origin", "main");
const commit = git("rev-parse", "--verify", `${process.argv[2] ?? "origin/main"}^{commit}`).toString().trim();
const out = resolve(import.meta.dirname, "upstream");

const sources = new Map();
for (const file of FILES) {
  const text = git("show", `${commit}:${file}`).toString();
  sources.set(file, `// A copy of assistant-ui/tracehub ${file} at ${commit}: change it there, then pnpm tracehub:sync.\n${text}`);
}
const copies = copiedSources(sources);
rmSync(out, { recursive: true, force: true });
for (const [file, text] of copies) {
  const to = join(out, file);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, text);
}
console.log(`TraceHub's protocol, redaction and storage copied from ${commit.slice(0, 12)}`);
