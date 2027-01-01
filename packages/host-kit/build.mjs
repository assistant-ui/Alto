#!/usr/bin/env node
// pnpm host:kit [--out <dir>]: builds the Alto host kit
// (packages/host-kit/kit.ts) into dist-host/alto-host-kit.js with its types
// (alto-host-kit.d.ts). --out copies the kit into <dir> as kit.js and kit.d.ts,
// each headed with the commit it came from (for a host that keeps a copy).
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
execFileSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "-c", "packages/host-kit/vite.config.ts", "--logLevel", "warn"], {
  cwd: root,
  stdio: "inherit",
});
// A doc comment right before another has lost what it describes: something was put in between.
const types = readFileSync(join(import.meta.dirname, "alto-host-kit.d.ts"), "utf8");
const lost = /\*\/[ \t]*\n[ \t]*\/\*\*/.exec(types);
if (lost) throw new Error(`packages/host-kit/alto-host-kit.d.ts:${types.slice(0, lost.index).split("\n").length}: a doc comment stands right before another, apart from what it describes.`);
// Each "Kit N" there and in kit.ts says what came with version N: a host reads KIT_VERSION to know it has that.
const kit = readFileSync(join(import.meta.dirname, "kit.ts"), "utf8");
const version = Number(/^export const KIT_VERSION = (\d+);$/m.exec(kit)?.[1]);
const said = Math.max(...[...`${kit}\n${types}`.matchAll(/\bKit (\d+)\b/g)].map((m) => Number(m[1])));
if (!(version >= said)) throw new Error(`packages/host-kit: a comment says Kit ${said}, but kit.ts KIT_VERSION is ${version}.`);
const js = join(root, "dist-host", "alto-host-kit.js");
const dts = join(root, "dist-host", "alto-host-kit.d.ts");
copyFileSync(join(import.meta.dirname, "alto-host-kit.d.ts"), dts);
console.log(`host-kit: ${js}`);

let commit = "unknown";
try {
  commit = execFileSync("git", ["-C", root, "rev-parse", "--short=10", "HEAD"], { encoding: "utf8" }).trim();
  if (execFileSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim()) commit += "-dirty";
} catch {
  /* not a checkout */
}
const at = process.argv.indexOf("--out");
if (at >= 0) {
  const out = resolve(process.argv[at + 1] ?? "");
  const head = `// Generated: the Alto host kit (alto packages/host-kit/kit.ts at ${commit}, \`pnpm host:kit --out\`). Don't edit.\n`;
  for (const [from, to] of [[js, "kit.js"], [dts, "kit.d.ts"]]) writeFileSync(join(out, to), head + readFileSync(from, "utf8"));
  console.log(`host-kit: copied to ${out}`);
}
