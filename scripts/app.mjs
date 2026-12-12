#!/usr/bin/env node
// pnpm app dev <name> [args]      the app's dev server: its own package.json's dev script where it has one (Riff),
//                                 else Vite on apps/<name>/vite.config.ts. Args go to it (--port 5199).
// pnpm app publish <name> [args]  a release: scripts/<name>-publish.mjs where the app has its own (Docs, Riff), else
//                                 scripts/app-publish.mjs <name>. Args go to it (pnpm app publish docs --minor).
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
if (!apps.includes(name ?? "")) die(`name the app: ${apps.join(", ")}.`);

const app = join(repo, "apps", name);
let run;
if (command === "dev") {
  const own = existsSync(join(app, "package.json")) && JSON.parse(readFileSync(join(app, "package.json"), "utf8")).scripts?.dev;
  run = own ? ["pnpm", ["-C", app, "dev", ...args]] : [process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "-c", join(app, "vite.config.ts"), ...args]];
} else {
  const own = join(repo, "scripts", `${name}-publish.mjs`);
  run = existsSync(own) ? [process.execPath, [own, ...args]] : [process.execPath, [join(repo, "scripts/app-publish.mjs"), name, ...args]];
}
const { status, signal } = spawnSync(run[0], run[1], { cwd: repo, stdio: "inherit" });
process.exit(status ?? (signal ? 1 : 0));
