#!/usr/bin/env node
// Publishes a build of Riff (apps/riff).
//
//   pnpm riff:publish --release  a release for the App Store: signed into
//                                public/apps/riff/ (the dashboard Worker serves
//                                it at https://appos.assistant-ui.workers.dev/apps/riff/,
//                                to assistant-ui accounts only,
//                                dashboard/store.ts). Commit it and push to
//                                main. Its manifest's update feed is that folder's
//                                updates.json, and its dev channel the local feed.
//   pnpm riff:publish            a dev build to the local feed. Nothing public:
//                                ~/.appos/docs-feed/riff, which `pnpm docs:serve`
//                                (the Mac mini's feed server on 127.0.0.1:10061,
//                                tailnet :10061) serves at
//                                https://mac-mini.taile68139.ts.net:10061/riff/updates.json.
//   pnpm riff:publish --watch    republishes a dev build on every change in apps/riff
//
// Every build gets the next build number across both feeds, version 0.0.<build>.
// Signed with ~/.config/appos/keys/riff.pem (its did:key is the app's DID,
// in apps/riff/manifest.json), or --key <file>.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, watch } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const app = join(repo, "apps/riff");
const FEED_DIR = join(homedir(), ".appos/docs-feed/riff");
const FEED_URL = "https://mac-mini.taile68139.ts.net:10061/riff/updates.json";
const RELEASE_DIR = join(repo, "public/apps/riff");
const RELEASE_URL = "https://appos.assistant-ui.workers.dev/apps/riff/updates.json";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const release = args.includes("--release");
if (release && args.includes("--watch")) {
  console.error("riff:publish: --watch is for dev builds");
  process.exit(1);
}
const key = resolve(flag("--key") ?? join(homedir(), ".config/appos/keys/riff.pem"));
const out = resolve(flag("--out") ?? (release ? RELEASE_DIR : FEED_DIR));
const feedUrl = release ? RELEASE_URL : FEED_URL;
if (!existsSync(key)) {
  console.error(`riff:publish: no key at ${key}. Make one with: pnpm appos keygen ${key}`);
  process.exit(1);
}

function highestBuild() {
  let max = 0;
  for (const dir of new Set([out, FEED_DIR, RELEASE_DIR])) {
    const file = join(dir, "updates.json");
    if (!existsSync(file)) continue;
    for (const v of JSON.parse(readFileSync(file, "utf8")).versions ?? []) if (Number.isInteger(v?.build) && v.build > max) max = v.build;
  }
  return max;
}

function publishOnce() {
  const build = highestBuild() + 1;
  const version = `0.0.${build}`;
  const env = {
    ...process.env,
    INIT_CWD: repo,
    RIFF_VERSION: version,
    RIFF_BUILD: String(build),
    RIFF_UPDATE: feedUrl,
    ...(release ? { RIFF_DEV_FEED: FEED_URL } : {}),
  };
  const node = (a) => execFileSync(process.execPath, a, { cwd: repo, env, stdio: ["ignore", "inherit", "inherit"] });
  node([join(app, "node_modules/vite/bin/vite.js"), "build", "--config", join(app, "vite.config.ts"), "--logLevel", "warn"]);
  node([join(repo, "scripts/appos.mjs"), "publish", app, "--key", key, "--out", out, "--feed", "updates.json", "--no-build"]);
  // A stable name for install links and dropping on appOS.
  copyFileSync(join(out, `riff-${version}-${build}.swbn`), join(out, "riff.swbn"));
  console.log(`\nRiff ${version} (build ${build}) → ${out}\nInstall: https://appos.assistant-ui.workers.dev/?install=${feedUrl.replace("updates.json", "riff.swbn")}`);
  if (release) console.log("Commit public/apps/riff and push to main; CI deploys it.");
}

publishOnce();
if (args.includes("--watch")) {
  let timer;
  watch(app, { recursive: true }, (_e, file) => {
    if (!file || file.startsWith("dist") || file.startsWith("node_modules")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        publishOnce();
      } catch (e) {
        console.error(String(e));
      }
    }, 400);
  });
}
