#!/usr/bin/env node
// pnpm host:kit [--out <dir>] [--web-out <dir>]: builds the Alto host kit
// (packages/host-kit/kit.ts) into dist-host/alto-host-kit.js with its types
// (alto-host-kit.d.ts), and the browser modules for embeds and screens into
// dist-host/web/. --out copies the kit into <dir> as kit.js and kit.d.ts, and
// --web-out the browser modules as alto-embeds.js and alto-screens.js with types, each
// headed with the commit it came from (how nomOS vendors them).
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild-wasm";

const root = resolve(import.meta.dirname, "../..");
execFileSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "-c", "packages/host-kit/vite.config.ts", "--logLevel", "warn"], {
  cwd: root,
  stdio: "inherit",
});
// A doc comment right before another has lost what it describes: something was put in between.
const types = readFileSync(join(import.meta.dirname, "alto-host-kit.d.ts"), "utf8");
const lost = /\*\/[ \t]*\n[ \t]*\/\*\*/.exec(types);
if (lost) throw new Error(`packages/host-kit/alto-host-kit.d.ts:${types.slice(0, lost.index).split("\n").length}: a doc comment stands right before another, apart from what it describes.`);
const js = join(root, "dist-host", "alto-host-kit.js");
const dts = join(root, "dist-host", "alto-host-kit.d.ts");
copyFileSync(join(import.meta.dirname, "alto-host-kit.d.ts"), dts);
console.log(`host-kit: ${js}`);

const web = join(root, "dist-host", "web");
const sandbox = "workers/dashboard/src/runtime/sandbox";
const declarations = join(root, "dist-host", "types");
const modules = ["embeds", "screens"];
const entries = modules.map(name => join(sandbox, name + ".ts"));
execFileSync(
  process.execPath,
  [join(root, "node_modules/typescript/bin/tsc"), ...entries, "--ignoreConfig", "--declaration", "--emitDeclarationOnly", "--allowImportingTsExtensions",
    "--rootDir", root, "--outDir", declarations, "--target", "es2022", "--module", "esnext", "--lib", "es2022,dom,dom.iterable", "--skipLibCheck"],
  { cwd: root, stdio: "inherit" },
);
// Bundle separately so a shell that only shows embeds never has to load screens.
const { metafile } = await build({ absWorkingDir: root, entryPoints: entries, outdir: web, bundle: true, format: "esm", target: "es2022", metafile: true });
for (const [file, output] of Object.entries(metafile.outputs)) {
  if (output.imports.length) throw new Error(`${file} must import nothing.`);
  console.log(`host-kit: ${file}`);
}
for (const name of modules) copyFileSync(join(declarations, sandbox, name + ".d.ts"), join(web, name + ".d.ts"));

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
  for (const [from, to] of files) {
    const source = readFileSync(from, "utf8");
    writeFileSync(join(out, to), head + (to === "alto-screens.d.ts" ? source.replaceAll('"./embeds"', '"./alto-embeds.js"') : source));
  }
  console.log(`host-kit: copied to ${out}`);
};
copy("--out", "the Alto host kit (alto packages/host-kit/kit.ts", [
  [js, "kit.js"],
  [dts, "kit.d.ts"],
]);
copy("--web-out", `Alto's embed host (alto ${sandbox}`, modules.flatMap(name =>
  ["js", "d.ts"].map(ext => [join(web, name + "." + ext), `alto-${name}.${ext}`])));
