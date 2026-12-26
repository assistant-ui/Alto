#!/usr/bin/env node
// What the Alto site serves of the CLI (src/self-update.ts reads it): the package, `alto-cli.tgz`,
// and which release it is, `alto-cli.json` ({ name, version, stamp?, build?, sha256, signature? }), for the site's
// install line and for installed CLIs to update from (src/self-update.ts). And the same CLI under the package's name
// before the Alto rename, `appos-cli.tgz` and `appos-cli.json`: CLIs before 0.1.5 take only a package of that name,
// and update to it, then to alto-cli. The deploy (scripts/deploy.mjs) writes both into a
// folder of its own while the site builds, and copies them into the built site: first the package (no secret near the
// build), then the signature, in a step of its own that runs no installed package (only this file and src/release.ts,
// on node's own crypto).
//   node scripts/site.mjs <out dir>          packs
//   node scripts/site.mjs --unsigned <out dir>   names the releases there that need a signature: all but one a pinned
//                                            key signed already (the live release, kept)
//   node scripts/site.mjs --sign <out dir>   signs those: ALTO_CLI_RELEASE_KEY (the key's PEM)
// The release build is ALTO_CLI_BUILD (the commit's time, as scripts/deploy.mjs sets it: one per
// release, counting up along main). With no build or no
// key the release is unsigned, and an installed CLI won't update itself to it.
//
// A release is new only when the CLI is. Both packages share one stamp: alto-cli's live one (ALTO_CLI_LIVE_URL, the live
// site's alto-cli.json) when alto-cli packed at it is byte for byte the live one, else the commit's time. Each package
// keeps its live release whole (its stamp, build and signature; appos-cli's from appos-cli.json beside it) only when it
// packs byte for byte the same at that stamp, so installed CLIs see nothing to update and the site's files don't change.
// Otherwise, or when its live release can't be read, it's a new release at that stamp, its build the commit's time.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { RELEASE_KEYS, fingerprint, pinned, sha256Of, signRelease, verifyRelease, releaseKeyOf } from "../src/release.ts";
import { cliStamp } from "./stamp.mjs";
import { createPrivateKey } from "node:crypto";

const cli = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** What goes in the package beside the compiled src. */
const PACKAGE_FILES = ["bin", "plugin", "channel-plugin", "antigravity-plugin", ".claude-plugin", ".agents", "README.md", "LICENSE"];

/**
 * The folder as npm pack writes it, without starting npm: each file under package/, 0755 when executable and 0644
 * otherwise, owner 0 and npm's fixed time (1985-10-26), gzipped. The folder holds only what the package ships.
 */
function tgz(dir) {
  const blocks = [];
  const field = (h, at, len, value) => h.write(value, at, len, "latin1");
  const octal = (n, len) => `${n.toString(8).padStart(len - 1, "0")}\0`;
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split("\\").join("/"))
    .sort();
  for (const path of files) {
    const data = readFileSync(join(dir, path));
    const name = `package/${path}`;
    // Installed CLIs read only this plain name (src/self-update.ts fileIn): no prefix, pax or long-name entries.
    if (Buffer.byteLength(name) > 100) throw new Error(`${name}: longer than a tar name holds`);
    const h = Buffer.alloc(512);
    field(h, 0, 100, name);
    field(h, 100, 8, octal(statSync(join(dir, path)).mode & 0o111 ? 0o755 : 0o644, 8));
    field(h, 108, 8, octal(0, 8));
    field(h, 116, 8, octal(0, 8));
    field(h, 124, 12, octal(data.length, 12));
    field(h, 136, 12, octal(Date.UTC(1985, 9, 26, 8, 15) / 1000, 12));
    field(h, 148, 8, " ".repeat(8));
    field(h, 156, 1, "0");
    field(h, 257, 8, "ustar\x0000");
    let sum = 0;
    for (const b of h) sum += b;
    field(h, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks), { level: 9 });
}

/**
 * Every relative import in the package's own scripts (bin/, the compiled dist/, the plugins') names a file the package
 * ships: a CLI whose bin imports a file left out of PACKAGE_FILES dies on its first line, and so can't update itself
 * (0.1.0 shipped bin/alto.js without the bin/failure-log.js it imports). Throws, naming each one, so the deploy fails.
 */
function importsResolve(dir) {
  const missing = [];
  const scripts = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(m?js|cjs)$/.test(e.name));
  for (const e of scripts) {
    const file = join(e.parentPath, e.name);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s*)["'](\.\.?\/[^"']+)["']/gm)) {
      const target = resolve(dirname(file), m[1]);
      if (relative(dir, target).startsWith("..") || !statSync(target, { throwIfNoEntry: false })?.isFile()) missing.push(`${relative(dir, file)} imports ${m[1]}`);
    }
  }
  if (missing.length) throw new Error(`The package doesn't ship what its scripts import (add it to PACKAGE_FILES):\n  ${missing.join("\n  ")}`);
}

/**
 * Every plugin and marketplace an agent installs from this folder (a plugin.json or marketplace.json in it, wherever)
 * is in the package. Throws, naming each one that isn't.
 */
function pluginsShip(dir) {
  const files = readdirSync(cli, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== "node_modules" && e.name !== "dist")
    .flatMap((e) => readdirSync(join(cli, e.name), { recursive: true }).map((f) => join(e.name, f)))
    .filter((f) => /^(plugin|marketplace)\.json$/.test(basename(f)));
  const missing = files.filter((f) => !statSync(join(dir, f), { throwIfNoEntry: false })?.isFile());
  if (missing.length) throw new Error(`The package doesn't ship these plugins (add their folders to PACKAGE_FILES):\n  ${missing.join("\n  ")}`);
}

/** The one-file CLI runs with nothing beside it, and says its version. Throws when it doesn't. */
function runsAlone(text, version) {
  const alone = mkdtempSync(join(tmpdir(), "alto-cli-one-file-"));
  try {
    const file = join(alone, "alto.mjs");
    writeFileSync(file, text);
    const said = execFileSync(process.execPath, [file, "--version"], { cwd: alone, encoding: "utf8", env: { PATH: process.env.PATH, HOME: alone } }).trim();
    if (said !== version) throw new Error(`The one-file CLI (scripts/cli-bundle.ts) says it is ${JSON.stringify(said)}, not ${version}.`);
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}

/**
 * Each package's bytes and which CLI it is, by its file name in `out` (alto-cli, and appos-cli: the same CLI under the
 * package's name before the Alto rename): built in a folder of its own, its package.json without scripts or devDependencies.
 */
async function pack() {
  // A key pasted wrong would leave every CLI of this release without it: the deploy fails instead.
  pinned(...RELEASE_KEYS);
  const work = mkdtempSync(join(tmpdir(), "alto-cli-pack-"));
  try {
    const dir = join(work, "package");
    execFileSync(join(cli, "node_modules/.bin/tsc"), ["-p", "tsconfig.json", "--outDir", join(dir, "dist")], { cwd: cli, stdio: ["ignore", "inherit", "inherit"] });
    for (const name of PACKAGE_FILES) cpSync(join(cli, name), join(dir, name), { recursive: true });
    importsResolve(dir);
    pluginsShip(dir);
    // The whole CLI as one file, as Alto's dev server serves it at /__alto/cli.mjs: the install's developer commands run
    // from it (src/dev-tool.ts), and git credential helpers that alto git-setup set up before name it.
    mkdirSync(join(dir, "dev-tool"), { recursive: true });
    // Imported here, not at the top: it loads vite, and --sign (which holds the release key) must load only node's own
    // modules and src/release.ts.
    const { bundleCli } = await import("../../../scripts/cli-bundle.ts");
    const oneFile = await bundleCli();
    writeFileSync(join(dir, "dev-tool/alto.mjs"), oneFile, { mode: 0o755 });
    const { name: _, version, description, license, type, bin, dependencies, engines, repository } = JSON.parse(readFileSync(join(cli, "package.json"), "utf8"));
    runsAlone(oneFile, version);
    const files = [["alto-cli", "alto-cli"], ["appos-cli", "appos-cli"]];
    const packed = (name, stamp) => {
      writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name, version, description, license, type, bin, dependencies, engines, repository }, null, 2)}\n`);
      writeFileSync(join(dir, "dist/stamp.json"), `${JSON.stringify(stamp === undefined ? {} : { stamp })}\n`);
      return tgz(dir);
    };
    const lives = Object.fromEntries(await Promise.all(files.map(async ([file]) => [file, await liveRelease(file)])));
    // One stamp for both: alto-cli's live one when its package packs the same at it, else this commit's. Each package
    // keeps its live release only when it packs the same at that stamp; otherwise it is a new release at that stamp. So
    // appos-cli is never stamped newer than alto-cli (an install under it would then refuse the move to alto-cli).
    const same = (file, name, live) => live && live.name === name && live.version === version && Number.isInteger(live.stamp) && sha256Of(packed(name, live.stamp)) === live.sha256;
    const stamp = same("alto-cli", "alto-cli", lives["alto-cli"]) ? lives["alto-cli"].stamp : cliStamp();
    const out = {};
    for (const [file, name] of files) {
      const live = lives[file];
      const bytes = packed(name, stamp);
      out[file] = live?.stamp === stamp && same(file, name, live) ? { bytes, release: live, same: true } : { bytes, release: { name, version, ...(stamp !== undefined && { stamp }) } };
    }
    return out;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * The live site's release of `file` (alto-cli.json, or appos-cli.json beside it), or undefined when there's none to read.
 * ALTO_CLI_LIVE, when set, is what the deploy runner knows of both ({ "alto-cli": …, "appos-cli": … }): it packs a new
 * release twice and compares, and for some seconds after a deploy the site still answers with the release before.
 */
async function liveRelease(file) {
  if (process.env.ALTO_CLI_LIVE) return JSON.parse(process.env.ALTO_CLI_LIVE)[file];
  const live = process.env.ALTO_CLI_LIVE_URL;
  if (!live) return undefined;
  const url = file === "alto-cli" ? live : new URL(`${file}.json`, live).href;
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    return res.ok ? await res.json() : undefined;
  } catch {
    return undefined;
  }
}

const buildOf = (env) => {
  const n = Number(env.ALTO_CLI_BUILD);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

const NAMES = ["alto-cli", "appos-cli"];
const read = (out, name) => {
  const release = JSON.parse(readFileSync(join(out, `${name}.json`), "utf8"));
  const bytes = readFileSync(join(out, `${name}.tgz`));
  const said = { name: release.name, version: release.version, ...(release.stamp !== undefined && { stamp: release.stamp }), build: release.build };
  return { release, bytes, said };
};
/** The releases in `out` that no pinned key signed: a live release kept as it is (pack) is signed already. */
const unsigned = (out) =>
  NAMES.filter((name) => {
    const { release, bytes, said } = read(out, name);
    return sha256Of(bytes) !== release.sha256 || !verifyRelease(bytes, said, release.signature);
  });

/** Signs the release `name` (alto-cli or appos-cli) in `out` with the key's PEM, checking the signature before it is written. */
function sign(out, pem, name) {
  const { release, bytes, said } = read(out, name);
  if (sha256Of(bytes) !== release.sha256) throw new Error(`${name}.tgz isn't the package ${name}.json names.`);
  if (release.build === undefined) throw new Error("No release build (ALTO_CLI_BUILD) to sign.");
  const key = createPrivateKey(pem);
  const signature = signRelease(bytes, said, key);
  if (!verifyRelease(bytes, said, signature, [releaseKeyOf(key)])) throw new Error("The signature doesn't verify.");
  writeFileSync(join(out, `${name}.json`), `${JSON.stringify({ ...release, signature }, null, 2)}\n`);
  return releaseKeyOf(key);
}

const args = process.argv.slice(2);
const mode = args[0]?.startsWith("--") ? args.shift() : undefined;
const out = resolve(args[0] ?? "");
if (!args[0] || ![undefined, "--sign", "--unsigned"].includes(mode)) {
  console.error("Usage: node scripts/site.mjs [--unsigned | --sign] <out dir>");
  process.exit(2);
}
const pem = process.env.ALTO_CLI_RELEASE_KEY?.trim();
if (mode === "--unsigned") {
  console.log(`unsigned: ${unsigned(out).join(" ")}`);
} else if (mode === "--sign") {
  if (!pem) {
    console.log("ALTO_CLI_RELEASE_KEY isn't set: the release stays unsigned.");
    process.exit(0);
  }
  let key;
  for (const name of unsigned(out)) {
    key = sign(out, pem, name);
    console.log(`Signed ${out}/${name}.json with the release key ${key} (fingerprint ${fingerprint(key)}).`);
  }
  // A key the CLIs don't pin signs a release none of them takes: said on the run, which still deploys.
  if (key && !RELEASE_KEYS.includes(key)) console.log(`::warning::The release key ${key} isn't pinned in packages/cli/src/release.ts: installed CLIs won't update to this release.`);
} else {
  mkdirSync(out, { recursive: true });
  for (const [file, { bytes, release, same }] of Object.entries(await pack())) {
    writeFileSync(join(out, `${file}.tgz`), bytes);
    if (same) {
      writeFileSync(join(out, `${file}.json`), `${JSON.stringify(release, null, 2)}\n`);
      console.log(`${release.name} ${release.version} is unchanged: the live release (stamp ${release.stamp}, build ${release.build}) stays, into ${out}.`);
    } else {
      const build = buildOf(process.env);
      writeFileSync(join(out, `${file}.json`), `${JSON.stringify({ ...release, ...(build !== undefined && { build }), sha256: sha256Of(bytes) }, null, 2)}\n`);
      console.log(`Packed ${release.name} ${release.version}${release.stamp ? ` (stamp ${release.stamp})` : ""}${build ? `, release build ${build}` : ""} into ${out}.`);
    }
  }
}
