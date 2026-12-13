#!/usr/bin/env node
// What the appOS site serves of the CLI (src/self-update.ts reads it): the package, `appos-cli.tgz`,
// and which release it is, `appos-cli.json` ({ name, version, stamp?, build?, sha256, signature? }), for the site's
// install line and for installed CLIs to update from (src/self-update.ts). The Deploy workflow writes both into a
// folder of its own while the site builds, and copies them into the built site: first the package (no secret near the
// build), then the signature, in a step of its own that runs no installed package (only this file and src/release.ts,
// on node's own crypto).
//   node scripts/site.mjs <out dir>          packs, and signs too when APPOS_CLI_RELEASE_KEY is set
//   node scripts/site.mjs --sign <out dir>   signs what is there: APPOS_CLI_RELEASE_KEY (the key's PEM)
// The release build is APPOS_CLI_BUILD (the commit's time, as the deploy runner and Deploy workflow set it: one per
// release, counting up along main). With no build or no
// key the release is unsigned, and an installed CLI won't update itself to it.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { RELEASE_KEYS, fingerprint, sha256Of, signRelease, verifyRelease, releaseKeyOf } from "../src/release.ts";
import { cliStamp } from "./stamp.mjs";
import { createPrivateKey } from "node:crypto";

const cli = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** What goes in the package beside the compiled src. */
const PACKAGE_FILES = ["bin/appos.js", "plugin", "monitor-plugin", "channel-plugin", ".claude-plugin", "README.md", "LICENSE"];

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

/** The package's bytes and which CLI it is: built in a folder of its own, its package.json without scripts or devDependencies. */
async function pack() {
  const work = mkdtempSync(join(tmpdir(), "appos-cli-pack-"));
  try {
    const dir = join(work, "package");
    execFileSync(join(cli, "node_modules/.bin/tsc"), ["-p", "tsconfig.json", "--outDir", join(dir, "dist")], { cwd: cli, stdio: ["ignore", "inherit", "inherit"] });
    const stamp = cliStamp();
    writeFileSync(join(dir, "dist/stamp.json"), `${JSON.stringify(stamp === undefined ? {} : { stamp })}\n`);
    for (const name of PACKAGE_FILES) cpSync(join(cli, name), join(dir, name), { recursive: true });
    // The developer commands' script (src/dev-tool.ts) as one file, as appOS serves it at /__appos/cli.mjs.
    mkdirSync(join(dir, "dev-tool"), { recursive: true });
    // Imported here, not at the top: it loads vite, and --sign (which holds the release key) must load only node's own
    // modules and src/release.ts.
    const { bundleCli } = await import("../../../scripts/cli-bundle.ts");
    writeFileSync(join(dir, "dev-tool/appos.mjs"), await bundleCli(), { mode: 0o755 });
    const { name, version, description, license, type, bin, files, dependencies, engines, repository } = JSON.parse(readFileSync(join(cli, "package.json"), "utf8"));
    writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name, version, description, license, type, bin, files, dependencies, engines, repository }, null, 2)}\n`);
    return { bytes: tgz(dir), release: { name, version, ...(stamp !== undefined && { stamp }) } };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const buildOf = (env) => {
  const n = Number(env.APPOS_CLI_BUILD);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** Signs the release in `out` with the key's PEM, checking the signature before it is written. */
function sign(out, pem) {
  const file = join(out, "appos-cli.json");
  const release = JSON.parse(readFileSync(file, "utf8"));
  const bytes = readFileSync(join(out, "appos-cli.tgz"));
  if (sha256Of(bytes) !== release.sha256) throw new Error("appos-cli.tgz isn't the package appos-cli.json names.");
  if (release.build === undefined) throw new Error("No release build (APPOS_CLI_BUILD) to sign.");
  const key = createPrivateKey(pem);
  const said = { name: release.name, version: release.version, ...(release.stamp !== undefined && { stamp: release.stamp }), build: release.build };
  const signature = signRelease(bytes, said, key);
  if (!verifyRelease(bytes, said, signature, [releaseKeyOf(key)])) throw new Error("The signature doesn't verify.");
  writeFileSync(file, `${JSON.stringify({ ...release, signature }, null, 2)}\n`);
  return releaseKeyOf(key);
}

const args = process.argv.slice(2);
const signOnly = args[0] === "--sign";
const out = resolve(signOnly ? args[1] ?? "" : args[0] ?? "");
if (!(signOnly ? args[1] : args[0])) {
  console.error("Usage: node scripts/site.mjs [--sign] <out dir>");
  process.exit(2);
}
const pem = process.env.APPOS_CLI_RELEASE_KEY?.trim();
if (signOnly) {
  if (!pem) {
    console.log("APPOS_CLI_RELEASE_KEY isn't set: the release stays unsigned.");
    process.exit(0);
  }
  const key = sign(out, pem);
  console.log(`Signed ${out}/appos-cli.json with the release key ${key} (fingerprint ${fingerprint(key)}).`);
  // A key the CLIs don't pin signs a release none of them takes: said on the run, which still deploys.
  if (!RELEASE_KEYS.includes(key)) console.log(`::warning::The release key ${key} isn't pinned in packages/appos-cli/src/release.ts: installed CLIs won't update to this release.`);
} else {
  const { bytes, release } = await pack();
  mkdirSync(out, { recursive: true });
  const build = buildOf(process.env);
  writeFileSync(join(out, "appos-cli.tgz"), bytes);
  writeFileSync(join(out, "appos-cli.json"), `${JSON.stringify({ ...release, ...(build !== undefined && { build }), sha256: sha256Of(bytes) }, null, 2)}\n`);
  console.log(`Packed appos-cli ${release.version}${release.stamp ? ` (stamp ${release.stamp})` : ""}${build ? `, release build ${build}` : ""} into ${out}.`);
  if (pem && build !== undefined) sign(out, pem);
  if (!existsSync(join(out, "appos-cli.tgz"))) process.exit(1);
}
