#!/usr/bin/env node
// Publishes a build of one of the static store apps (apps/codestorage,
// apps/files, apps/harvest, apps/lightbox, apps/markdown) to its public feed,
// public/apps/<app>/, which the dashboard Worker serves at
// https://appos.assistant-ui.workers.dev/apps/<app>/updates.json.
// The DID document next to it (did.json) makes the app
// did:web:appos.assistant-ui.workers.dev:apps:<app> and lists that feed,
// so /a/<DID>/… links find the app on devices that don't have it.
//
//   pnpm codestorage:publish      the next build, version 0.0.<build>
//   pnpm files:publish
//   pnpm harvest:publish
//   pnpm lightbox:publish
//   pnpm markdown:publish
//
// Signed with ~/.config/appos/keys/appos-<app>.pem (also the nomOS secret
// APPOS_<APP>_KEY), or --key <file>. Commit and push; CI deploys it.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const APPS = { codestorage: "CodeStorage", files: "Files", harvest: "Harvest", lightbox: "Lightbox", markdown: "Markdown" };

const [name, ...args] = process.argv.slice(2);
if (!Object.hasOwn(APPS, name ?? "")) {
  console.error(`app-publish: name the app (${Object.keys(APPS).join(", ")}).`);
  process.exit(1);
}
const ENV = `APPOS_${name.toUpperCase()}`;

const repo = resolve(import.meta.dirname, "..");
const app = join(repo, "apps", name);
const FEED_DIR = join(repo, "public/apps", name);

const flag = (flagName) => {
  const i = args.indexOf(flagName);
  return i >= 0 ? args[i + 1] : undefined;
};
const key = resolve(flag("--key") ?? join(homedir(), `.config/appos/keys/appos-${name}.pem`));
const out = resolve(flag("--out") ?? FEED_DIR);
if (!existsSync(key)) {
  console.error(`${name}:publish: no key at ${key} (the nomOS secret ${ENV}_KEY holds it).`);
  process.exit(1);
}

function highestBuild() {
  const file = join(out, "updates.json");
  if (!existsSync(file)) return 0;
  return (JSON.parse(readFileSync(file, "utf8")).versions ?? []).reduce((m, v) => (Number.isInteger(v?.build) && v.build > m ? v.build : m), 0);
}

const build = highestBuild() + 1;
const version = `0.0.${build}`;
const env = { ...process.env, INIT_CWD: repo, [`${ENV}_VERSION`]: version, [`${ENV}_BUILD`]: String(build) };
const node = (a) => execFileSync(process.execPath, a, { cwd: repo, env, stdio: ["ignore", "inherit", "inherit"] });
node([join(repo, "node_modules/vite/bin/vite.js"), "build", "--config", join(app, "vite.config.ts"), "--logLevel", "warn"]);
node([join(repo, "scripts/appos.mjs"), "publish", app, "--key", key, "--out", out, "--feed", "updates.json", "--no-build"]);
// A stable name for install links.
copyFileSync(join(out, `${name}-${version}-${build}.swbn`), join(out, `${name}.swbn`));
console.log(`\n${APPS[name]} ${version} → ${out}\nInstall: https://appos.assistant-ui.workers.dev/?install=/apps/${name}/${name}.swbn`);
