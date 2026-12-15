#!/usr/bin/env node
// pnpm host:kit [--out <dir>] [--web-out <dir>]: builds the appOS host kit
// (packages/host-kit/kit.ts) into dist-host/appos-host-kit.js with its types
// (appos-host-kit.d.ts), and the shell's embed host for the browser
// (workers/dashboard/src/lib/embeds.ts, which imports nothing) into dist-host/web/embeds.js with
// its types. --out copies the kit into <dir> as kit.js and kit.d.ts, and
// --web-out the embed host as appos-embeds.js and appos-embeds.d.ts, each
// headed with the commit it came from (how nomOS vendors them).
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
execFileSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "-c", "packages/host-kit/vite.config.ts", "--logLevel", "warn"], {
  cwd: root,
  stdio: "inherit",
});
const js = join(root, "dist-host", "appos-host-kit.js");
const dts = join(root, "dist-host", "appos-host-kit.d.ts");
copyFileSync(join(import.meta.dirname, "appos-host-kit.d.ts"), dts);
console.log(`host-kit: ${js}`);

const web = join(root, "dist-host", "web");
execFileSync(
  process.execPath,
  [join(root, "node_modules/typescript/bin/tsc"), "workers/dashboard/src/lib/embeds.ts", "--ignoreConfig", "--declaration", "--outDir", web, "--target", "es2022", "--module", "esnext", "--lib", "es2022,dom", "--skipLibCheck"],
  { cwd: root, stdio: "inherit" },
);
const webJs = join(web, "embeds.js");
if (/^\s*import\b/m.test(readFileSync(webJs, "utf8"))) throw new Error("workers/dashboard/src/lib/embeds.ts imports something: the embed host ships as one file that imports nothing.");
console.log(`host-kit: ${webJs}`);

let commit = "unknown";
try {
  commit = execFileSync("git", ["-C", root, "rev-parse", "--short=10", "HEAD"], { encoding: "utf8" }).trim();
  if (execFileSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim()) commit += "-dirty";
} catch {
  /* not a checkout */
}
const copy = (flag, what, files) => {
  const at = process.argv.indexOf(flag);
  if (at < 0) return;
  const out = resolve(process.argv[at + 1] ?? "");
  const head = `// Generated: ${what} at ${commit}, \`pnpm host:kit ${flag}\`). Don't edit.\n`;
  for (const [from, to] of files) writeFileSync(join(out, to), head + readFileSync(from, "utf8"));
  console.log(`host-kit: copied to ${out}`);
};
copy("--out", "the appOS host kit (appos packages/host-kit/kit.ts", [
  [js, "kit.js"],
  [dts, "kit.d.ts"],
]);
copy("--web-out", "appOS's embed host (appos workers/dashboard/src/lib/embeds.ts", [
  [webJs, "appos-embeds.js"],
  [join(web, "embeds.d.ts"), "appos-embeds.d.ts"],
]);
