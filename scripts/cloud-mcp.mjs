#!/usr/bin/env node
// Calls an app's MCP tools by hand on the local cloud stack, as an agent signed in to one new file of it:
//
//   pnpm cloud:mcp <app> <tool> [<json args>] [<tool> [<json args>]]...
//   pnpm cloud:mcp harvest post '{"text":"An idea","card":"AUI-1"}' list '{"status":"new"}'
//
// <app> is a folder in apps/ with a LiveWorker (apps/harvest, apps/codestorage). The calls go in order to the same
// file. It runs tests/cloud/try-mcp.spec.ts in the cloud suite's api project, which starts the stack (or reuses the
// one APPOS_TEST_PORT_BASE pins) and prints the file's /mcp address, a bearer token for it and each answer.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const [app, ...rest] = process.argv.slice(2);
const usage = "usage: pnpm cloud:mcp <app> <tool> [<json args>] [<tool> [<json args>]]...";
if (!app || !rest.length || app.startsWith("-")) {
  console.error(usage);
  process.exit(2);
}
const calls = [];
for (let i = 0; i < rest.length; i++) {
  const call = { tool: rest[i] };
  if (rest[i + 1]?.trimStart().startsWith("{")) {
    try {
      call.args = JSON.parse(rest[++i]);
    } catch (e) {
      console.error(`${call.tool}'s arguments aren't JSON: ${e.message}\n${usage}`);
      process.exit(2);
    }
  }
  calls.push(call);
}

const repo = resolve(import.meta.dirname, "..");
const run = spawnSync("pnpm", ["exec", "playwright", "test", "-c", "playwright.cloud.config.ts", "tests/cloud/try-mcp.spec.ts", "--project=api", "--reporter=line", "--retries=0"], {
  cwd: repo,
  stdio: "inherit",
  env: { ...process.env, APPOS_TRY_MCP: JSON.stringify({ app, calls }) },
});
process.exit(run.status ?? 1);
