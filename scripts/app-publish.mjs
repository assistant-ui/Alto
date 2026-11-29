#!/usr/bin/env node
// Publishes a build of an app built with apps/static-app.vite.ts (the baseline app, every app made from it with
// `pnpm app:new`, and Blueprints, CodeStorage, Files, Harvest, Lightbox and Markdown) to its public feed,
// public/apps/<app>/, which the dashboard Worker serves at
// https://appos.assistant-ui.workers.dev/apps/<app>/updates.json.
// The DID document next to it (did.json) makes the app
// did:web:appos.assistant-ui.workers.dev:apps:<app> and lists that feed,
// so /a/<DID>/… links find the app on devices that don't have it.
//
//   pnpm <app>:publish            the next build, version 0.0.<build>:
//   pnpm baseline:publish
//   pnpm blueprints:publish
//   pnpm codestorage:publish
//   pnpm files:publish
//   pnpm harvest:publish
//   pnpm lightbox:publish
//   pnpm markdown:publish
//
// Signed with ~/.config/appos/keys/appos-<app>.pem (also the nomOS secret
// APPOS_<APP>_KEY), or --key <file>. Commit and push; CI deploys it. Refuses
// when origin/main already has this build number or a higher one: rebase first.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
/** The apps it publishes: each folder in apps/ whose Vite config is staticApp's. */
const APPS = readdirSync(join(repo, "apps")).filter((dir) => {
  try {
    return readFileSync(join(repo, "apps", dir, "vite.config.ts"), "utf8").includes("staticApp(");
  } catch {
    return false;
  }
});

const [name, ...args] = process.argv.slice(2);
if (!APPS.includes(name ?? "")) {
  console.error(`app-publish: name the app (${APPS.join(", ")}).`);
  process.exit(1);
}
const ENV = `APPOS_${name.toUpperCase()}`;

const app = join(repo, "apps", name);
const title = JSON.parse(readFileSync(join(app, "manifest.json"), "utf8")).name;
const FEED_DIR = join(repo, "public/apps", name);

const flag = (flagName) => {
  const i = args.indexOf(flagName);
  return i >= 0 ? args[i + 1] : undefined;
};
const key = resolve(flag("--key") ?? join(homedir(), `.config/appos/keys/appos-${name}.pem`));
const out = resolve(flag("--out") ?? FEED_DIR);

const highestIn = (json) => (JSON.parse(json).versions ?? []).reduce((m, v) => (Number.isInteger(v?.build) && v.build > m ? v.build : m), 0);
const file = join(out, "updates.json");
const build = (existsSync(file) ? highestIn(readFileSync(file, "utf8")) : 0) + 1;

// Builds are numbered from this tree's feed, so a branch made before another one published the app would sign a
// second build with the same number. Into the repo's own feed, the newest main's feed has to agree first.
if (out === FEED_DIR) {
  const feed = `public/apps/${name}/updates.json`;
  const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 });
  let main;
  try {
    git("fetch", "--quiet", "origin", "main");
    try {
      main = highestIn(git("show", `origin/main:${feed}`));
    } catch {
      main = 0; // The app's first build: main has no feed for it yet.
    }
  } catch {
    console.warn(`${name}:publish: couldn't fetch origin/main, so build ${build} is numbered from this tree alone.`);
  }
  if (main !== undefined && main >= build) {
    console.error(`${name}:publish: origin/main already has ${title} build ${main}, and this tree would publish build ${build}. Rebase on origin/main first; then this publishes build ${main + 1}.`);
    process.exit(1);
  }
}

if (!existsSync(key)) {
  console.error(`${name}:publish: no key at ${key} (the nomOS secret ${ENV}_KEY holds it).`);
  process.exit(1);
}

const version = `0.0.${build}`;
const env = { ...process.env, INIT_CWD: repo, [`${ENV}_VERSION`]: version, [`${ENV}_BUILD`]: String(build) };
const node = (a) => execFileSync(process.execPath, a, { cwd: repo, env, stdio: ["ignore", "inherit", "inherit"] });
node([join(repo, "node_modules/vite/bin/vite.js"), "build", "--config", join(app, "vite.config.ts"), "--logLevel", "warn"]);
node([join(repo, "scripts/appos.mjs"), "publish", app, "--key", key, "--out", out, "--feed", "updates.json", "--no-build"]);
// A stable name for install links.
copyFileSync(join(out, `${name}-${version}-${build}.swbn`), join(out, `${name}.swbn`));
console.log(`\n${title} ${version} → ${out}\nInstall: https://appos.assistant-ui.workers.dev/?install=/apps/${name}/${name}.swbn`);
