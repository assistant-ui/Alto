// docs/api-surface/ is generated from the published packages' declarations
// (appos-host's committed dist/types). After changing an export, its JSDoc or
// scripts/api-surface/notes, run `pnpm api-surface`.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));

test("docs/api-surface is current (pnpm api-surface)", () => {
  const run = spawnSync(process.execPath, ["scripts/api-surface/api-surface.mjs", "--check"], { cwd: root, encoding: "utf8" });
  expect(run.status, run.stdout + run.stderr).toBe(0);
}, 60_000);
