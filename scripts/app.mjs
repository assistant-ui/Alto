#!/usr/bin/env node
// pnpm app dev <name> [args]      the app's dev server: its own package.json's dev script where it has one (Riff),
//                                 else Vite on apps/<name>/vite.config.ts. Args go to it (--port 5199).
// pnpm app publish <name> [args]  a release: apps/<name>/publish.mjs where the app has its own (Riff), else
//                                 scripts/app-publish.mjs <name>. Args go to it (pnpm app publish riff --minor).
// pnpm app publish --changed      a release of every app whose build differs from the App Store's newest (--if-changed;
//                                 Riff's --release too), one after another; an app the Store has no build of is left.
//                                 Exits 1 when any failed, after trying the rest. --check only lists them; --skip <a,b>
//                                 leaves those apps out (Code, where its workbench isn't built: apps/code/README.md).
//
// pnpm app:new makes an app and pnpm app:stub opens its pages as an agent; they are their own scripts.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const [command, name, ...args] = process.argv.slice(2);
const apps = readdirSync(join(repo, "apps")).filter((dir) => existsSync(join(repo, "apps", dir, "vite.config.ts")));

function die(message) {
  console.error(`app: ${message}`);
  process.exit(1);
}

if (command !== "dev" && command !== "publish") die("pnpm app dev <name> or pnpm app publish <name> (new apps: pnpm app:new <name>).");

/** How `pnpm app publish <name> …` runs: the app's own publish.mjs (Riff), else scripts/app-publish.mjs. */
const publishRun = (name, args) => {
  const own = join(repo, "apps", name, "publish.mjs");
  return existsSync(own) ? [process.execPath, [own, ...args]] : [process.execPath, [join(repo, "scripts/app-publish.mjs"), name, ...args]];
};

if (command === "publish" && name === "--changed") {
  const skip = (args.includes("--skip") ? args[args.indexOf("--skip") + 1] ?? "" : "").split(",");
  // The apps the App Store can hold: each with a DID in its manifest.json.
  const store = apps.filter((dir) => {
    if (skip.includes(dir)) return false;
    try {
      return !!JSON.parse(readFileSync(join(repo, "apps", dir, "manifest.json"), "utf8")).appos?.did;
    } catch {
      return false;
    }
  });
  const failed = [];
  for (const dir of store) {
    const own = existsSync(join(repo, "apps", dir, "publish.mjs"));
    const [cmd, argv] = publishRun(dir, [...(own ? ["--release"] : []), args.includes("--check") ? "--check" : "--if-changed"]);
    const { status, signal } = spawnSync(cmd, argv, { cwd: repo, stdio: "inherit" });
    if (status !== 0) failed.push(`${dir} (${signal ?? `exit ${status}`})`);
  }
  if (failed.length) die(`publish --changed failed for ${failed.join(", ")}.`);
  process.exit(0);
}
if (!apps.includes(name ?? "")) die(`name the app: ${apps.join(", ")}.`);

const app = join(repo, "apps", name);
let run;
if (command === "dev") {
  const own = existsSync(join(app, "package.json")) && JSON.parse(readFileSync(join(app, "package.json"), "utf8")).scripts?.dev;
  run = own ? ["pnpm", ["-C", app, "dev", ...args]] : [process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "-c", join(app, "vite.config.ts"), ...args]];
} else {
  run = publishRun(name, args);
}
const { status, signal } = spawnSync(run[0], run[1], { cwd: repo, stdio: "inherit" });
process.exit(status ?? (signal ? 1 : 0));
