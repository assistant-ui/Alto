#!/usr/bin/env node
// Publishes a build of the Files app (apps/files) to its public feed,
// public/apps/files/, which the dashboard Worker serves at
// https://appos.assistant-ui.workers.dev/apps/files/updates.json. The DID
// document next to it (did.json) makes the app
// did:web:appos.assistant-ui.workers.dev:apps:files and lists that feed,
// so /a/<DID>/… links find the app on devices that don't have it.
//
//   pnpm files:publish            the next build, version 0.0.<build>
//
// Signed with ~/.config/appos/keys/appos-files.pem (also the nomOS secret
// APPOS_FILES_KEY), or --key <file>. Commit and push; CI deploys it.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const app = join(repo, "apps/files");
const FEED_DIR = join(repo, "public/apps/files");

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const key = resolve(flag("--key") ?? join(homedir(), ".config/appos/keys/appos-files.pem"));
const out = resolve(flag("--out") ?? FEED_DIR);
if (!existsSync(key)) {
  console.error(`files:publish: no key at ${key} (the nomOS secret APPOS_FILES_KEY holds it).`);
  process.exit(1);
}

function highestBuild() {
  const file = join(out, "updates.json");
  if (!existsSync(file)) return 0;
  return (JSON.parse(readFileSync(file, "utf8")).versions ?? []).reduce((m, v) => (Number.isInteger(v?.build) && v.build > m ? v.build : m), 0);
}

const build = highestBuild() + 1;
const version = `0.0.${build}`;
const env = { ...process.env, INIT_CWD: repo, APPOS_FILES_VERSION: version, APPOS_FILES_BUILD: String(build) };
const node = (a) => execFileSync(process.execPath, a, { cwd: repo, env, stdio: ["ignore", "inherit", "inherit"] });
node([join(repo, "node_modules/vite/bin/vite.js"), "build", "--config", join(app, "vite.config.ts"), "--logLevel", "warn"]);
node([join(repo, "scripts/appos.mjs"), "publish", app, "--key", key, "--out", out, "--feed", "updates.json", "--no-build"]);
// A stable name for install links.
copyFileSync(join(out, `files-${version}-${build}.swbn`), join(out, "files.swbn"));
console.log(`\nFiles ${version} → ${out}\nInstall: https://appos.assistant-ui.workers.dev/?install=/apps/files/files.swbn`);
