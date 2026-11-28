#!/usr/bin/env node
// Packs the board CLI as its npm package, the one `npm i -g @agentbase/board` installs, without touching this
// checkout's dist (a `board` installed from the checkout keeps running while it packs). The Board's build packs it once
// (apps/board/scripts/build.mjs): the actor serves its bytes at GET /cli.tgz (vite.actor.config.ts,
// apps/board/src/actor/cli.ts), and the page knows their SHA-256, which the Connect an agent dialog's install line checks
// (vite.config.ts, apps/board/src/ui/connect.ts).
// Only what git tracks goes in (bin, plugin, monitor-plugin, channel-plugin and the compiled src): never a file git ignores.
// Signed only for a release (src/release.ts, AUI-465): BOARD_CLI_RELEASE=1 and BOARD_BUILD, as
// apps/board/scripts/publish.mjs builds, from a clean checkout whose HEAD is on GitHub's main, with the key at
// BOARD_CLI_RELEASE_KEY, else ~/.config/appos/keys/board-cli-release.pem. Any other package is unsigned (CI,
// development, a branch), and an installed CLI won't update itself to it.
//   node packages/cli/scripts/pack.mjs <out.tgz>   writes <out.tgz>.sig ({ build, signature }) beside it when signed
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_KEYS, signRelease, verifyRelease } from "../src/release.ts";
import { cliStamp } from "./stamp.mjs";

const cli = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(cli, "../..");
/** Where a release's code is: GitHub's main of this repository, asked for itself, never a local ref. */
export const UPSTREAM = "https://github.com/assistant-ui/board.git";
/** What goes in the package beside the compiled src. */
const PACKAGE_FILES = ["bin", "plugin", "monitor-plugin", "channel-plugin", "README.md", "LICENSE"];

const gitIn = (root) => (...args) => execFileSync("git", ["--no-optional-locks", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

/**
 * Copies `names` (folders and files of packages/cli) into `dest`: only the files git tracks there, so a file git
 * ignores (a local plugin/.mcp.json, say) never goes in. Where there is no git (a source tarball), all of them; never
 * for a release, which has git (releaseCheckout).
 */
export function copyTracked(dest, { root = ROOT, from = cli, names = PACKAGE_FILES } = {}) {
  let tracked;
  try {
    const at = resolve(from).slice(resolve(root).length + 1);
    tracked = gitIn(root)("ls-files", "-z", "--", ...names.map((n) => (at ? `${at}/${n}` : n))).split("\0").filter(Boolean).map((f) => (at ? f.slice(at.length + 1) : f));
  } catch {
    for (const name of names) cpSync(join(from, name), join(dest, name), { recursive: true });
    return;
  }
  for (const file of tracked) {
    mkdirSync(dirname(join(dest, file)), { recursive: true });
    copyFileSync(join(from, file), join(dest, file));
  }
}

/** The package's bytes (a .tgz) and which CLI it is: built into a folder of its own, its package.json without scripts or devDependencies. */
function pack() {
  const work = mkdtempSync(join(tmpdir(), "board-cli-pack-"));
  try {
    const dir = join(work, "package");
    execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.json", "--outDir", join(dir, "dist")], { cwd: cli, stdio: ["ignore", "inherit", "inherit"] });
    const stamp = cliStamp();
    writeFileSync(join(dir, "dist/stamp.json"), `${JSON.stringify(stamp === undefined ? {} : { stamp })}\n`);
    copyTracked(dir);
    const { name, version, description, license, type, bin, files, dependencies, engines, repository } = JSON.parse(readFileSync(join(cli, "package.json"), "utf8"));
    writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name, version, description, license, type, bin, files, dependencies, engines, repository }, null, 2)}\n`);
    const [packed] = JSON.parse(execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", work], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }));
    return { bytes: readFileSync(join(work, packed.filename)), release: { name, version, ...(stamp !== undefined && { stamp }) } };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The package's bytes. */
export const packCli = () => pack().bytes;

/** Where the release key is: BOARD_CLI_RELEASE_KEY, else ~/.config/appos/keys/board-cli-release.pem. */
export const releaseKeyFile = (env = process.env) => resolve(env.BOARD_CLI_RELEASE_KEY || join(homedir(), ".config/appos/keys/board-cli-release.pem"));

/** Whether this build is a release, which signs its CLI: BOARD_CLI_RELEASE=1 (apps/board/scripts/publish.mjs sets it). */
export const isRelease = (env = process.env) => env.BOARD_CLI_RELEASE === "1";

/**
 * Refuses (throws) unless the checkout at `root` is what a release is built from: no change to a tracked file, no
 * untracked file, no ignored TypeScript under packages/cli/src (its build compiles all of src), and HEAD on main as
 * `upstream` (GitHub) says it now: its tip, or a commit before it (main moved on while this built). Neither a local ref
 * nor the repository's own config is trusted for that: GitHub's main is asked for by URL from outside the checkout,
 * and the commit fetched by its hash.
 */
export function releaseCheckout(root = ROOT, { upstream = UPSTREAM } = {}) {
  const git = gitIn(root);
  const changed = git("status", "--porcelain", "--untracked-files=normal");
  if (changed) throw new Error(`A release is built from a clean checkout; ${root} has changes:\n${changed.split("\n").slice(0, 10).join("\n")}`);
  const ignored = git("status", "--porcelain", "--ignored=matching", "--untracked-files=normal", "--", "packages/cli/src")
    .split("\n")
    .filter((l) => l.startsWith("!! ") && /\.(ts|tsx|mts|cts)$|\/$/.test(l));
  if (ignored.length) throw new Error(`A release compiles all of packages/cli/src; ${root} has files there git ignores:\n${ignored.slice(0, 10).join("\n")}`);
  const head = git("rev-parse", "HEAD");
  let main;
  try {
    main = /^([0-9a-f]{40})\trefs\/heads\/main$/m.exec(gitIn(tmpdir())("ls-remote", upstream, "refs/heads/main"))?.[1];
  } catch (error) {
    throw new Error(`A release is built from main as ${upstream} has it, which didn't answer: ${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
  }
  if (!main) throw new Error(`A release is built from main as ${upstream} has it, which has no main.`);
  if (head === main) return;
  // Main moved on since this checked out: HEAD must be one of its commits. The commit comes by its hash, so it is main's.
  let onMain = false;
  try {
    git("fetch", "-q", "--no-tags", "--no-write-fetch-head", upstream, main);
    git("merge-base", "--is-ancestor", head, main);
    onMain = true;
  } catch {
    onMain = false;
  }
  if (!onMain) throw new Error(`A release is built from main; ${root} is at ${head.slice(0, 7)}, which isn't on ${upstream}'s main (${main.slice(0, 7)}).`);
}

/**
 * A release's signature of its package (src/release.ts): `{ build, signature }`, or undefined when this build isn't a
 * release (`env`: BOARD_CLI_RELEASE, BOARD_BUILD, BOARD_CLI_RELEASE_KEY). A release refuses (throws), so the build
 * fails: a checkout that isn't clean and on main (`root`, `upstream`), no build number, no key, or a key the CLI
 * doesn't trust (`keys`: a signature no CLI would take). The key file is readable by whoever builds on this machine:
 * accepted (the threat is a board or host, not this machine).
 */
export function releaseSignature(bytes, release, { env = process.env, keyFile = releaseKeyFile(env), keys = RELEASE_KEYS, root = ROOT, upstream = UPSTREAM } = {}) {
  if (!isRelease(env)) return undefined;
  releaseCheckout(root, { upstream });
  const build = Number(env.BOARD_BUILD);
  if (!Number.isInteger(build) || build <= 0) throw new Error(`A release needs its build number: BOARD_BUILD is ${env.BOARD_BUILD === undefined ? "unset" : `"${env.BOARD_BUILD}"`}.`);
  if (!existsSync(keyFile)) throw new Error(`No board CLI release key at ${keyFile} (BOARD_CLI_RELEASE_KEY): a release's CLI must be signed.`);
  const signed = { ...release, build };
  const signature = signRelease(bytes, signed, readFileSync(keyFile, "utf8"));
  if (!verifyRelease(bytes, signed, signature, keys)) throw new Error(`The release key at ${keyFile} isn't one the board CLI trusts (packages/cli/src/release.ts RELEASE_KEYS).`);
  return { build, signature };
}

/** The package and, for a release, its build and signature: `{ bytes, build?, signature? }`. */
export function packSignedCli(options = {}) {
  // A release's checkout is checked before it packs, and again as it signs.
  if (isRelease(options.env)) releaseCheckout(options.root, { upstream: options.upstream });
  const { bytes, release } = pack();
  return { bytes, ...releaseSignature(bytes, release, options) };
}

// ── One pack for a Board build ──

/** A packed CLI as one Board build has it: its bytes, their SHA-256 (hex), and for a release its build and signature. */
const withSha = (packed) => ({ ...packed, sha256: createHash("sha256").update(packed.bytes).digest("hex") });

/** Writes a packed CLI into `dir` (apps/board/scripts/build.mjs): package.tgz and release.json. */
export function writePacked(dir, packed) {
  const { bytes, ...release } = withSha(packed);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.tgz"), bytes);
  writeFileSync(join(dir, "release.json"), `${JSON.stringify(release)}\n`);
}

/**
 * The CLI this Board build serves: the one apps/board/scripts/build.mjs packed for it (BOARD_CLI_PACK, its folder), so
 * the page and the actor have the same bytes; else packed now (`pack`: false, none), as a single vite build run by hand
 * does. `{ bytes, sha256, build?, signature? }`.
 */
export function builtCli({ env = process.env, pack: packNow = true } = {}) {
  const dir = env.BOARD_CLI_PACK;
  if (dir) {
    const bytes = readFileSync(join(dir, "package.tgz"));
    const { build, signature } = JSON.parse(readFileSync(join(dir, "release.json"), "utf8"));
    return withSha({ bytes, ...(signature && { build, signature }) });
  }
  return packNow ? withSha(packSignedCli({ env })) : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] && resolve(process.argv[2]);
  if (!out?.endsWith(".tgz")) {
    console.error("usage: node packages/cli/scripts/pack.mjs <out.tgz>");
    process.exit(2);
  }
  const { bytes, build, signature } = packSignedCli();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes);
  if (signature) writeFileSync(`${out}.sig`, `${JSON.stringify({ build, signature })}\n`);
  else rmSync(`${out}.sig`, { force: true });
  console.error(`board CLI → ${out} (${Math.round(bytes.byteLength / 1024)} KB), ${signature ? `release build ${build}, signed: ${out}.sig` : "unsigned (not a release: BOARD_CLI_RELEASE=1)"}`);
}
