#!/usr/bin/env node
// Publishes a build of Riff (apps/riff).
//
//   pnpm app publish riff --release  a release: signed here and uploaded to the App Store
//                                    (scripts/app-store.mjs), live once it answers; the
//                                    dashboard Worker serves it at
//                                    https://appos.assistant-ui.workers.dev/apps/riff/,
//                                    to App Store members only (workers/dashboard/store.ts). Its
//                                    manifest's update feed is that folder's
//                                    updates.json, where the page and its sign-in
//                                    are (builds 0.0.7 to this one name app-os,
//                                    which the shell reads from its own address:
//                                    workers/dashboard/src/lib/updates.ts updateLocation), and its dev
//                                    channel the local feed.
//   pnpm app publish riff            a dev build to the local feed. Nothing public:
//                                    ~/.appos/docs-feed/riff, which `pnpm feed:serve`
//                                    (the Mac mini's feed server on 127.0.0.1:10061,
//                                    tailnet :10061) serves at
//                                    https://mac-mini.taile68139.ts.net:10061/riff/updates.json.
//   pnpm app publish riff --watch    republishes a dev build on every change in apps/riff
//   pnpm app publish riff --release --if-changed
//                                    a release only when the build differs from the App Store's newest, and
//                                    --release --check only says whether it does (scripts/app-publish.mjs has both)
//
// Every build gets the next build number above the App Store's and the local feed's, version 0.0.<build>.
// Signed with ~/.config/appos/keys/riff.pem (its did:key is the app's DID,
// in apps/riff/manifest.json), or --key <file>.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, watch } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { changedSinceNewest, releasedBuild, upload } from "../../scripts/app-store.mjs";

const repo = resolve(import.meta.dirname, "../..");
const app = join(repo, "apps/riff");
const FEED_DIR = join(homedir(), ".appos/docs-feed/riff");
const FEED_URL = "https://mac-mini.taile68139.ts.net:10061/riff/updates.json";
const DID = JSON.parse(readFileSync(join(app, "manifest.json"), "utf8")).appos.did;
const RELEASE_URL = "https://appos.assistant-ui.workers.dev/apps/riff/updates.json";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const release = args.includes("--release");
if (release && (args.includes("--watch") || flag("--out"))) {
  console.error("app publish riff: --watch and --out are for dev builds");
  process.exit(1);
}
const compare = args.includes("--if-changed") || args.includes("--check");
if (compare && !release) {
  console.error("app publish riff: --if-changed and --check are for --release");
  process.exit(1);
}
const key = resolve(flag("--key") ?? join(homedir(), ".config/appos/keys/riff.pem"));
const out = release ? mkdtempSync(join(tmpdir(), "riff-publish-")) : resolve(flag("--out") ?? FEED_DIR);
const feedUrl = release ? RELEASE_URL : FEED_URL;
if (!existsSync(key)) {
  console.error(`app publish riff: no key at ${key}. Make one with: pnpm appos keygen ${key}`);
  process.exit(1);
}

async function highestBuild() {
  let max = (await releasedBuild(DID)).build;
  for (const dir of new Set([out, FEED_DIR])) {
    const file = join(dir, "updates.json");
    if (!existsSync(file)) continue;
    for (const v of JSON.parse(readFileSync(file, "utf8")).versions ?? []) if (Number.isInteger(v?.build) && v.build > max) max = v.build;
  }
  return max;
}

/** Builds Riff into its dist/ as `version` and `build`. */
function buildAs(version, build) {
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
  return node;
}

async function publishOnce() {
  if (compare && (!(await changedSinceNewest(DID, app, "Riff", buildAs)) || args.includes("--check"))) {
    return rmSync(out, { recursive: true, force: true });
  }
  const build = (await highestBuild()) + 1;
  const version = `0.0.${build}`;
  const node = buildAs(version, build);
  node([join(repo, "scripts/appos.mjs"), "publish", app, "--key", key, "--out", out, "--feed", "updates.json", "--no-build", ...(release ? [] : ["--keep", "2"])]);
  const file = join(out, `riff-${version}-${build}.swbn`);
  if (release) {
    try {
      await upload(DID, file, key);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
    console.log(`\nRiff ${version} (build ${build}) is live in the App Store.`);
  } else {
    // A stable name for install links and dropping on appOS.
    copyFileSync(file, join(out, "riff.swbn"));
    console.log(`\nRiff ${version} (build ${build}) → ${out}`);
  }
  console.log(`Install: https://appos.assistant-ui.workers.dev/?install=${feedUrl.replace("updates.json", "riff.swbn")}`);
}

await publishOnce();
if (args.includes("--watch")) {
  let timer;
  watch(app, { recursive: true }, (_e, file) => {
    if (!file || file.startsWith("dist") || file.startsWith("node_modules")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      publishOnce().catch((e) => console.error(String(e)));
    }, 400);
  });
}
