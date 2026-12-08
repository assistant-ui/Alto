// The appOS CLI keeps itself current from the appOS site (self-update.ts): the site serves /appos-cli.json and the
// package, and an npm global install of the CLI installs a newer one at most once an hour, in the background. Never an
// older one, never from another origin, never another package, never one without a release signature that verifies by
// a key pinned in release.ts (the tests sign with a key of their own and pass it as the one trusted), and with no key
// pinned (a CLI from before the release key), never one at all. A checkout's CLI doesn't update itself.
// scripts/site.mjs writes what the site serves.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { after, test } from "node:test";
import { RELEASE_DOMAIN, RELEASE_KEYS, fingerprint, releaseKeyOf, releaseMessage, sha256Of, signRelease, verifyRelease } from "./release.js";
import { PACKAGE, autoUpdate, fromSite, installLine, newsLine, offerOf, onDisk, packageOf, selfUpdate, siteOf, type Cli } from "./self-update.js";
import { CLI_DIR, installOf, updateCommand } from "./update.js";

const scratch = mkdtempSync(join(tmpdir(), "appos-self-update-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const temp = (name: string) => mkdtempSync(join(scratch, `${name}-`));
const useConfig = (dir = temp("config")) => ((process.env.APPOS_CONFIG_DIR = dir), dir);
const SITE = "https://appos.example";

const { privateKey: RELEASE } = generateKeyPairSync("ed25519");
const KEYS = [releaseKeyOf(RELEASE)];
const signed = (cli: Cli, tgz: Uint8Array, build: number, key = RELEASE, name = PACKAGE) =>
  signRelease(tgz, { name, version: cli.version, ...(cli.stamp !== undefined && { stamp: cli.stamp }), build }, key);

/** A .tgz of these files under package/, as npm packs one (ustar). */
function tgzOf(files: Record<string, string>): Uint8Array {
  const blocks: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(`package/${name}`, 0, 100);
    header.write("0000644\0", 100);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("0", 156);
    header.write("ustar\u000000", 257);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}
const cliTgz = (cli: Cli, name = PACKAGE) =>
  tgzOf({ "package.json": JSON.stringify({ name, version: cli.version }), "dist/stamp.json": JSON.stringify({ stamp: cli.stamp }), "dist/protocol.js": `export const CLI_CONTRACT = ${cli.contract ?? 1};\n` });

function writeCli(dir: string, cli: Cli) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: PACKAGE, version: cli.version }));
  writeFileSync(join(dir, "dist/stamp.json"), JSON.stringify({ stamp: cli.stamp }));
  writeFileSync(join(dir, "dist/protocol.js"), `export const CLI_CONTRACT = ${cli.contract ?? 1};\n`);
}
/** A CLI as npm's global install has it: `<prefix>/lib/node_modules/appos-cli`. */
function npmInstall(cli: Cli, prefix = temp("prefix")) {
  const dir = join(prefix, "lib/node_modules/appos-cli");
  writeCli(dir, cli);
  return { prefix, dir };
}
function fakeNpm(dir: string) {
  const runs: string[][] = [];
  return {
    runs,
    npm: async (args: string[]) => {
      runs.push(args);
      writeCli(dir, packageOf(readFileSync(args.at(-1)!))!);
    },
  };
}

/** A fetch that answers as the site: `/appos-cli.json` naming `cli` as release `build`, and the package. */
function siteServing(serves: { cli: Cli; tgz?: Uint8Array; build?: number; signature?: string | null; url?: string; name?: string }, site = SITE) {
  const asked: string[] = [];
  const tgz = serves.tgz ?? cliTgz(serves.cli);
  const build = serves.build ?? 7;
  const signature = serves.signature === undefined ? signed(serves.cli, tgz, build) : serves.signature;
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    asked.push(url);
    if (url === `${site}/appos-cli.json`)
      return Response.json({ name: serves.name ?? PACKAGE, ...serves.cli, build, sha256: sha256Of(tgz), ...(signature !== null && { signature }), ...(serves.url && { url: serves.url }) });
    if (url === new URL(serves.url ?? "appos-cli.tgz", `${site}/`).href) return new Response(tgz as BodyInit);
    return new Response("no", { status: 404 });
  };
  return { fetcher, asked };
}

test("a release signature is its own domain: never a Board CLI release's, over the package's bytes or its SHA-256 alike", () => {
  const cli = { version: "0.1.0", stamp: 1_000 };
  const tgz = cliTgz(cli);
  const release = { name: PACKAGE, ...cli, build: 3 };
  assert.equal(JSON.parse(releaseMessage(tgz, release).toString())[0], RELEASE_DOMAIN);
  assert.equal(RELEASE_DOMAIN, "appos-cli-release/1");
  assert.deepEqual(releaseMessage(tgz, release), releaseMessage({ sha256: sha256Of(tgz) }, release));
  const signature = signRelease({ sha256: sha256Of(tgz) }, release, RELEASE);
  assert.equal(verifyRelease(tgz, release, signature, KEYS), true);
  assert.equal(verifyRelease(tgz, { ...release, build: 4 }, signature, KEYS), false);
  assert.equal(verifyRelease(tgz, { ...release, name: "@agentbase/board" }, signature, KEYS), false);
  // The CLI's own keys: the release workflow's, which the tests' key isn't.
  assert.equal(verifyRelease(tgz, release, signature), false);
});

test("the pinned release keys: each an Ed25519 public key in SPKI DER, its fingerprint beside it in release.ts", () => {
  assert.ok(RELEASE_KEYS.length >= 1);
  const source = readFileSync(join(CLI_DIR, "src/release.ts"), "utf8");
  for (const key of RELEASE_KEYS) {
    const pub = createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
    assert.equal(pub.asymmetricKeyType, "ed25519");
    assert.equal(releaseKeyOf(pub), key);
    assert.ok(source.includes(`Fingerprint ${fingerprint(key)}.`), `the fingerprint of ${key}`);
  }
  assert.equal(new Set(RELEASE_KEYS).size, RELEASE_KEYS.length);
});

test("npm's global install of appos-cli updates itself; a checkout's and anything else don't, and each says how to update", () => {
  const { prefix, dir } = npmInstall({ version: "0.1.0" });
  assert.deepEqual(installOf(dir, "darwin"), { kind: "npm", prefix });
  assert.deepEqual(installOf(join(temp("x"), "node_modules/appos-cli"), "darwin"), { kind: "other" });
  assert.equal(installOf(CLI_DIR).kind, "checkout");
  assert.equal(updateCommand(dir), "appos update");
  assert.match(updateCommand(CLI_DIR), /pull && pnpm -C .+ build$/);
  assert.equal(installLine("https://appos.example"), "npm i -g --allow-remote=all 'https://appos.example/appos-cli.tgz'");
  assert.equal(siteOf({}), "https://app-os.assistant-ui.workers.dev");
  assert.equal(siteOf({ APPOS_SITE: "http://127.0.0.1:9/" }), "http://127.0.0.1:9");
});

test("a package only from the site's own origin, over https or on this machine, as a .tgz", async () => {
  assert.equal(fromSite("https://appos.example/appos-cli.tgz", SITE), true);
  assert.equal(fromSite("https://appos.example/x/appos-cli-0.1.1.tgz", SITE), true);
  assert.equal(fromSite("https://evil.example/appos-cli.tgz", SITE), false);
  assert.equal(fromSite("http://appos.example/appos-cli.tgz", "http://appos.example"), false);
  assert.equal(fromSite("http://127.0.0.1:4000/appos-cli.tgz", "http://127.0.0.1:4000"), true);
  assert.equal(fromSite("https://u:p@appos.example/appos-cli.tgz", SITE), false);
  assert.equal(fromSite("https://appos.example/appos-cli.js", SITE), false);
  const offered = await offerOf(SITE, siteServing({ cli: { version: "0.1.1", stamp: 5 } }).fetcher);
  assert.deepEqual(offered && typeof offered === "object" && { ...offered, signature: "…" }, { from: SITE, url: `${SITE}/appos-cli.tgz`, cli: { version: "0.1.1", stamp: 5 }, build: 7, signature: "…" });
  assert.match(String(await offerOf(SITE, siteServing({ cli: { version: "0.1.1" }, url: "https://evil.example/appos-cli.tgz" }).fetcher)), /serves its CLI from https:\/\/evil\.example, not from its own origin/);
  assert.equal(await offerOf(SITE, siteServing({ cli: { version: "0.1.1" }, name: "left-pad" }).fetcher), undefined);
});

test("appos update: the site's newer signed release, checked and installed where this CLI is; the news said once", async () => {
  useConfig();
  const { dir, prefix } = npmInstall({ version: "0.1.0", stamp: 1_000 });
  const { npm, runs } = fakeNpm(dir);
  const next = { version: "0.1.0", stamp: 2_000 };
  const site = siteServing({ cli: next, build: 12 });
  const result = await selfUpdate({ cliDir: dir, fetcher: site.fetcher, npm, keys: KEYS, site: SITE, background: true });
  assert.equal(result.done, "updated");
  assert.equal(result.done === "updated" && result.source, SITE);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0]!.slice(0, 5), ["install", "--global", "--prefix", prefix, "--allow-file=all"]);
  assert.ok(runs[0]!.includes("--ignore-scripts"));
  assert.deepEqual(onDisk(dir), { ...next, contract: 1 });
  assert.match(newsLine()!, /^appos updated to 0\.1\.0 \(.+\)$/);
  assert.equal(newsLine(), undefined, "said once");
  // Again: current, nothing downloaded.
  const again = siteServing({ cli: next, build: 12 });
  assert.equal((await selfUpdate({ cliDir: dir, fetcher: again.fetcher, npm, keys: KEYS, site: SITE })).done, "current");
  assert.equal(again.asked.filter((u) => u.endsWith(".tgz")).length, 0);
});

test("only a signed release installs: none pinned, unsigned, tampered, another key's, an older build or an older CLI are refused, and the CLI stays", async () => {
  useConfig();
  const mine = { version: "0.1.0", stamp: 1_000 };
  const { dir } = npmInstall(mine);
  const { npm, runs } = fakeNpm(dir);
  const next = { version: "0.1.1", stamp: 2_000 };
  const tgz = cliTgz(next);
  const refused = async (fetcher: typeof fetch, why: RegExp, keys: readonly string[] = KEYS) => {
    const result = await selfUpdate({ cliDir: dir, fetcher, npm, keys, site: SITE });
    assert.equal(result.done, "failed");
    assert.equal(result.done === "failed" && result.refused, true);
    assert.match(result.done === "failed" ? result.why : "", why);
  };
  // A CLI with no key pinned (one from before the release key): no release verifies.
  const unpinned = siteServing({ cli: next });
  await refused(unpinned.fetcher, /^no release key is pinned in this CLI yet/, []);
  // This CLI's own keys: a release the tests' key signed isn't one of them.
  await refused(siteServing({ cli: next }).fetcher, /doesn't verify/, RELEASE_KEYS);
  assert.equal(unpinned.asked.filter((u) => u.endsWith(".tgz")).length, 0, "not even downloaded");
  await refused(siteServing({ cli: next, signature: null }).fetcher, /^https:\/\/appos\.example serves it with no release signature/);
  const evil = tgzOf({ "package.json": JSON.stringify({ name: PACKAGE, version: "0.1.1" }), "dist/stamp.json": JSON.stringify({ stamp: 2_000 }), "dist/evil.js": "process.exit(1)\n" });
  await refused(siteServing({ cli: next, tgz: evil, signature: signed(next, tgz, 7) }).fetcher, /doesn't verify/);
  await refused(siteServing({ cli: next, signature: signed(next, tgz, 7, generateKeyPairSync("ed25519").privateKey) }).fetcher, /doesn't verify/);
  // A Board CLI release's signature domain is another: signed as @agentbase/board, it doesn't verify as appos-cli.
  await refused(siteServing({ cli: next, signature: signed(next, tgz, 7, RELEASE, "@agentbase/board") }).fetcher, /doesn't verify/);
  // An older CLI said as it is: current. Said as a newer one: its signature doesn't match.
  assert.equal((await selfUpdate({ cliDir: dir, fetcher: siteServing({ cli: { version: "0.0.9" } }).fetcher, npm, keys: KEYS, site: SITE })).done, "current");
  assert.equal(runs.length, 0, "npm never ran");
  assert.deepEqual(onDisk(dir), { ...mine, contract: 1 });
  // Installed at build 12, a build below it is never taken again, even signed.
  await selfUpdate({ cliDir: dir, fetcher: siteServing({ cli: next, build: 12 }).fetcher, npm, keys: KEYS, site: SITE });
  const later = { version: "0.1.2", stamp: 3_000 };
  await refused(siteServing({ cli: later, build: 11 }).fetcher, /as release build 11, older than build 12/);
});

test("in the background, beside a command: only npm's install, at most once an hour, unless APPOS_AUTO_UPDATE=0", () => {
  useConfig();
  const { dir } = npmInstall({ version: "0.1.0" });
  const started: string[][] = [];
  const spawner = (command: string, args: string[]) => void started.push([command, ...args]);
  assert.equal(autoUpdate({ cliDir: dir, spawner, env: { APPOS_AUTO_UPDATE: "0" } }), false);
  assert.equal(autoUpdate({ cliDir: CLI_DIR, spawner, env: {} }), false, "a checkout");
  assert.equal(autoUpdate({ cliDir: dir, spawner, env: {} }), true);
  assert.equal(autoUpdate({ cliDir: dir, spawner, env: {} }), false, "once an hour");
  assert.deepEqual(started, [[process.execPath, join(dir, "bin/appos.js"), "update", "--background"]]);
});

test("the site's files: scripts/site.mjs packs the CLI and writes its release, signed with APPOS_CLI_RELEASE_KEY when given", { timeout: 120_000 }, () => {
  const out = temp("site");
  const keyFile = join(temp("key"), "release.pem");
  writeFileSync(keyFile, RELEASE.export({ type: "pkcs8", format: "pem" }));
  const script = join(CLI_DIR, "scripts/site.mjs");
  execFileSync(process.execPath, [script, out], { env: { ...process.env, APPOS_CLI_BUILD: "41", APPOS_CLI_RELEASE_KEY: readFileSync(keyFile, "utf8") }, stdio: ["ignore", "ignore", "inherit"] });
  const tgz = readFileSync(join(out, "appos-cli.tgz"));
  const release = JSON.parse(readFileSync(join(out, "appos-cli.json"), "utf8")) as { name: string; version: string; stamp?: number; build: number; sha256: string; signature: string };
  assert.equal(release.name, PACKAGE);
  assert.equal(release.build, 41);
  assert.equal(release.sha256, sha256Of(tgz));
  const pkg = packageOf(tgz)!;
  assert.equal(pkg.name, PACKAGE);
  assert.equal(pkg.version, release.version);
  assert.equal(verifyRelease(tgz, release, release.signature, KEYS), true);
  // Without the key: the same files, unsigned (an installed CLI won't update itself to it).
  const bare = temp("site-bare");
  const env: NodeJS.ProcessEnv = { ...process.env, APPOS_CLI_BUILD: "42" };
  delete env.APPOS_CLI_RELEASE_KEY;
  execFileSync(process.execPath, [script, bare], { env, stdio: ["ignore", "ignore", "inherit"] });
  assert.equal((JSON.parse(readFileSync(join(bare, "appos-cli.json"), "utf8")) as { signature?: string }).signature, undefined);
  // The plugin goes in the package, as Claude Code installs it from there (setup.ts), and no Board-repo script does; the
  // developer commands' script goes in as one file (src/dev-tool.ts).
  const files = execFileSync("tar", ["-tzf", join(out, "appos-cli.tgz")], { encoding: "utf8" }).split("\n");
  for (const file of ["package/bin/appos.js", "package/dist/appos.js", "package/dev-tool/appos.mjs", "package/.claude-plugin/marketplace.json", "package/plugin/hooks/hooks.json", "package/plugin/monitors/monitors.json"]) assert.ok(files.includes(file), file);
  assert.ok(!files.some((f) => f.startsWith("package/scripts/") || f.endsWith(".test.js")), "no scripts or tests");
});
