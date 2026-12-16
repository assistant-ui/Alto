#!/usr/bin/env node
// Publishes a build of an app built with apps/static-app.vite.ts (every app whose vite.config.ts calls staticApp()) to
// the App Store: it builds the app, has Mint sign it (apps/mint/cli/sign-client.ts: the key Mint holds for the app, which
// its DID document lists beside this machine's) and uploads it with Mint's upload proof (scripts/app-store.mjs). It is live once the upload answers: the
// dashboard Worker lists it in https://appos.assistant-ui.workers.dev/apps/<app>/updates.json, the feed every
// installed copy checks, and serves it at /apps/<app>/<app>.wbn (and .swbn, its address before). Nothing to commit.
// The DID document in workers/dashboard/public/apps/<app>/did.json makes the app did:web:appos.assistant-ui.workers.dev:apps:<app> and
// lists that feed, so /a/<DID>/… links find the app on devices that don't have it. Riff keeps the did:key in its manifest.json.
//
//   pnpm app publish <app>          the next build, version 0.0.<build>, one above the newest the cloud holds
//                                   (scripts/app.mjs runs this)
//   pnpm app publish <app> --first  the app's first release, build 1: refused without it when the cloud has none
//   pnpm app publish <app> --if-changed
//                                   only when the build differs from the App Store's newest: it builds the app as that
//                                   build (its version and build number) and asks the cloud whether it holds a build
//                                   with the packed .wbn's hash, so a commit that changes nothing in the app releases nothing.
//                                   An app the cloud has no build of isn't released (its first release is --first).
//   pnpm app publish <app> --check  only says whether it differs (exit 0 either way), releasing nothing
//
// An app with a command-line tool names it in its manifest (`appos.cli`: ["<command>"]): its apps/<app>/cli/vite.config.ts builds it to cli/dist/<command>.mjs, one file that runs on Node, which
// goes into the build at /<command>.mjs; the dashboard serves the newest build's at <feed>/<command>.mjs, where
// appos.cliLine's one line fetches it.
//
//   pnpm app publish <app> --local-key
//                                   signs on this machine instead, with ~/.config/appos/keys/<owner>-<app>.pem, named
//                                   for the DID (below), or --key <file>. Also what happens, with a warning, when Mint
//                                   can't be reached; a refusal from Mint (not signed in: mint login) stops the publish.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { changedSinceNewest, releasedBuild, upload } from "./app-store.mjs";
import { MintRefused, MintUnreachable, signWithMint } from "../apps/mint/cli/sign-client.ts";
import { isSwbn } from "../workers/dashboard/src/lib/swbn/integrity.ts";
import { SignedOut } from "../packages/appos-cli/src/auth.ts";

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
const manifest = JSON.parse(readFileSync(join(app, "manifest.json"), "utf8"));
const title = manifest.name;
const clis = manifest.appos?.cli ?? [];
if (!Array.isArray(clis) || clis.some((c) => typeof c !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(c))) {
  console.error(`app publish ${name}: appos.cli lists commands by name (["${name}"]).`);
  process.exit(1);
}
const did = manifest.appos?.did;

const flag = (flagName) => {
  const i = args.indexOf(flagName);
  return i >= 0 ? args[i + 1] : undefined;
};
// A key is named for whose DID it signs as: appos-<app> for did:web:appos.assistant-ui.workers.dev:apps:<app> (and a
// did:key), simonfarshid-<app> for did:web:simonfarshid.com:apps:<app>; its nomOS secret is APPOS_<APP>_KEY or
// APPOS_SIMONFARSHID_<APP>_KEY.
const owner = /^did:web:([a-z0-9-]+)\./.exec(did ?? "")?.[1] ?? "appos";
const key = resolve(flag("--key") ?? join(homedir(), `.config/appos/keys/${owner}-${name}.pem`));
const keySecret = owner === "appos" ? `${ENV}_KEY` : `APPOS_${owner.toUpperCase()}_${name.toUpperCase()}_KEY`;
const noKey = `app publish ${name}: no key at ${key} (the nomOS secret ${keySecret} holds it).`;

/** Builds the app into its dist/ as `version` and `build`; returns a runner of node with the env it built with. */
function buildAs(version, build) {
  const env = { ...process.env, INIT_CWD: repo, [`${ENV}_VERSION`]: version, [`${ENV}_BUILD`]: String(build) };
  const node = (a) => execFileSync(process.execPath, a, { cwd: repo, env, stdio: ["ignore", "inherit", "inherit"] });
  node([join(repo, "node_modules/vite/bin/vite.js"), "build", "--config", join(app, "vite.config.ts"), "--logLevel", "warn"]);
  // The app's CLI, in the build: the dashboard serves the newest build's beside the DID document.
  if (clis.length) {
    node([join(repo, "node_modules/vite/bin/vite.js"), "build", "--config", join(app, "cli/vite.config.ts"), "--logLevel", "warn"]);
    for (const command of clis) {
      const built = join(app, "cli/dist", `${command}.mjs`);
      if (!existsSync(built)) throw new Error(`${built} isn't there: apps/${name}/cli/vite.config.ts builds appos.cli's ${command}.`);
      copyFileSync(built, join(app, "dist", `${command}.mjs`));
    }
  }
  return node;
}

const localKey = args.includes("--local-key") || args.includes("--key");
if (args.includes("--check") && localKey && !existsSync(key)) console.error(noKey);
if (args.includes("--if-changed") || args.includes("--check")) {
  if (!(await changedSinceNewest(did, app, title, buildAs)) || args.includes("--check")) process.exit(0);
}

if (localKey && !existsSync(key)) {
  console.error(noKey);
  process.exit(1);
}

const build = (await releasedBuild(did, args.includes("--first"))).build + 1;
const version = `0.0.${build}`;
const out = mkdtempSync(join(tmpdir(), `app-publish-${name}-`));
let by = "Mint";
/** Why the automatic release left this app, if it did. */
let skipped;
try {
  const node = buildAs(version, build);
  /** Signs on this machine with the key file, and uploads with its proof. */
  const local = async () => {
    node([join(repo, "scripts/appos.mjs"), "publish", app, "--key", key, "--out", out, "--feed", "updates.json", "--no-build"]);
    // The signed file is named for the manifest's name ("PR Summaries" → pr-summaries-…): the feed says which.
    const written = JSON.parse(readFileSync(join(out, "updates.json"), "utf8")).versions.find((v) => v.build === build).src;
    await upload(did, join(out, written), key);
  };
  if (localKey) {
    by = "this machine's key";
    await local();
  } else {
    // The same .wbn `appos publish` would sign (and --if-changed compares): packed here, signed by Mint.
    node([join(repo, "scripts/appos.mjs"), "pack", app, "--no-build", "--out", join(out, "app.wbn")]);
    let signed;
    try {
      signed = await signWithMint(readFileSync(join(out, "app.wbn")));
    } catch (e) {
      if (e instanceof SignedOut) throw new Error(`app publish ${name}: not signed in to appOS for Mint. Run: node apps/mint/cli/mint.ts login (or publish with --local-key).`);
      // The automatic release (--changed runs --if-changed) leaves an app whose key Mint doesn't hold (Draw: its key is
      // Simon's; Riff and PR Summaries: did:keys kept on one Mac): it is published by hand, --local-key.
      if (e instanceof MintRefused && e.code === "not-held" && args.includes("--if-changed")) {
        skipped = `app publish ${name}: skipped: ${e.message} Publish it by hand (pnpm app publish ${name} --local-key, with its key).`;
      } else if (!(e instanceof MintUnreachable)) {
        throw new Error(`app publish ${name}: Mint refused to sign it: ${e instanceof Error ? e.message : String(e)} (--local-key signs with this machine's key).`);
      } else {
        if (!existsSync(key)) throw new Error(`${e.message} ${noKey}`);
        console.warn(`app publish ${name}: ${e.message} Signing with this machine's key instead (${key}).`);
        by = "this machine's key (Mint unreachable)";
      }
    }
    if (skipped) {
      // Nothing to upload.
    } else if (signed) {
      if (signed.did !== did) throw new Error(`app publish ${name}: Mint signed it as ${signed.did}, not ${did}.`);
      const file = join(out, `${name}.${isSwbn(signed.swbn) ? "swbn" : "wbn"}`);
      writeFileSync(file, signed.swbn);
      await upload(did, file, { proof: signed.proof });
    } else await local();
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (skipped) {
  console.log(skipped);
  process.exit(0);
}
console.log(`\n${title} ${version} is live in the App Store, signed by ${by}.\nInstall: https://appos.assistant-ui.workers.dev/?install=/apps/${name}/${name}.wbn`);
for (const command of clis) console.log(`CLI: https://appos.assistant-ui.workers.dev/apps/${name}/${command}.mjs`);
