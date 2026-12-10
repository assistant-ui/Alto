import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEV_COMMANDS, devTool, runDevTool } from "./dev-tool.js";

test("the developer commands run appOS's script: the enclosing checkout's, else the shipped copy, with the arguments as given", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "appos-dev-tool-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "appos");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  mkdirSync(join(repo, "apps/x"), { recursive: true });
  writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "appos" }));
  const out = join(root, "args.json");
  writeFileSync(join(repo, "scripts/appos.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2))); process.exit(3);`);
  const shipped = join(root, "shipped.mjs");
  writeFileSync(shipped, "");
  // Inside the checkout, anywhere below its root: its own script.
  assert.equal(devTool(join(repo, "apps/x"), shipped), join(repo, "scripts/appos.mjs"));
  // Another project with a scripts/appos.mjs isn't appOS's checkout: the shipped copy.
  const other = join(root, "other");
  mkdirSync(join(other, "scripts"), { recursive: true });
  writeFileSync(join(other, "package.json"), JSON.stringify({ name: "mine" }));
  writeFileSync(join(other, "scripts/appos.mjs"), "");
  assert.equal(devTool(other, shipped), shipped);
  assert.equal(devTool(other, join(root, "none.mjs")), undefined);
  // It runs as node <script> <command> <args>, and its exit code is the command's.
  assert.equal(await runDevTool(["dev", "apps/x", "--no-open"], { err: () => {} }, join(repo, "scripts/appos.mjs")), 3);
  const { readFileSync } = await import("node:fs");
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), ["dev", "apps/x", "--no-open"]);
  const errs: string[] = [];
  assert.equal(await runDevTool(["push", "."], { err: (t) => void errs.push(t) }, null), 1);
  assert.match(errs[0]!, /no developer tool/);
  assert.ok(["push", "dev", "publish", "git-setup", "git-credential"].every((c) => DEV_COMMANDS.has(c)));
});
