// appos-host's dist/ is committed, because sites install the package from git
// (packages/appos-host/vite.config.ts). It must be what `pnpm host:build`
// writes today; after a change to it or the src/lib it bundles, run that.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, expect, test } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const pkg = join(root, "packages/appos-host");
const out = mkdtempSync(join(tmpdir(), "appos-host-dist-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));

function files(dir: string): Record<string, string> {
  const all: Record<string, string> = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    all[relative(dir, path)] = readFileSync(path, "utf8");
  }
  return all;
}

test("packages/appos-host/dist is current (pnpm host:build)", async () => {
  await build({ configFile: join(pkg, "vite.config.ts"), build: { outDir: out } });
  const tsc = spawnSync(
    join(root, "node_modules/.bin/tsc"),
    ["-p", join(pkg, "tsconfig.build.json"), "--outDir", join(out, "types")],
    { encoding: "utf8" },
  );
  expect(tsc.status, tsc.stdout + tsc.stderr).toBe(0);
  expect(files(join(pkg, "dist"))).toEqual(files(out));
}, 60_000);
