// The appOS CLI's developer commands (`appos push`, `appos dev`, `appos publish` and the rest: usage() below,
// `appos push --help`, the one list of them and their flags): sign apps and send them to a running appOS. The CLI runs
// them through src/dev-tool.ts, which says whose copy runs: in an appOS checkout this file from source, with the app's
// own signing code (workers/dashboard/src/lib/swbn). Machines without this repo get the whole CLI as one file with that
// code built in and no dependencies (scripts/cli-bundle.ts):
//   curl -fsSL "$APPOS_URL/__appos/cli.mjs" -o appos.mjs && node appos.mjs push .
//
// A folder is built first if it has a package.json "build" script (or a
// vite.config.* when run from the appOS repo), then dist/ (or build/, out/,
// or the folder itself) is packed into a .wbn and signed (a .wbn signed in its own sections, or a .swbn for a build
// with a big file: swbn/integrity.ts signBundle).
// An app's identity is a DID: the key's own did:key by default, or a
// did:web / did:plc whose DID document lists the key. `push` signs with a
// key kept per folder in ~/.config/appos/keys/, so the app keeps its
// did:key, origin and data across pushes.
//
// Every bundle signed here has a build (appos.build; workers/dashboard/src/lib/swbn/release.ts): a copy runs no build
// below its floor, and a build number names one bundle. A manifest's own build stays; one without gets the next:
// publish takes 1 + the highest its live feeds and --out list, sign the same from the feeds the manifest names (else
// --build), and push and dev a counter kept beside the signing keys (dev's every save, its own build as well).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { chmodSync, closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { ReadStream, isatty } from "node:tty";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { manifestRewriter, packFiles, withBuild } from "../../../workers/dashboard/src/lib/pack.ts";
import { isBuildOutput, packPath, packWalk } from "../../appos/src/pack-walk.ts";
import { manifestPath } from "../../../workers/dashboard/src/lib/swbn/boot-manifest.ts";
import { readWbn, wbnText } from "../../../workers/dashboard/src/lib/swbn/wbn.ts";
import { buildFloorFromDidDocument, didKeyFor, labelIn, parseDid, updateFeedsFromDidDocument } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
import { bytesHash, isSigned, isSwbn, isWebBundle, parseSignedBundle, signBundle as signApp, signSwbn } from "../../../workers/dashboard/src/lib/swbn/integrity.ts";
import { toMultikey } from "../../../workers/dashboard/src/lib/swbn/keys.ts";
import { CHANNEL_NAME } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";
import { MintRefused, signSecretsWithMint } from "../../../apps/mint/cli/sign-client.ts";
import { SignedOut } from "../src/auth.ts";
import { asRelease, compareReleases, isDisplayVersion, MAX_BUILD, minimumBuildError, parseBuild, releaseLabel, sameRelease } from "../../../workers/dashboard/src/lib/swbn/release.ts";

/**
 * The appOS repo these commands look in for .appos-token, its Vite and its Next adapter, as scripts/appos.mjs's
 * `resolve(here, "..")` did before they moved here. Run from source (an appOS checkout, or the bakeoff kit that has the
 * repo's layout), this file is packages/appos-cli/dev/commands.mjs, and the repo is three folders up. Built into the
 * one-file CLI (the dev server's /__appos/cli.mjs, an install's dev-tool/appos.mjs), it is the folder above that file's,
 * as it was for that file before: never the folder that holds the install. Where it holds no repo, nothing is found
 * there, and the token comes from the flag, $APPOS_TOKEN or the folder the command runs in (findToken).
 */
const repo = (() => {
  const file = fileURLToPath(import.meta.url);
  const fromSource = file.split(sep).slice(-4).join("/") === "packages/appos-cli/dev/commands.mjs";
  return resolve(dirname(file), fromSource ? "../../.." : "..");
})();
/** The folder the command was typed in: pnpm runs this script in the repo root and names that folder INIT_CWD. */
const typedIn = process.env.INIT_CWD ?? process.cwd();
/** A path argument, as typed in that folder. */
const pathArg = (path) => resolve(typedIn, path);
/** What `--version` printed when these commands were a script of their own (scripts/appos.mjs): appOS's version. */
const CLI_VERSION = "0.0.1";

const USAGE =
  "usage:\n" +
  "  appos push <dir|file.wbn|file.swbn> [--name <slot>] [--key <keyfile>] [--did <did>]\n" +
  "             [--url <appos-url>] [--token <token>] [--no-build]\n" +
  "  appos dev <dir> [--name <slot>] [--url <appos-url>] [--token <token>] [--no-build] [--no-open]\n" +
  "             push, open it in appOS, then rebuild and push again on every change; a manifest's did:web or\n" +
  "             did:plc runs there as the dev key's did:key\n" +
  "  appos sign <dir|file.wbn> --key <keyfile> [--did <did>] [--out <file.wbn>] [--build <n>] [--no-build]\n" +
  "             --build: the build, for a manifest with no appos.build and no update feed\n" +
  "  appos resign <file.swbn> --key <keyfile> [--out <file.swbn>]\n" +
  "             sign a published bundle again with the key that signed it, adding its signed file list\n" +
  "  appos pack <dir> [--out <file.wbn>] [--no-build]\n" +
  "             an unsigned .wbn, for a site that embeds it (@assistant-ui/appos)\n" +
  "  appos publish <dir> --key <keyfile> [--did <did>] --out <dir> [--channel <name>] [--feed <file>]\n" +
  "                [--keep <n>] [--no-build]\n" +
  "             a manifest without appos.build gets 1 + the highest build its feeds list\n" +
  "  appos prune <dir|feed.json> --keep <n>\n" +
  "             a feed keeps its newest n builds and those marked \"pinned\": true; the others' bundles go\n" +
  "             unless another .json feed in the folder lists them\n" +
  "  appos promote <dir> --from <channel|feed.json> --to <channel|feed.json> [--build <n>]\n" +
  "  appos keygen [<keyfile>] [--did did:web:<host>[:path]]\n" +
  "  appos origin <did> --parent <origin> [--sandbox <origin template>]\n" +
  "             the app's origin in the page at <origin> that embeds it. A page that adds a salt (appOS does)\n" +
  "             runs it on an origin only it knows: in appOS, App info shows it\n" +
  "  appos secrets <dir> [--key <keyfile> | --mint <origin>] [--did <did>] [--env <file>] [--cloud <appOS origin>]\n" +
  "             the app's server env (not NEXT_PUBLIC_*), for its server Worker and LiveWorkers in the appOS\n" +
  "             cloud: a Next app's .env files, else <dir>/.env; --env <file> (relative to <dir>) reads only that file; without --key, Mint signs their digest\n" +
  "             with the key it holds for the app (appos login): the appOS cloud's, or --mint's for another host\n" +
  "  appos git-setup [<appOS origin>]\n" +
  "             git signs in to appOS's files (git clone <appOS>/<handle>/<name>.git) through appos git-credential\n" +
  "  appos git-credential --origin <appOS origin> <get|store|erase>\n" +
  "             git's credential helper (git runs it)\n" +
  "  appos --version\n" +
  "  token: --token, $APPOS_TOKEN, or a .appos-token file in the appOS repo or this folder\n" +
  "  url:   --url, $APPOS_URL, default http://localhost:10031\n" +
  "  cloud: secrets' --cloud or git-setup's origin, else $APPOS_SITE, else https://appos.assistant-ui.workers.dev\n" +
  "  APPOS_NO_BROWSER=1: git's sign-in (git-credential) asks you to paste the page it lands on, opening no browser\n" +
  "  did:   the key's did:key by default; did:web:… or did:plc:… for published apps\n" +
  "  build: appos.build in the manifest, one number per bundle. appos.minimumBuild (1 up to the build) is the\n" +
  "         oldest build a copy that ran this one may go back to";

function usage(code = 1) {
  console.error(USAGE);
  process.exit(code);
}

/** The flags that take a value: each one USAGE names with its value (`--key <keyfile>`). */
const VALUE_FLAGS = new Set([...USAGE.matchAll(/--([a-z]+) </g)].map((m) => m[1]));

/** A command used wrong: says why in one line, then the command's own lines of USAGE (all of it for an unknown command). */
function misuse(why, cmd) {
  const lines = USAGE.split("\n");
  const at = lines.findIndex((l) => l.startsWith(`  appos ${cmd} `));
  let own = [];
  if (at >= 0) {
    own = [lines[at]];
    for (let i = at + 1; i < lines.length && /^ {5,}/.test(lines[i]); i++) own.push(lines[i]);
  }
  console.error(`appos: ${why}`);
  console.error(own.length ? `usage:\n${own.join("\n")}` : USAGE);
  process.exit(1);
}

/** Set by `appos dev`: errors throw (and the watch goes on) instead of exiting. */
let keepAlive = false;

function die(message) {
  if (keepAlive) throw new Error(message);
  console.error(message);
  process.exit(1);
}

function parseArgs(argv, cmd) {
  const out = { _: [], build: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-build") out.build = false;
    else if (a === "--build") {
      // A build number (sign, promote), not the build step --no-build skips.
      if (argv[i + 1] === undefined) misuse("--build needs a value.", cmd);
      out.buildNumber = argv[++i];
    } else if (a.startsWith("--build=")) out.buildNumber = a.slice("--build=".length);
    else if (a === "--no-open") out.open = false;
    else if (a === "-h" || a === "--help") usage(0);
    else if (a.startsWith("--")) {
      const [k, v] = a.includes("=") ? a.slice(2).split(/=(.*)/s) : [a.slice(2), argv[++i]];
      if (!VALUE_FLAGS.has(k)) misuse(`${cmd ? `${cmd} ` : ""}takes no --${k}.`, cmd);
      if (v === undefined) misuse(`--${k} needs a value.`, cmd);
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}

function findToken(flag) {
  if (flag) return flag;
  if (process.env.APPOS_TOKEN) return process.env.APPOS_TOKEN.trim();
  for (const dir of [repo, process.cwd()]) {
    const f = join(dir, ".appos-token");
    if (existsSync(f)) return readFileSync(f, "utf8").trim();
  }
  die("No token. Pass --token, set APPOS_TOKEN, or put it in .appos-token in this folder (appOS's dev server writes one at its repo's root).");
}

function run(cmd, args, cwd, env) {
  console.error(`$ ${[cmd, ...args].join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], env: env ? { ...process.env, ...env } : undefined });
}

/** A Next.js app: its build runs with appOS's adapter, which writes <distDir>/cache/appos/appos/. */
function isNext(dir, pkg) {
  return ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs"].some((f) => existsSync(join(dir, f))) || !!(pkg?.dependencies?.next ?? pkg?.devDependencies?.next);
}

let adapterPath;
/**
 * @assistant-ui/appos's Next.js adapter for the app in `dir`: in an appOS checkout, built from its source first (once a
 * run), so it is never out of date; else (the CLI as installed) the app's own install of it.
 */
function nextAdapter(dir) {
  if (existsSync(resolve(repo, "packages/appos/src/next/adapter.ts"))) {
    if (!adapterPath) {
      run("pnpm", ["client:build"], repo);
      adapterPath = resolve(repo, "packages/appos/dist/next.js");
    }
    return adapterPath;
  }
  try {
    return createRequire(join(dir, "package.json")).resolve("@assistant-ui/appos/next");
  } catch {
    die(`${dir} has no @assistant-ui/appos to build it for appOS with: add it (npm i -D @assistant-ui/appos).`);
  }
}

/** The app folder the last Next build for appOS in `dir` named (node_modules/.appos/next.json), if it is still there. */
function nextBuilt(dir) {
  try {
    const { app } = JSON.parse(readFileSync(join(dir, "node_modules/.appos/next.json"), "utf8"));
    return typeof app === "string" && existsSync(join(dir, app, "index.html")) ? join(dir, app) : undefined;
  } catch {
    return undefined;
  }
}

/** Builds the app in `dir`; a Next app's build returns the folder its adapter wrote. */
function build(dir) {
  const pkgPath = join(dir, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    if (isNext(dir, pkg)) {
      const bin = join(dir, "node_modules/.bin/next");
      const [cmd, ...args] = existsSync(bin) ? [bin, "build"] : ["npx", "next", "build"];
      // The adapter also packs the build; this CLI packs the folder it wrote itself, so that copy goes beside its note.
      run(cmd, args, dir, { NEXT_ADAPTER_PATH: nextAdapter(dir), APPOS_OUT: join(dir, "node_modules/.appos/next.wbn") });
      return nextBuilt(dir) ?? die(`next build in ${dir} named no appOS app it wrote (node_modules/.appos/next.json).`);
    }
    if (pkg.scripts?.build) {
      const pm = existsSync(join(dir, "pnpm-lock.yaml"))
        ? "pnpm"
        : existsSync(join(dir, "yarn.lock"))
          ? "yarn"
          : existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock"))
            ? "bun"
            : "npm";
      run(pm, ["run", "build"], dir);
      return;
    }
  }
  // Example apps in the appOS repo have a vite.config.ts and use the repo's Vite.
  const config = ["vite.config.ts", "vite.config.js", "vite.config.mjs"]
    .map((f) => join(dir, f))
    .find(existsSync);
  const vite = resolve(repo, "node_modules/vite/bin/vite.js");
  if (config && existsSync(vite)) run(process.execPath, [vite, "build", "--config", config, "--logLevel", "warn"], dir);
}

/** Where a build writes the app but Next's (whose distDir varies, so its build names its folder): the appos() Vite plugin's stage, and the usual folders. */
const BUILT = ["node_modules/.appos/dist", "dist", "build", "out"];

/**
 * The built app in `dir`, or undefined: for a Next app, only the folder its last build for appOS named
 * (node_modules/.appos/next.json); else, of BUILT's folders with an index.html, the one with the file written last, the
 * last build's (an app that dropped the appos() plugin, or took it up, leaves the other behind). The one place a command
 * finds a build (appRoot, secrets).
 */
function findBuilt(dir) {
  const pkgPath = join(dir, "package.json");
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, "utf8")) : undefined;
  if (isNext(dir, pkg)) return nextBuilt(dir);
  const built = BUILT.map((d) => join(dir, d)).filter((d) => existsSync(join(d, "index.html")));
  return built.map((d) => ({ d, at: lastWrite(d) })).sort((a, b) => b.at - a.at)[0]?.d;
}

/**
 * When any file in `dir` (its bundles aside) was last written: a build that rewrites only what changed may leave
 * index.html as it was.
 * ctime, not mtime: a copy that keeps its source's times (cp -p, cpSync's preserveTimestamps) is still the newest write.
 */
function lastWrite(dir) {
  let at = 0;
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    // A bundle packed beside the app (dist/app.wbn) is no write of the app's build.
    if (e.isFile() && !/\.s?wbn$/i.test(e.name)) at = Math.max(at, statSync(join(e.parentPath, e.name)).ctimeMs);
  }
  return at;
}

/** Whether the page in `root` is unbuilt source: its index.html loads a script Vite would compile (/src/main.tsx). */
function isSource(root) {
  const html = readFileSync(join(root, "index.html"), "utf8");
  return /<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]+\.(?:tsx?|jsx|mts|cts)(?:[?#][^"'\s>]*)?["'\s>]/i.test(html);
}

/** The built app in `dir`: findBuilt's, else `dir` itself with an index.html. */
function appRoot(dir) {
  const root = findBuilt(dir) ?? (existsSync(join(dir, "index.html")) ? dir : undefined);
  if (root && isSource(root)) die(`${join(root, "index.html")} loads unbuilt source (a .ts, .tsx or .jsx script): build the app first, or name its build's folder.`);
  if (root) return root;
  die(`No index.html in ${dir} (or its ${BUILT.map((d) => `${d}/`).join(", ")}; a Next app's build for appOS names its folder in node_modules/.appos/next.json).`);
}

function slotFor(dir, manifest) {
  const m = manifest?.json;
  return m?.short_name || m?.name ? String(m.short_name || m.name) : basename(dir);
}

/** manifest.appos.did of a manifest wbnManifest found, if set. */
function declaredDid(manifest) {
  const did = manifest?.json.appos?.did;
  if (did === undefined) return undefined;
  if (typeof did !== "string") die(`${manifest.path}: appos.did must be a string.`);
  return did;
}

// --- Signed Web Bundles: workers/dashboard/src/lib/swbn/integrity.ts writes and reads them, identity.ts and keys.ts name their DIDs
// (imported above)

/** Ed25519 Multikey ("z6Mk…") of a raw public key. */
const multikey = (raw) => toMultikey({ type: "ed25519", raw });

function rawPublicKey(privateKey) {
  return Buffer.from(crypto.createPublicKey(privateKey).export({ format: "jwk" }).x, "base64url");
}

function readKey(file) {
  if (!existsSync(file)) die(`No key file at ${file}. Make one with: appos keygen ${file}`);
  const key = crypto.createPrivateKey(readFileSync(file));
  if (key.asymmetricKeyType !== "ed25519") die(`${file} is not an Ed25519 private key.`);
  return key;
}

function writeKey(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
  return privateKey;
}

/**
 * Signs a .wbn as `id` with the app's signBundle (workers/dashboard/src/lib/swbn/integrity.ts): every file hashed in
 * the bundle, so it loads by range from any static host that answers Range requests. `swbn`: as a .swbn with its
 * signed file list (resign).
 */
async function signBundle(wbn, privateKey, id, swbn = false) {
  if (!isWebBundle(wbn)) die("Not a Web Bundle (.wbn).");
  const signer = { key: { type: "ed25519", raw: rawPublicKey(privateKey) }, sign: async (data) => crypto.sign(null, data, privateKey) };
  try {
    return Buffer.from(await (swbn ? signSwbn : signApp)(wbn, id, [signer]));
  } catch (error) {
    die(error instanceof Error ? error.message : String(error));
  }
}

/** --did, else the manifest's appos.did, else the key's own did:key. */
function resolveDid(flag, privateKey, declared) {
  const own = didKeyFor(rawPublicKey(privateKey));
  if (flag && declared && flag !== declared) {
    die(`The manifest's appos.did is ${declared} but --did is ${flag}; appOS refuses bundles where they differ.`);
  }
  const did = flag ?? declared ?? own;
  if (!parseDid(did)) die(`"${did}" is not a supported DID. Use did:web:<host>[:path], did:plc:…, or leave --did off for ${own}.`);
  if (did.startsWith("did:key:") && did !== own) die(`${did} is a different key; this key signs as ${own}.`);
  return did;
}

/** Where push and dev keep the keys they make, and their build counters: ~/.config/appos/keys. */
function keysDir() {
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "appos", "keys");
}

/**
 * The stable dev key for a folder or file: ~/.config/appos/keys/<name>-<hash>.pem.
 * `appos dev` uses its own (<name>-dev-<hash>.pem), so the dev slot is a
 * separate app, with its own origin and data, from what `appos push` installs.
 */
function devKeyFile(path, variant = "") {
  const dir = keysDir();
  const tag = crypto.createHash("sha256").update(resolve(path)).digest("hex").slice(0, 12);
  const name = basename(path).replace(/\.s?wbn$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 40) || "app";
  return join(dir, `${name}${variant}-${tag}.pem`);
}

function devKey(path, variant) {
  const file = devKeyFile(path, variant);
  if (existsSync(file)) return readKey(file);
  console.error(`New signing key for ${basename(path)}: ${file}`);
  return writeKey(file);
}

// --- Builds: every bundle signed here has one (appos.build)

/**
 * The manifest of a .wbn, as { path, json }, or undefined: the file its primary page links (boot-manifest.ts
 * manifestPath), the only place appOS reads a new build's manifest from.
 */
function wbnManifest(wbn) {
  const wbnRead = readWbn(wbn);
  const { primary } = wbnRead;
  const read = wbnText(wbnRead);
  const html = read(primary ?? "/") ?? read("/index.html");
  const path = html === undefined ? undefined : manifestPath(html, primary ?? "/");
  const text = path && read(path);
  if (text === undefined) return undefined;
  try {
    const json = JSON.parse(text);
    return json && typeof json === "object" && !Array.isArray(json) ? { path, json } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Refuses a manifest whose appos.build or appos.minimumBuild appOS would refuse (release.ts): before anything is
 * signed, as the sandbox would after.
 */
function checkBuilds(json, where) {
  const build = json?.appos?.build;
  if (build !== undefined && !isBuild(build)) die(`${where}: appos.build must be a whole number from 1 to ${MAX_BUILD}, got ${JSON.stringify(build)}.`);
  const problem = minimumBuildError(json?.appos?.minimumBuild, build);
  if (problem) die(`${where}: ${problem}`);
}

/** The .wbn `wbn` with its manifest's appos.build set to `build` (pack.ts withBuild); dies for one appos didn't pack. */
function stamped(wbn, build) {
  if (!wbnManifest(wbn)) die("The app has no web app manifest (the file its index.html links), so it can't take a build.");
  const out = withBuild(wbn, build);
  if (!out) die("This .wbn wasn't packed by appos, so its manifest can't be given a build here. Put appos.build in its manifest, or sign its folder.");
  const found = wbnManifest(out);
  checkBuilds(found.json, found.path);
  return Buffer.from(out);
}

/** The highest build a feed at `url` lists; 0 when nothing is served there yet (404). Dies when it can't be read. */
async function liveFeedTop(url, what) {
  let res;
  try {
    res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    die(`Could not read ${what} (${url}): ${e instanceof Error ? e.message : e}. The next build goes above the builds it lists, so it must be readable.`);
  }
  if (res.status === 404) {
    await res.body?.cancel().catch(() => {});
    console.error(`Note: nothing is served at ${what} (${url}) yet.`);
    return 0;
  }
  if (!res.ok) die(`${what} (${url}) answered ${res.status}. The next build goes above the builds it lists, so it must be readable.`);
  let list;
  try {
    list = await res.json();
  } catch {
    die(`${what} (${url}) is not JSON.`);
  }
  if (!list || !Array.isArray(list.versions)) die(`${what} (${url}) is not { "versions": [...] }.`);
  return Math.max(0, ...list.versions.map((v) => (isBuild(v?.build) ? v.build : 0)));
}

/** The feeds a manifest names (appos.update, appos.channels), as [what, url]. */
function feedUrls(json) {
  const channels = json?.appos?.channels && typeof json.appos.channels === "object" ? json.appos.channels : {};
  return [["appos.update", json?.appos?.update], ...Object.entries(channels).map(([n, u]) => [`appos.channels.${n}`, u])].filter(([, u]) => typeof u === "string");
}

/** 1 + the highest build the manifest's live feeds list (and `local`, more already known), or undefined when it names none. */
async function nextFromFeeds(json, local = 0) {
  const feeds = feedUrls(json);
  if (!feeds.length && !local) return undefined;
  const tops = await Promise.all(feeds.map(([what, url]) => liveFeedTop(url, what)));
  const next = Math.max(local, ...tops) + 1;
  if (next > MAX_BUILD) die(`The next build would be ${next}, above ${MAX_BUILD}.`);
  return next;
}

/**
 * push and dev's build counter for an app (its DID), beside the signing keys: each signing takes the next. A copy
 * refuses another bundle under a build number it ran, and dev signs every save anew, so its saves can't share one.
 */
function counterBuild(did, own) {
  const dir = join(keysDir(), "builds");
  const file = join(dir, `${crypto.createHash("sha256").update(did).digest("hex").slice(0, 16)}.json`);
  // None yet: above the manifest's own build, which an earlier push may have signed already.
  let last = own ?? 0;
  try {
    last = parseBuild(JSON.parse(readFileSync(file, "utf8")).build) ?? last;
  } catch {
    // None yet.
  }
  const build = Math.max(last + 1, own ?? 1);
  if (build > MAX_BUILD) die(`${did}'s next build would be ${build}, above ${MAX_BUILD}.`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.part`, `${JSON.stringify({ did, build })}\n`);
  renameSync(`${file}.part`, file);
  return build;
}

// --- Packing folders into .wbn

/** Packs a folder into a .wbn with the app's own packer (workers/dashboard/src/lib/pack.ts). `built`: `root` is a build's output (appRoot). */
function pack(root, built) {
  const files = packWalk(root, built).map((f) => ({
    path: packPath(root, f),
    body: readFileSync(f),
  }));
  console.error(`Packing ${files.length} files from ${relative(typedIn, root) || "."}`);
  return Buffer.from(packFiles(files));
}

function appUrl(opts) {
  return (opts.url ?? process.env.APPOS_URL ?? "http://localhost:10031").replace(/\/+$/, "");
}

/** Reads a target into a .wbn (building and packing folders) or a .swbn. */
async function load(target, opts) {
  const path = pathArg(target);
  if (!existsSync(path)) die(`Not found: ${path}`);
  if (statSync(path).isFile()) {
    if (!/\.s?wbn$/i.test(path)) misuse(`${target} is not a folder, a .wbn or a .swbn.`);
    const bytes = readFileSync(path);
    // A .swbn is sent as it is signed; a .wbn is read like a packed folder.
    const manifest = isSigned(bytes) ? undefined : wbnManifest(bytes);
    return { path, bytes, slot: basename(path).replace(/\.s?wbn$/i, ""), declared: declaredDid(manifest), manifest };
  }
  const root = (opts.build && build(path)) || appRoot(path);
  const bytes = pack(root, isBuildOutput(root, path));
  const manifest = wbnManifest(bytes);
  return { path, bytes, slot: slotFor(path, manifest), declared: declaredDid(manifest), manifest };
}

async function sign(target, opts) {
  if (!opts.key) die("appos sign needs --key <keyfile> (make one with appos keygen).");
  let { path, bytes, declared, manifest } = await load(target, opts);
  if (isSigned(bytes)) die(`${target} is already signed.`);
  const key = readKey(pathArg(opts.key));
  const did = resolveDid(opts.did, key, declared);
  checkBuilds(manifest?.json, manifest?.path ?? target);
  const own = manifest?.json.appos?.build;
  const given = opts.buildNumber === undefined ? undefined : Number(opts.buildNumber);
  if (given !== undefined && !isBuild(given)) die(`--build must be a whole number from 1 to ${MAX_BUILD}, got ${opts.buildNumber}.`);
  if (given !== undefined && own !== undefined && given !== own) die(`The manifest's appos.build is ${own}; --build ${given} differs.`);
  if (own === undefined) {
    // The manifest's own build stays; one without takes --build, else 1 + what its feeds list.
    const build = given ?? (await nextFromFeeds(manifest?.json));
    if (build === undefined) die(`${target} has no appos.build and names no update feed: pass --build <n>, a whole number above every build of it before.`);
    bytes = stamped(bytes, build);
    console.error(`Build ${build}`);
  }
  const signed = await signBundle(bytes, key, did);
  const out = opts.out ? pathArg(opts.out) : `${path.replace(/\.wbn$/i, "").replace(/\/+$/, "")}.${ext(signed)}`;
  writeFileSync(out, signed);
  console.log(`Signed as ${did} → ${relative(typedIn, out) || out}`);
  if (did.startsWith("did:plc:")) {
    console.log(`The DID document must list ${multikey(rawPublicKey(key))} (Ed25519 Multikey) at ${did}#appos: set verificationMethods.appos to ${didKeyFor(rawPublicKey(key))} in a PLC operation.`);
  } else if (!did.startsWith("did:key:")) {
    console.log(`The DID document must list ${multikey(rawPublicKey(key))} (Ed25519 Multikey) in its assertionMethod.`);
  }
}

/**
 * Signs a published .swbn again with the key that signed it, adding the signed file list (range.ts), so its host can
 * serve it by range. Only the integrity block changes: the .wbn inside, its hash (what feeds and the cloud name a build
 * by), version and build stay. Written in place unless --out. A bundle that has the list already is left alone.
 */
async function resign(target, opts) {
  if (!opts.key) die("appos resign needs --key <keyfile>: the key that signed it.");
  const path = pathArg(target);
  const bytes = readFileSync(path);
  if (!isSigned(bytes)) die(`${target} is not a signed bundle.`);
  const { webBundleId: id, blockAttributes, signatures, bundle: wbn, app } = parseSignedBundle(bytes);
  if (!parseDid(id)) die(`${target} names no supported DID.`);
  const out = opts.out ? pathArg(opts.out) : path;
  if (app || blockAttributes.has("apposFiles")) {
    if (out !== path) writeFileSync(out, bytes);
    console.log(`${relative(typedIn, path) || path} has its file list already.`);
    return;
  }
  const key = readKey(pathArg(opts.key));
  const raw = rawPublicKey(key);
  if (!signatures.some((sig) => sig.key.type === "ed25519" && Buffer.from(sig.key.raw).equals(raw))) {
    die(`${target} wasn't signed with this key; resign uses the key that signed it, so ${id}'s keys stay the same.`);
  }
  const signed = await signBundle(wbn, key, id, true);
  if ((await innerHash(signed)) !== (await innerHash(bytes))) die("The signed .wbn changed; nothing written.");
  writeFileSync(`${out}.part`, signed);
  renameSync(`${out}.part`, out);
  console.log(`Signed ${relative(typedIn, out) || out} again as ${id}, with its file list (hash ${(await innerHash(signed)).slice(0, 16)}…, unchanged).`);
}

/** Builds and packs a folder into an unsigned .wbn. */
async function packCmd(target, opts) {
  const { path, bytes } = await load(target, opts);
  if (isSigned(bytes)) die(`${target} is signed; embed it as it is.`);
  const out = opts.out ? pathArg(opts.out) : `${path.replace(/\.wbn$/i, "").replace(/\/+$/, "")}.wbn`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes);
  console.log(`Packed → ${relative(typedIn, out) || out} (${bytes.length} bytes, unsigned)`);
}

// --- Publishing updates (see workers/dashboard/src/lib/swbn/updates.ts for the format)

// workers/dashboard/src/lib/swbn/release.ts orders builds (imported above): "version" is display text and the integer appos.build
// orders them.

const isBuild = (v) => parseBuild(v) !== undefined;
const label = (e) => releaseLabel(asRelease(e));

/** Newest first. */
const sortEntries = (list) => [...list].sort((a, b) => compareReleases(asRelease(b), asRelease(a)));

const sameEntry = (v, r) => sameRelease(asRelease(v), r);

/**
 * Every build any feed in `dir` lists: each .json there that is { "versions": [...] }, since publish and promote name a
 * feed after its URL (stable.json). Other JSON (a DID document) is no feed; a file that isn't JSON at all could be a
 * broken one, so readFeed stops on it.
 */
function feedsIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.json$/i.test(f))
    .map((f) => join(dir, f))
    .filter((file) => {
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
      const json = readJson(file);
      return json === undefined || Array.isArray(json?.versions);
    })
    .map((file) => ({ file, list: readFeed(file) }));
}

/**
 * Signs a folder as `<name>-<version>-<build>.wbn` (.swbn for a build with a big file) in --out and adds it to
 * the channel's feed there (made if missing): updates.json for stable (the
 * manifest's appos.update), updates-<channel>.json for --channel <name>
 * (or the file name of appos.channels[<name>]). Upload the folder's
 * contents to where those URLs point. With --keep <n>, the feed is then
 * pruned to its newest n builds (pruneFeeds).
 */
async function publish(target, opts) {
  if (!opts.key) die("appos publish needs --key <keyfile> (make one with appos keygen).");
  if (!opts.out) die("appos publish needs --out <dir> (where the signed bundles and updates.json live).");
  const keep = opts.keep === undefined ? undefined : keepCount(opts.keep);
  if (!existsSync(pathArg(target)) || !statSync(pathArg(target)).isDirectory()) {
    die("appos publish takes an app folder.");
  }
  let { bytes, declared, manifest, slot } = await load(target, opts);
  if (!manifest) die("The app has no web app manifest; publish needs its \"version\".");
  const version = manifest.json.version;
  checkBuilds(manifest.json, manifest.path);
  let build = manifest.json.appos?.build;
  if (!isDisplayVersion(version)) {
    die(`${manifest.path}: "version" must be 1 to 64 characters, got ${JSON.stringify(version)}.`);
  }
  const channel = opts.channel ?? "stable";
  if (!CHANNEL_NAME.test(channel)) die(`--channel must be a name like beta, got ${channel}.`);
  const update = manifest.json.appos?.update;
  const channels = manifest.json.appos?.channels ?? {};
  const feedUrl = channel === "stable" ? update : channels[channel];
  if (update === undefined) {
    console.error(`Warning: ${manifest.path} has no appos.update, so installed copies won't look for updates.`);
  }
  for (const [what, url] of [["appos.update", update], ...Object.entries(channels).map(([n, u]) => [`appos.channels.${n}`, u])]) {
    // http only for local feeds (VITE_APPOS_DEV_UPDATE_ORIGINS in a dev dashboard).
    if (url !== undefined && (typeof url !== "string" || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url))) {
      die(`${manifest.path}: ${what} must be an https URL.`);
    }
  }
  if (channel !== "stable" && feedUrl === undefined) {
    console.error(`Warning: ${manifest.path} lists no appos.channels.${channel}, so App info won't offer it (a custom feed URL still works).`);
  }
  const key = readKey(pathArg(opts.key));
  const did = resolveDid(opts.did, key, declared);
  const { floor, feeds = [] } = (await checkDidCors(did)) ?? {};
  // Copies follow the DID document's feed (identity.ts followedFeed): appos.update only when it names none.
  if (feeds.length && update !== undefined && feeds[0] !== update) {
    console.error(`Warning: ${did}'s DID document names the feed ${feeds[0]}, which copies follow, not appos.update (${update}). List the same one in both, or upload to the DID's.`);
  }
  const name = String(slot).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "app";
  const outDir = pathArg(opts.out);
  mkdirSync(outDir, { recursive: true });
  const listFile = opts.feed
    ? resolve(outDir, opts.feed)
    : join(outDir, typeof feedUrl === "string" && /\.json$/.test(new URL(feedUrl).pathname)
        ? basename(new URL(feedUrl).pathname)
        : channel === "stable" ? "updates.json" : `updates-${channel}.json`);
  const list = existsSync(listFile) ? readFeed(listFile) : { versions: [] };
  if (build === undefined) {
    // The next build: 1 + the highest any live feed of the app lists, and any feed in --out.
    const local = Math.max(0, ...feedsIn(outDir).flatMap((f) => f.list.versions.map((v) => (isBuild(v?.build) ? v.build : 0))), ...list.versions.map((v) => (isBuild(v?.build) ? v.build : 0)));
    build = await nextFromFeeds(manifest.json, local);
    if (build === undefined) build = 1;
    bytes = stamped(bytes, build);
    console.error(`Build ${build} (1 + the highest build its feeds list)`);
  }
  checkDidFloor(did, floor, build);
  const top = sortEntries(list.versions.filter((v) => isBuild(v?.build)))[0];
  if (top && top.build > build) die(`${basename(listFile)} already has build ${top.build}. Builds only go up: use ${top.build + 1} or more.`);
  if (top && top.build === build) die(`${basename(listFile)} already has build ${build}: a build number names one bundle. Use ${build + 1}.`);
  for (const feed of feedsIn(outDir)) {
    if (feed.file === listFile) continue;
    const other = feed.list.versions.find((v) => v?.build === build);
    if (other) die(`${basename(feed.file)} already has build ${build}. Use a new build, or appos promote to list that one here.`);
  }
  const safe = String(version).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "v";
  const signed = await signBundle(bytes, key, did);
  const file = `${name}-${safe}-${build}.${ext(signed)}`;
  const out = join(outDir, file);
  if (existsSync(out)) die(`${out} exists. Raise appos.build (installed copies only take higher builds).`);
  writeFileSync(out, signed);

  list.versions = sortEntries([
    // hash: the bundle's hash (verify.ts bundleHash), so the appOS cloud can use a copy it holds.
    { version, build, src: file, hash: await innerHash(signed) },
    ...list.versions.filter((v) => !sameEntry(v, { version, build })),
  ]);
  writeFeed(listFile, list);
  console.log(`Signed ${name} ${label({ version, build })} as ${did} → ${relative(typedIn, out) || out}`);
  console.log(`${basename(listFile)} lists ${list.versions.length} version${list.versions.length === 1 ? "" : "s"}: ${list.versions.map(label).join(", ")}`);
  if (keep !== undefined) pruneFeeds([listFile], keep);
  if (typeof feedUrl === "string") {
    console.log(`Upload ${relative(typedIn, outDir) || outDir}/ so that ${feedUrl} is its ${basename(listFile)}.`);
  }
}

function keepCount(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) die(`--keep must be a whole number from 1, got ${value}.`);
  return n;
}

/**
 * Keeps each feed to its newest `keep` entries plus any marked
 * `"pinned": true` (set by hand, for a build something still needs from
 * this folder), and deletes the bundles of the entries it drops, unless a
 * feed in the same folder still lists them (promote shares bundles across
 * channels). Only bundles in the feed's own folder are deleted. Clients only
 * ever take a build above the one they run, but an app its host serves
 * (workers/dashboard/src/lib/hosted.ts) reads its build's file by range: a session open as a
 * new build lands, or an app whose updates are ask or off, can't read what it
 * hadn't cached once its build's file is gone. The publish scripts keep 2.
 */
function pruneFeeds(files, keep) {
  const removed = [];
  const listed = new Set();
  const srcs = (dir, versions) => versions.filter((v) => typeof v?.src === "string").map((v) => resolve(dir, v.src));
  for (const file of files) {
    const list = readFeed(file);
    const sorted = sortEntries(list.versions);
    const kept = sorted.filter((v, i) => i < keep || v?.pinned === true);
    for (const f of srcs(dirname(file), kept)) listed.add(f);
    if (kept.length === sorted.length) continue;
    const dropped = sorted.filter((v) => !kept.includes(v));
    list.versions = kept;
    writeFeed(file, list);
    console.log(`${basename(file)} keeps ${kept.map(label).join(", ")}; dropped ${dropped.map(label).join(", ")}`);
    const dir = dirname(file);
    for (const v of dropped) {
      if (typeof v?.src !== "string" || /^[a-z][a-z0-9+.-]*:/i.test(v.src)) continue;
      const bundle = resolve(dir, v.src);
      if (dirname(bundle) === dir) removed.push(bundle);
    }
  }
  for (const dir of new Set(removed.map(dirname))) {
    for (const feed of feedsIn(dir)) for (const f of srcs(dir, feed.list.versions)) listed.add(f);
  }
  const gone = [...new Set(removed)].filter((f) => !listed.has(f) && existsSync(f));
  for (const f of gone) rmSync(f);
  if (gone.length) console.log(`Deleted ${gone.length} bundle${gone.length === 1 ? "" : "s"}: ${gone.map((f) => basename(f)).join(", ")}`);
  return gone;
}

function prune(target, opts) {
  if (opts.keep === undefined) die("appos prune needs --keep <n> (how many of the newest builds each feed keeps).");
  const keep = keepCount(opts.keep);
  const path = pathArg(target);
  if (!existsSync(path)) die(`No feed or folder at ${path}.`);
  const files = statSync(path).isDirectory() ? feedsIn(path).map((f) => f.file) : [path];
  if (files.length === 0) die(`${path} has no .json feed.`);
  if (pruneFeeds(files, keep).length === 0) console.log("Nothing to delete.");
}

/**
 * Copies a build's entry from one feed to another, as signed: promoting a
 * beta build to stable. `from`/`to` are channel names (files in <dir>:
 * stable is updates.json, beta is updates-beta.json) or paths to .json
 * feeds. A bundle the target feed's folder lacks is copied next to it.
 */
async function promote(dir, opts) {
  if (!opts.from || !opts.to) die("appos promote needs --from <channel|feed.json> and --to <channel|feed.json>.");
  const root = pathArg(dir);
  const fromFile = feedFile(root, opts.from);
  const toFile = feedFile(root, opts.to);
  if (fromFile === toFile) die("--from and --to are the same feed.");
  if (!existsSync(fromFile)) die(`No feed at ${fromFile}.`);
  const from = readFeed(fromFile);
  const builds = from.versions.filter((v) => isBuild(v?.build));
  let entry;
  if (opts.buildNumber !== undefined) {
    const want = Number(opts.buildNumber);
    if (!isBuild(want)) die(`--build must be a whole number from 1 to ${MAX_BUILD}, got ${opts.buildNumber}.`);
    entry = builds.find((v) => v.build === want);
    if (!entry) die(`${basename(fromFile)} lists no build ${want}.`);
  } else {
    entry = sortEntries(builds)[0];
    if (!entry) die(`${basename(fromFile)} lists no builds.`);
  }
  if (typeof entry.src !== "string") die(`Build ${entry.build} has no src.`);
  const to = existsSync(toFile) ? readFeed(toFile) : { versions: [] };
  const same = to.versions.find((v) => v?.build === entry.build);
  if (same && same.hash !== entry.hash) die(`${basename(toFile)} already lists build ${entry.build} with another bundle.`);
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(entry.src);
  let copy = { ...entry };
  if (!absolute) {
    const source = resolve(dirname(fromFile), entry.src);
    if (!existsSync(source)) die(`${source} is missing; it is the bundle build ${entry.build} lists.`);
    const bytes = readFileSync(source);
    const hash = await innerHash(bytes);
    if (entry.hash && entry.hash !== hash) die(`${source} does not match the hash ${basename(fromFile)} lists for it.`);
    copy.hash = hash;
    const target = resolve(dirname(toFile), entry.src);
    if (target !== source) {
      if (existsSync(target) && !readFileSync(target).equals(bytes)) die(`${target} exists with other bytes.`);
      mkdirSync(dirname(target), { recursive: true });
      if (!existsSync(target)) writeFileSync(target, bytes);
    }
  }
  if (same) {
    console.log(`${basename(toFile)} already lists ${label(entry)}.`);
    return;
  }
  to.versions = sortEntries([copy, ...to.versions]);
  writeFeed(toFile, to);
  console.log(`Promoted ${label(entry)} from ${basename(fromFile)} to ${basename(toFile)} (not re-signed).`);
  const top = sortEntries(to.versions.filter((v) => isBuild(v?.build)))[0];
  if (top && top.build > entry.build) {
    console.log(`Note: ${basename(toFile)} already has build ${top.build}, so nobody on it moves to ${entry.build}.`);
  }
}

/** A feed file: a channel name in `root`, or a .json path from the current directory. */
function feedFile(root, value) {
  if (/\.json$/i.test(value)) return pathArg(value);
  if (!CHANNEL_NAME.test(value)) die(`"${value}" is not a channel name (like beta) or a .json feed.`);
  return join(root, value === "stable" ? "updates.json" : `updates-${value}.json`);
}

function readFeed(file) {
  let list;
  try {
    list = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    die(`${file} is not valid JSON; fix or remove it.`);
  }
  if (!list || typeof list !== "object" || !Array.isArray(list.versions)) die(`${file} is not { "versions": [...] }.`);
  return list;
}

function writeFeed(file, list) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
}

/** A signed bundle's hash (what feeds list as `hash`): an appOS bundle's build hash, a .swbn's SHA-512 of its .wbn. */
function innerHash(signed) {
  if (!isSigned(signed)) die("Not a signed bundle.");
  return bytesHash(signed);
}

/** The file extension a signed bundle is written with: .swbn only for Chrome's integrity block. */
const ext = (signed) => (isSwbn(signed) ? "swbn" : "wbn");

function keygen(target, opts) {
  const file = pathArg(target ?? "appos-signing.key");
  if (existsSync(file)) die(`${file} exists; not overwriting it.`);
  const did = opts.did ?? "did:web:example.com";
  const web = parseDid(did);
  if (web?.method !== "web") die(`"${did}" is not a did:web like did:web:example.com:apps:todo.`);
  const key = writeKey(file);
  const raw = rawPublicKey(key);
  console.log(`Private key: ${file} (mode 600). Keep it secret.`);
  console.log(`did:key:     ${didKeyFor(raw)}`);
  console.log(`Multikey:    ${multikey(raw)}`);
  console.log(`\nSigned as its did:key (the default), the app needs nothing published.`);
  console.log(`To publish it as ${did}, serve this at ${web.url}`);
  console.log(`(HTTPS, no redirects to other hosts):\n`);
  const vm = `${did}#appos`;
  console.log(
    JSON.stringify(
      {
        "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
        id: did,
        verificationMethod: [{ id: vm, type: "Multikey", controller: did, publicKeyMultibase: multikey(raw) }],
        assertionMethod: [vm],
      },
      null,
      2,
    ),
  );
  console.log(`\nThen: appos sign <dir> --key ${relative(typedIn, file) || file} --did ${did}`);
}

/**
 * A did:web or did:plc document must be readable from a browser: the app's sandbox reads it there, straight from its
 * host, so no server of appOS's learns which app runs (workers/dashboard/src/lib/swbn/did-fetch.ts). Refuses a host that doesn't send
 * the header; warns when nothing is served there yet. Returns the document's build floor (an AppOSUpdates entry's
 * minimumBuild, identity.ts buildFloorFromDidDocument), for checkDidFloor, and its feeds (updateFeedsFromDidDocument).
 */
async function checkDidCors(did) {
  const parsed = parseDid(did);
  if (!parsed || parsed.method === "key") return;
  const header = "Access-Control-Allow-Origin: *";
  let res;
  try {
    res = await fetch(parsed.url, {
      headers: { origin: "https://check.apps.auiusercontent.com", accept: "application/did+json, application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    die(`Could not read ${parsed.url} (${e instanceof Error ? e.message : e}). appOS reads it from the browser: it must be reachable over https, with no redirects, and send\n\n  ${header}\n`);
  }
  if (res.status === 404) {
    await res.body?.cancel().catch(() => {});
    console.error(`Warning: nothing is served at ${parsed.url} yet. Serve ${did}'s DID document there, with the header\n\n  ${header}\n`);
    return undefined;
  }
  if (res.headers.get("access-control-allow-origin") !== "*") {
    await res.body?.cancel().catch(() => {});
    die(`${parsed.url} must send the header\n\n  ${header}\n\nThe app's sandbox reads it from the browser to check who may sign ${did}: without it, the app doesn't install.`);
  }
  const doc = await res.json().catch(() => undefined);
  return { floor: buildFloorFromDidDocument(doc, did), feeds: updateFeedsFromDidDocument(doc, did) };
}

/**
 * Refuses build `build` of `did` below its DID document's floor (checkDidCors): every copy would refuse it, and while no
 * build at or above the floor is published, the app opens nowhere. A floor goes in the document only after such a build.
 */
function checkDidFloor(did, floor, build) {
  if (floor !== undefined && (build ?? 0) < floor) {
    die(`${did}'s DID document sets minimumBuild ${floor}, above this build (${build ?? "none"}): every copy would refuse it. Publish build ${floor} or higher, or lower the floor in the document.`);
  }
}

async function origin(did, opts) {
  if (!parseDid(did)) die(`"${did}" is not a supported DID (did:key, did:web or did:plc).`);
  const template = opts.sandbox ?? process.env.VITE_APPOS_SANDBOX_ORIGIN ?? "https://{key}.apps.auiusercontent.com";
  let parent;
  try {
    parent = new URL(opts.parent).origin;
  } catch {
    die("appos origin needs --parent <origin>: an app runs on an origin made for the page around it (https://example.com).");
  }
  console.log(template.replace("{key}", await labelIn(did, parent)));
  // A page that brings a salt (appOS does) runs it on labelInSalted(did, parent, salt): only that page knows it.
  console.error(`That is the app's origin inside ${parent}. A page with a salt (appOS) runs it on an origin only it knows: App info shows it.`);
}

/** Uploads a bundle to appOS's relay. Returns the HTTP status and its JSON. */
async function upload(bytes, slot, opts, { dev = false } = {}) {
  const url = appUrl(opts);
  const res = await fetch(`${url}/__appos/push?slot=${encodeURIComponent(slot)}${dev ? "&dev=1" : ""}`, {
    method: "POST",
    headers: { authorization: `Bearer ${findToken(opts.token)}`, "content-type": "application/webbundle" },
    body: bytes,
  }).catch((e) => die(`Could not reach appOS at ${url}: ${e.cause?.message ?? e.message}`));
  const text = await res.text();
  let out;
  try {
    out = JSON.parse(text);
  } catch {
    out = { message: text };
  }
  if (res.status !== 200 && res.status !== 202) die(`appOS: ${res.status} ${out.message ?? out.error ?? text}`);
  return { status: res.status, out };
}

async function signFor(path, bytes, declared, opts, variant) {
  if (isSigned(bytes)) return bytes;
  const key = opts.key ? readKey(pathArg(opts.key)) : devKey(path, variant);
  const did = resolveDid(opts.did, key, declared);
  if (!corsChecked.has(did)) corsChecked.set(did, await checkDidCors(did));
  const manifest = wbnManifest(bytes);
  checkBuilds(manifest?.json, manifest?.path ?? path);
  const own = manifest?.json.appos?.build;
  // The next build from the counter: when the manifest has none, and with the dev key on every signing (its saves
  // would share the manifest's own otherwise, and a copy refuses a second bundle under a build it ran).
  if (manifest && (own === undefined || !opts.key)) {
    const build = counterBuild(did, own);
    bytes = stamped(bytes, build);
    checkDidFloor(did, corsChecked.get(did)?.floor, build);
    console.error(`Signed as ${did}, build ${build}`);
  } else {
    if (manifest) checkDidFloor(did, corsChecked.get(did)?.floor, own);
    console.error(`Signed as ${did}`);
  }
  return signBundle(bytes, key, did);
}
/** DIDs whose document's host checkDidCors found readable (appos dev signs on every change), with their floors and feeds. */
const corsChecked = new Map();

async function push(target, opts) {
  const url = appUrl(opts);
  findToken(opts.token);
  let { path, bytes, slot, declared } = await load(target, opts);
  slot = opts.name ?? slot;
  bytes = await signFor(path, bytes, declared, opts);
  const { status, out } = await upload(bytes, slot, opts);
  if (status === 200) {
    console.log(`${out.status === "updated" ? "Updated" : "Installed"} ${out.name} → ${url}/apps/${out.appId}`);
  } else {
    console.log(out.message);
  }
}

// --- appos dev: push, open, then rebuild and push again on every change

/** Folders and files a change in which is not a source change. */
const OUTPUT = new Set(["node_modules", "dist", "build", "out", ".git"]);

/** Whether a changed path (relative to the app folder) should trigger a rebuild. */
function isSourceChange(rel) {
  if (!rel) return true;
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => OUTPUT.has(p) || (p.startsWith(".") && p.length > 1))) return false;
  return !/\.(s?wbn|tsbuildinfo|swp|tmp)$/i.test(rel) && !rel.endsWith("~");
}

/**
 * Runs `task` `ms` after the last `trigger()`. Never runs two at once: a
 * trigger during a run starts one more run after it.
 */
function coalesce(task, ms) {
  let timer;
  let running = false;
  let again = false;
  const fire = async () => {
    timer = undefined;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await task();
    } finally {
      running = false;
      if (again) {
        again = false;
        trigger();
      }
    }
  };
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(fire, ms);
  };
  return { trigger, cancel: () => clearTimeout(timer) };
}

/** Calls an appOS tool over MCP (it runs in the newest dashboard tab). */
async function callTool(name, args, opts) {
  const res = await fetch(`${appUrl(opts)}/__appos/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${findToken(opts.token)}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }).catch(() => undefined);
  const body = res?.ok ? await res.json().catch(() => undefined) : undefined;
  return body?.result && !body.result.isError ? body.result : undefined;
}

function openInBrowser(link) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  try {
    execFileSync(cmd, [link], { stdio: "ignore" });
  } catch {}
}

async function dev(target, opts) {
  const dir = pathArg(target);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) die("appos dev takes an app folder.");
  const url = appUrl(opts);
  findToken(opts.token);
  const slot = opts.name ?? `${basename(dir)}-dev`;
  const ms = 300;
  keepAlive = true;

  let lastHash;
  let opened = opts.open === false;
  let first = true;

  /** Opens the app in a tab of the newest dashboard, or the dashboard in a browser. */
  const open = async (appId) => {
    opened = true;
    if (await callTool("open_app", { appId }, opts)) console.log("Opened it in appOS.");
    else openInBrowser(`${url}/apps/${appId}`);
  };

  const cycle = async () => {
    const started = Date.now();
    try {
      if (!first) console.error(`\nChange in ${relative(typedIn, dir) || "."}: rebuilding…`);
      first = false;
      let { bytes: wbn, declared } = await load(dir, opts);
      const hash = crypto.createHash("sha256").update(wbn).digest("hex");
      if (hash === lastHash) {
        console.error("No change in the built app; not pushed.");
        return;
      }
      // The dev slot is an app of its own under the dev key, which no published DID's document lists: a manifest that
      // names one (did:web, did:plc) runs here as the key's did:key.
      if (!opts.key && !opts.did && declared && !declared.startsWith("did:key:")) {
        const did = didKeyFor(rawPublicKey(devKey(dir, "-dev")));
        const rewrite = manifestRewriter(wbn);
        if (!rewrite) die(`The manifest names ${declared}, which the dev key can't sign as, and it can't be changed in this bundle.`);
        wbn = Buffer.from(rewrite((manifest) => ({ ...manifest, appos: { ...manifest.appos, did } })));
        console.error(`${declared} runs in the dev slot as ${did}.`);
        declared = did;
      }
      const bytes = await signFor(dir, wbn, declared, opts, "-dev");
      let { status, out } = await upload(bytes, slot, opts, { dev: true });
      if (status === 202 && !opened) {
        // No appOS tab is open: open one, wait for it, then push again.
        console.log(`${out.message} Opening ${url} …`);
        openInBrowser(`${url}/`);
        for (let i = 0; i < 120 && !(await callTool("list_apps", {}, opts)); i++) await sleep(500);
        ({ status, out } = await upload(bytes, slot, opts, { dev: true }));
      }
      lastHash = hash;
      if (status !== 200) {
        console.log(out.message);
        return;
      }
      console.log(
        `${out.status === "updated" ? "Updated" : "Installed"} ${out.name} → ${url}/apps/${out.appId} (${Date.now() - started} ms)`,
      );
      if (!opened) await open(out.appId);
    } catch (error) {
      // Build or push failed: appOS keeps the last good version.
      console.error(`\nNot pushed: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
      console.error("appOS keeps the last good version. Watching for changes…");
    }
  };

  const runner = coalesce(cycle, ms);
  await cycle();
  const watcher = watch(dir, { recursive: true }, (_event, file) => {
    if (isSourceChange(file ? String(file) : "")) runner.trigger();
  });
  console.error(`Watching ${relative(typedIn, dir) || "."} for changes (Ctrl-C to stop).`);
  const stop = () => {
    runner.cancel();
    watcher.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Server secrets (workers/cloud/secrets.ts)

/**
 * The server env of a Next.js app's .env files (all but NEXT_PUBLIC_*), read with the app's own @next/env, the loader
 * `next build` reads them with: the same files, lines and values (the shell's value for a name they hold wins, as in
 * Next). `file`: only that file.
 */
function serverEnv(dir, file) {
  let nextEnv;
  try {
    const require = createRequire(join(dir, "package.json"));
    nextEnv = createRequire(require.resolve("next/package.json"))("@next/env");
  } catch {
    // Not a Next app: its .env file (or `file`), read as dotenv lines.
    return dotenv(file ?? join(dir, ".env"));
  }
  // @next/env parses nothing in a process whose env a Next already loaded.
  delete process.env.__NEXT_PROCESSED_ENV;
  let files;
  if (file) {
    if (!existsSync(file)) die(`No such file: ${file}`);
    files = [{ path: file, contents: readFileSync(file, "utf8"), env: {} }];
    nextEnv.processEnv(files, dir, console, true);
  } else files = nextEnv.loadEnvConfig(dir, false).loadedEnvFiles;
  // Highest priority first, as Next applies them.
  const values = {};
  for (const { env } of files) {
    for (const [k, v] of Object.entries(env)) if (!k.startsWith("NEXT_PUBLIC_") && !(k in values)) values[k] = v;
  }
  return values;
}

/**
 * A .env file's values, for an app without Next.js: NAME=value lines, `export ` before the name allowed, a value in
 * single or double quotes as written (double quotes read \n as a newline), # comments and blank lines skipped.
 */
function dotenv(file) {
  if (!existsSync(file)) die(`No such file: ${file}. appos secrets reads the app's .env, or the file --env names.`);
  const values = {};
  for (const [i, raw] of readFileSync(file, "utf8").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) die(`${file}:${i + 1}: not NAME=value.`);
    let value = m[2];
    if (/^"(.*)"$/.test(value)) value = value.slice(1, -1).replace(/\\n/g, "\n");
    else if (/^'(.*)'$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    if (!m[1].startsWith("NEXT_PUBLIC_")) values[m[1]] = value;
  }
  return values;
}

/**
 * Uploads the app server's env (workers/cloud/secrets.ts): their JSON, and a payload naming its SHA-256 signed with the
 * app's key: --key's, else the one Mint holds for the app (it sees the digest, never a value), signed in as for `pnpm app
 * publish` (appos login, or MINT_TOKEN). That Mint is --mint's, else the cloud's own when they go to the appOS cloud;
 * for any other host (a personal one) name it. The cloud replaces what it had.
 */
async function secrets(target, opts) {
  const dir = pathArg(target);
  const values = serverEnv(dir, opts.env && resolve(dir, opts.env));
  const key = opts.key && readKey(pathArg(opts.key));
  if (key && opts.mint) die("appos secrets signs with --key or through --mint, not both.");
  // The secrets are for the app's DID, its manifest's: never the key's by default when there is no build to read it from.
  const built = findBuilt(dir);
  if (!built && !(opts.did)) die(`appos secrets found no build of ${dir} to read the app's DID from its manifest: build it (appos pack ${target}), or name the DID with --did.`);
  const declared = built ? declaredDid(wbnManifest(pack(built, true))) : undefined;
  if (!key && opts.did && declared && opts.did !== declared) die(`The manifest's appos.did is ${declared} but --did is ${opts.did}.`);
  const did = key ? resolveDid(opts.did, key, declared) : (opts.did ?? declared);
  if (!key && !parseDid(did)) die(`"${did}" is not a supported DID.`);
  const cloud = (opts.cloud ?? siteOf()).replace(/\/+$/, "");
  const mint = key ? undefined : mintFor(opts.mint, cloud);
  const b64 = (b) => Buffer.from(b).toString("base64url");
  const text = Buffer.from(JSON.stringify(values));
  const payload = Buffer.from(JSON.stringify({ type: "appos-secrets", did, iat: Date.now(), sha256: crypto.createHash("sha256").update(text).digest("hex") }));
  const sig = key ? b64(crypto.sign(null, payload, key)) : await mintSecretsSig(payload, mint);
  const res = await fetch(`${cloud}/api/cloud/secrets/${encodeURIComponent(did)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: b64(payload), sig, values: b64(text) }),
  }).catch((e) => die(`Could not reach ${cloud}: ${e.cause?.message ?? e.message}`));
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) die(`The cloud refused the secrets: ${res.status} ${answer.message ?? answer.error ?? ""}`);
  const names = Object.keys(values);
  console.log(`${did}: ${names.length ? names.join(", ") : "no secrets"} set (revision ${answer.rev}).`);
}

/**
 * The Mint that signs: --mint (https, or http on this machine), else the appOS cloud's own when the secrets go there.
 * Never one inferred from another host: the sign-in goes to it.
 */
function mintFor(flag, cloud) {
  if (flag) {
    const u = URL.parse(flag);
    if (!u || !(u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))) die(`--mint is an https origin, not ${flag}.`);
    return u.origin;
  }
  if (URL.parse(cloud)?.origin === new URL(DEFAULT_CLOUD).origin) return new URL(DEFAULT_CLOUD).origin;
  die(`appos secrets without --key: name the Mint that holds the app's key with --mint <origin> (the appOS cloud's is ${DEFAULT_CLOUD}).`);
}

/** The secrets' signature from the Mint at `mint`, with the key it holds for the app (apps/mint/cli/sign-client.ts). */
async function mintSecretsSig(payload, mint) {
  try {
    return await signSecretsWithMint(payload, mint);
  } catch (e) {
    if (e instanceof SignedOut) die(`appos secrets without --key signs through Mint at ${mint}: sign in there first (appos login), or pass --key.`);
    if (e instanceof MintRefused && e.code === "not-held") die(`${e.message} Pass --key <keyfile> to sign with your own.`);
    die(`Mint at ${mint} didn't sign the secrets: ${e.message}`);
  }
}

// --- git's credential helper
//
// `git clone <appOS>/<handle>/<folders>/<name>.git` for a file shared with you: appOS answers 401, git asks this
// helper, and the helper signs in to that one file through appOS's OAuth server: the person allows it on appOS's own
// page (a browser), PKCE S256, a loopback redirect, `appos_via: "git"`. It keeps each file's tokens in
// ~/.config/appos/git/ (0600), refreshes them before they run out, and hands git the access token as the password
// (git sends Basic; appOS reads a file token there). It never prints a token or puts one in a URL. It is pinned to
// one appOS (--origin) and answers git about nothing else, so a helper entry that git runs for other hosts can't make
// it sign in or ask for consent anywhere else. `appos git-setup` points git at it for that origin.

const DEFAULT_CLOUD = "https://appos.assistant-ui.workers.dev";
/** appOS's site: APPOS_SITE when set and not empty, as the CLI reads it (packages/appos-cli/src/self-update.ts siteOf). */
const siteOf = () => process.env.APPOS_SITE || DEFAULT_CLOUD;
/** The user name git sends with the token; appOS reads only the password. */
const GIT_USERNAME = "appos";
/** A token with less than this left is refreshed first, so a clone or push that starts on it finishes on it. */
const GIT_MARGIN_MS = 5 * 60_000;
/** How long the helper waits for the person on appOS's consent page. */
const GIT_CONSENT_MS = 5 * 60_000;
/**
 * How long a git waits for another to finish signing in or refreshing. A holder keeps a lock at most the consent wait
 * plus three requests of 15 s (about 5:45); this outlasts that.
 */
const GIT_LOCK_WAIT_MS = GIT_CONSENT_MS + 2 * 60_000;
/**
 * A lock whose process is alive is never taken over for being slow, only past this: ten times the longest hold, so
 * by then the pid can only be another process's that reused it.
 */
const GIT_LOCK_REUSED_MS = 60 * 60_000;
/** A lock with no pid yet (its helper died between creating it and writing it) is taken over past this. */
const GIT_LOCK_BLANK_MS = 10_000;
/**
 * The helper's client_id: appOS's own git client, built into its OAuth server (workers/cloud/oauth.ts, APPOS_CLIENTS), whose
 * redirect URI is http://127.0.0.1/callback at any port (RFC 8252 §7.3).
 */
const GIT_CLIENT_ID = "appos-git";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

class GitError extends Error {}

const gitDir = () => join(homedir(), ".config", "appos", "git");
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const sha256Hex = (text) => crypto.createHash("sha256").update(text).digest("hex");

/** git's credential protocol: key=value lines, `key[]` for lists. */
function parseCredential(text) {
  const out = {};
  for (const line of text.split("\n")) {
    if (line === "") break;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq);
    const value = line.slice(eq + 1);
    if (key.endsWith("[]")) (out[key] ??= []).push(value);
    else out[key] = value;
  }
  return out;
}

/**
 * The one appOS the helper signs in to (--origin): an origin, https, or http on this machine (a local appOS).
 * Anything else throws, before git's request is even read.
 */
function pinnedOrigin(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    u = undefined;
  }
  const ok = u && u.origin === raw.replace(/\/+$/, "") && (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname)));
  if (!ok) throw new GitError("appos git-credential needs --origin <appOS origin>: https, or http to this machine. It signs in to that appOS only.");
  return u.origin;
}

/**
 * The repository git asks about, as appOS names the resource: the origin and the file's path plus `.git`, each
 * segment encoded as the cloud encodes it. Undefined for any origin but the pinned one: the helper never fetches
 * or opens a page anywhere else. git decodes the path before it sends it; it sends one only with
 * credential.useHttpPath, which `appos git-setup` sets.
 */
function gitTarget(cred, pinned) {
  const { protocol, host, path } = cred;
  if (!host || (protocol !== "https" && protocol !== "http")) return undefined;
  let origin;
  try {
    const u = new URL(`${protocol}://${host}`);
    if (u.username || u.password || u.pathname !== "/" || u.host !== host.toLowerCase()) return undefined;
    origin = u.origin;
  } catch {
    return undefined;
  }
  if (origin !== pinned) return undefined;
  if (!path) throw new GitError(`git didn't say which repository on ${host} it wants. Run appos git-setup ${origin}, which sets credential.useHttpPath.`);
  const segments = path.split("/").filter(Boolean);
  if (segments.length < 2 || segments.some((s) => s === "." || s === "..")) return undefined;
  const resource = `${origin}/${segments.map(encodeURIComponent).join("/")}`;
  return { origin, resource, file: join(gitDir(), `${sha256Hex(resource).slice(0, 40)}.json`) };
}

function mkdirPrivate(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** Writes a file only its owner reads (0600), whole: a reader never sees half of it. */
function writePrivate(file, text) {
  mkdirPrivate(dirname(file));
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** A file's tokens: { resource, issuer, client_id, access_token, expires_at (ms), refresh_token }. */
function readEntry(target) {
  const entry = readJson(target.file);
  return entry && entry.resource === target.resource ? entry : undefined;
}

const writeEntry = (target, entry) => writePrivate(target.file, `${JSON.stringify(entry)}\n`);
const fresh = (entry) => typeof entry?.access_token === "string" && entry.access_token !== "" && entry.expires_at - Date.now() > GIT_MARGIN_MS;

/** Thrown when this helper finds its lock is no longer its own: it goes back to waiting for one. */
class LostLock extends Error {}

/**
 * Runs `fn(owns)` holding the file's lock, so two gits never refresh one token at once: appOS takes a refresh token
 * once, and a second use of it ends the grant. The lock is `<file>.lock`, made with an exclusive create, holding
 * "<pid> <nonce>". `owns()` says whether it is still this helper's, for `fn` to check right before it spends a
 * refresh token. Undefined when another helper still holds it after `waitMs`.
 */
async function gitLocked(file, waitMs, fn) {
  mkdirPrivate(dirname(file));
  const lock = `${file}.lock`;
  const until = Date.now() + waitMs;
  for (;;) {
    const mine = `${process.pid} ${b64url(crypto.randomBytes(12))}\n`;
    try {
      writeFileSync(lock, mine, { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const seen = lockState(lock);
      if (seen?.stale) takeOver(lock, seen.text);
      else if (Date.now() > until) return undefined;
      else await sleep(200);
      continue;
    }
    const owns = () => {
      try {
        return readFileSync(lock, "utf8") === mine;
      } catch {
        return false;
      }
    };
    try {
      return { value: await fn(owns) };
    } catch (e) {
      if (!(e instanceof LostLock)) throw e;
    } finally {
      if (owns()) rmSync(lock, { force: true });
    }
  }
}

/**
 * A lock as found: its text, and whether it is stale. The pid comes first: a live holder's lock is not stale however
 * long its sign-in takes (only past GIT_LOCK_REUSED_MS, when the pid must be another process's). A dead holder's is.
 * Undefined when it is gone already.
 */
function lockState(lock) {
  let text;
  let age;
  try {
    text = readFileSync(lock, "utf8");
    age = Date.now() - statSync(lock).mtimeMs;
  } catch {
    return undefined;
  }
  const m = /^([1-9][0-9]*) \S+\n$/.exec(text);
  if (!m) return { text, stale: age > GIT_LOCK_BLANK_MS };
  let alive = true;
  try {
    process.kill(Number(m[1]), 0);
  } catch (e) {
    alive = e.code !== "ESRCH";
  }
  return { text, stale: !alive || age > GIT_LOCK_REUSED_MS };
}

/**
 * Takes a stale lock away, atomically: renames it to a name of this helper's own, then confirms it is the very lock
 * judged stale (its pid and nonce). If another helper had already taken it over and made its own, that one is put
 * back (a hard link, which never replaces a lock made since). The caller then makes its own with an exclusive create,
 * like everyone else.
 */
function takeOver(lock, seen) {
  const aside = `${lock}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.stale`;
  try {
    renameSync(lock, aside);
  } catch {
    return;
  }
  let moved;
  try {
    moved = readFileSync(aside, "utf8");
  } catch {
    moved = undefined;
  }
  if (moved !== seen) {
    try {
      linkSync(aside, lock);
    } catch {
      // Another lock was made meanwhile; the one moved aside finds it isn't its holder's any more (owns()).
    }
  }
  rmSync(aside, { force: true });
}

const gitFetch = (url, init = {}) =>
  fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000), ...init }).catch((e) => {
    throw new GitError(`Could not reach ${new URL(url).origin}: ${e.cause?.message ?? e.message}`);
  });

/** appOS's OAuth metadata (RFC 8414). Its issuer is the origin git talks to, and every endpoint is on it. */
async function gitAuthServer(origin) {
  const res = await gitFetch(`${origin}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" } });
  const meta = await res.json().catch(() => null);
  if (!res.ok || !meta || typeof meta !== "object") throw new GitError(`${origin} doesn't sign agents in (no OAuth metadata: ${res.status}).`);
  if (meta.issuer !== origin) throw new GitError(`${origin}'s OAuth metadata names another issuer.`);
  const on = (u) => {
    try {
      return new URL(u).origin === origin;
    } catch {
      return false;
    }
  };
  for (const k of ["authorization_endpoint", "token_endpoint"]) if (!on(meta[k])) throw new GitError(`${origin}'s ${k} is not on ${origin}.`);
  if (meta.revocation_endpoint !== undefined && !on(meta.revocation_endpoint)) throw new GitError(`${origin}'s revocation_endpoint is not on ${origin}.`);
  if (!Array.isArray(meta.code_challenge_methods_supported) || !meta.code_challenge_methods_supported.includes("S256")) {
    throw new GitError(`${origin} doesn't take PKCE S256.`);
  }
  return meta;
}

/** POSTs a form to the token endpoint: { ok, body } or appOS's refusal { ok: false, error, description }. */
async function gitTokenRequest(as, form) {
  const res = await gitFetch(as.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body && typeof body.access_token === "string" && /^bearer$/i.test(body.token_type) && Number.isFinite(body.expires_in)) {
    return { ok: true, body };
  }
  if (res.status >= 400 && res.status < 500 && typeof body?.error === "string") {
    return { ok: false, error: body.error, description: typeof body.error_description === "string" ? body.error_description : "" };
  }
  throw new GitError(`appOS's token endpoint answered ${res.status}.`);
}

/** A token response as the helper keeps it. A token git can't carry on one line is refused. */
function entryFrom(target, as, clientId, body) {
  const token = /^[\x21-\x7e]+$/;
  if (!token.test(body.access_token) || (body.refresh_token !== undefined && !token.test(body.refresh_token))) throw new GitError("appOS sent a token git can't carry.");
  return {
    resource: target.resource,
    issuer: as.issuer,
    client_id: clientId,
    access_token: body.access_token,
    expires_at: Date.now() + body.expires_in * 1000,
    ...(typeof body.refresh_token === "string" ? { refresh_token: body.refresh_token } : {}),
  };
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sameSecret = (a, b) => typeof a === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The loopback redirect (RFC 8252 §7.3): a server on 127.0.0.1 at a free port that waits for appOS to send the
 * browser back. Only a request with this sign-in's state counts, so another page can't end or answer it; the answer
 * must name appOS as its issuer (RFC 9207). `answer(url)` takes the same answer as a URL pasted by hand (gitSignIn).
 */
function loopback(state, issuer) {
  let settle;
  const code = new Promise((resolve, reject) => (settle = { resolve, reject }));
  code.catch(() => {});
  /** The redirect at `u`: what the browser is told, after settling the sign-in if it's this one's. */
  const answer = (u) => {
    if (u.pathname !== "/callback") return [404, "Not found."];
    const q = u.searchParams;
    if (!sameSecret(q.get("state"), state)) return [400, "This isn't the sign-in git is waiting for."];
    if (q.get("iss") !== issuer) {
      settle.reject(new GitError(`The sign-in came back from ${q.get("iss") ?? "a server that didn't say"}, not ${issuer}.`));
      return [400, "This sign-in came back from the wrong server. git won't use it."];
    }
    const error = q.get("error");
    if (error || !q.get("code")) {
      const why = q.get("error_description") || error || "no code";
      settle.reject(new GitError(`appOS didn't sign git in: ${why}`));
      return [200, `git isn't signed in: ${why}`];
    }
    settle.resolve(q.get("code"));
    return [200, "git is signed in. You can close this tab."];
  };
  const server = createServer((req, res) => {
    const [status, text] = req.method === "GET" ? answer(new URL(req.url ?? "/", "http://127.0.0.1")) : [404, "Not found."];
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'",
      "referrer-policy": "no-referrer",
    });
    res.end(`<!doctype html><meta charset="utf-8"><title>appOS</title><p>${escapeHtml(text)}</p>`);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const timer = setTimeout(() => settle.reject(new GitError(`No answer from appOS's page in ${GIT_CONSENT_MS / 60_000} minutes.`)), GIT_CONSENT_MS);
      resolve({
        port: server.address().port,
        code,
        answer,
        close() {
          clearTimeout(timer);
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

/**
 * Where no browser opens here (over SSH), the browser that allows git runs on another machine, and appOS sends it to a
 * 127.0.0.1 that isn't this one. So the person pastes the address it ends on, read from the terminal (git holds stdin
 * and stdout), and it counts as the loopback's own redirect would (`back.answer`). Lines that aren't this sign-in's
 * answer are said so and read again. No terminal (git run by an editor): the loopback alone. Its close() stops reading.
 */
function pastedRedirect(back) {
  const { port } = back;
  let fd;
  try {
    fd = openSync("/dev/tty", "r+");
  } catch {
    return { close() {} };
  }
  if (!isatty(fd)) {
    closeSync(fd);
    return { close() {} };
  }
  const input = new ReadStream(fd);
  const lines = createInterface({ input, crlfDelay: Infinity });
  console.error("If your browser is on another machine, it can't reach this one: once you allow git, paste the address it ends on here.");
  lines.on("line", (line) => {
    let u;
    try {
      u = new URL(line.trim());
    } catch {
      u = undefined;
    }
    if (!u || u.origin !== `http://127.0.0.1:${port}`) return console.error(`That isn't the address appOS sent your browser to (http://127.0.0.1:${port}/callback?…). Paste it again.`);
    const [status, text] = back.answer(u);
    if (status !== 200 || !u.searchParams.get("code")) console.error(text);
  });
  input.on("error", () => {});
  return {
    close() {
      lines.close();
      input.destroy();
    },
  };
}

/** Whether a browser can open here: not over SSH, not on a Linux without a display, not when told not to. */
function canOpenBrowser() {
  if (process.env.APPOS_NO_BROWSER || process.env.SSH_CONNECTION || process.env.SSH_TTY) return false;
  return process.platform !== "linux" || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}

/** Signs in to one file: the person allows git on appOS's page, then the code becomes tokens. */
async function gitSignIn(target, as) {
  const verifier = b64url(crypto.randomBytes(32));
  const state = b64url(crypto.randomBytes(24));
  const back = await loopback(state, as.issuer);
  try {
    const redirect = `http://127.0.0.1:${back.port}/callback`;
    const url = new URL(as.authorization_endpoint);
    const query = {
      response_type: "code",
      client_id: GIT_CLIENT_ID,
      redirect_uri: redirect,
      code_challenge: b64url(crypto.createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      resource: target.resource,
      state,
    };
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    console.error(`appOS: allow git to use ${target.resource} on this page:\n\n  ${url.href}\n`);
    let pasted = { close() {} };
    if (canOpenBrowser()) openInBrowser(url.href);
    else pasted = pastedRedirect(back);
    const code = await back.code.finally(() => pasted.close());
    const t = await gitTokenRequest(as, { grant_type: "authorization_code", code, client_id: GIT_CLIENT_ID, redirect_uri: redirect, code_verifier: verifier, resource: target.resource });
    if (!t.ok) throw new GitError(`appOS didn't sign git in: ${t.description || t.error}`);
    return entryFrom(target, as, GIT_CLIENT_ID, t.body);
  } finally {
    back.close();
  }
}

/** get: a token for the repository, from the cache, refreshed, or signed in for; nothing when it isn't appOS's. */
async function gitGet(cred, pinned) {
  const target = gitTarget(cred, pinned);
  if (!target) return;
  let entry = readEntry(target);
  if (!fresh(entry)) {
    const got = await gitLocked(target.file, GIT_LOCK_WAIT_MS, async (owns) => {
      // Another git may have refreshed or signed in while this one waited.
      let e = readEntry(target);
      if (fresh(e)) return e;
      const as = await gitAuthServer(target.origin);
      if (e?.refresh_token) {
        // A refresh token is spent once: only while the lock is still this helper's.
        if (!owns()) throw new LostLock();
        const t = await gitTokenRequest(as, { grant_type: "refresh_token", refresh_token: e.refresh_token, client_id: e.client_id, resource: target.resource });
        if (t.ok) {
          e = entryFrom(target, as, e.client_id, t.body);
          writeEntry(target, e);
          return e;
        }
        // Refused: drop the tokens only if they are still the ones it spent, never another git's newer ones.
        const now = readEntry(target);
        if (now?.refresh_token !== e.refresh_token && fresh(now)) return now;
        if (now?.refresh_token === e.refresh_token) rmSync(target.file, { force: true });
        console.error(`appOS: git's sign-in to ${target.resource} has ended (${t.description || t.error}).`);
      }
      if (!owns()) throw new LostLock();
      e = await gitSignIn(target, as);
      writeEntry(target, e);
      return e;
    });
    if (!got) throw new GitError("Another git is signing in to this repository. Try again in a moment.");
    entry = got.value;
  }
  process.stdout.write(`username=${GIT_USERNAME}\npassword=${entry.access_token}\npassword_expiry_utc=${Math.floor(entry.expires_at / 1000)}\n`);
}

/**
 * erase: git's answer to a 401 with the token it was given. The token this helper gave is dropped: one that ran out
 * is refreshed next time; one appOS refused while it was good means the grant is gone, so the refresh token goes too
 * and appOS is told (RFC 7009), so the file's Share sheet doesn't list an agent nobody holds. A token this helper
 * didn't give (another helper's, or one it has since replaced) leaves its tokens alone. Without a password (git
 * credential reject by hand), everything for the repository goes.
 */
async function gitErase(cred, pinned) {
  const target = gitTarget(cred, pinned);
  if (!target) return;
  await gitLocked(target.file, 10_000, async () => {
    const e = readEntry(target);
    if (!e) return;
    const given = cred.password;
    if (given !== undefined && given !== e.access_token) return;
    if (given !== undefined && e.expires_at <= Date.now()) {
      writeEntry(target, { ...e, access_token: "", expires_at: 0 });
      return;
    }
    rmSync(target.file, { force: true });
    if (!e.refresh_token) return;
    try {
      const as = await gitAuthServer(target.origin);
      if (as.revocation_endpoint) {
        await gitFetch(as.revocation_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: e.refresh_token, client_id: e.client_id }).toString(),
        });
      }
    } catch {
      // The tokens are gone here; appOS ends an unused grant in 30 days.
    }
  });
}

async function gitCredential(action, opts) {
  try {
    const pinned = pinnedOrigin(opts.origin ?? "");
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const cred = parseCredential(Buffer.concat(chunks).toString("utf8"));
    if (action === "get") await gitGet(cred, pinned);
    else if (action === "erase") await gitErase(cred, pinned);
    // store: git hands over what worked; the tokens are kept already. Any other action is a newer git's, ignored.
  } catch (e) {
    console.error(`appOS: ${e instanceof GitError ? e.message : `the git credential helper failed: ${e?.message ?? e}`}`);
    process.exit(1);
  }
}

const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

/** This Node as PATH names it (a stable link like /opt/homebrew/bin/node, not a versioned folder an upgrade removes). */
function nodePath() {
  const real = realpathSync(process.execPath);
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, process.platform === "win32" ? "node.exe" : "node");
    try {
      if (realpathSync(candidate) === real) return candidate;
    } catch {}
  }
  return process.execPath;
}

/** Whether a credential.<url>.* key's URL applies to some of `origin`'s URLs: same scheme and port, host by label (* is one label). */
function urlApplies(pattern, origin) {
  let p;
  try {
    p = new URL(pattern);
  } catch {
    return false;
  }
  const o = new URL(origin);
  if (p.protocol !== o.protocol || p.port !== o.port) return false;
  const want = p.hostname.split(".");
  const have = o.hostname.split(".");
  return want.length === have.length && want.every((label, i) => label === "*" || label === have[i]);
}

/**
 * The credential helpers git runs for `origin`, in its order (system, global, this repository's, …), as git builds the
 * list: each `credential.helper` or `credential.<url>.helper` that applies is added, and an empty one clears the list.
 */
function helpersFor(origin) {
  let out;
  try {
    out = execFileSync("git", ["config", "-z", "--list", "--show-scope"], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" });
  } catch {
    return [];
  }
  const parts = out.split("\0");
  let list = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i];
    const nl = parts[i + 1].indexOf("\n");
    const key = nl < 0 ? parts[i + 1] : parts[i + 1].slice(0, nl);
    const value = nl < 0 ? "" : parts[i + 1].slice(nl + 1);
    const generic = key === "credential.helper";
    const scoped = key.startsWith("credential.") && key.endsWith(".helper") && !generic && urlApplies(key.slice("credential.".length, -".helper".length), origin);
    if (!generic && !scoped) continue;
    if (value === "") list = [];
    else list.push({ scope, value });
  }
  return list;
}

/**
 * Points git (global config) at this helper for one appOS: a fresh `credential.<origin>` section at the end of the
 * global config, whose helper list starts empty (so a keychain helper set before it, such as the system's, never
 * sees appOS's tokens), then this helper pinned to the origin (--origin), then useHttpPath, since tokens are per file.
 * Running it again replaces the section and moves it last. A helper git runs after it (one set later in the global
 * config, or in a repository's) still gets git's `store`, with the token: it says which.
 */
function gitSetup(target) {
  const raw = (target ?? siteOf()).replace(/\/+$/, "");
  let u;
  try {
    u = new URL(raw);
  } catch {
    die(`${raw} is not a URL. Give appOS's origin, like ${DEFAULT_CLOUD}.`);
  }
  if (u.origin !== raw) die(`Give appOS's origin only, like ${DEFAULT_CLOUD}.`);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname))) die("git signs in to appOS over https (or http to this machine).");
  // The CLI that runs now, as git will run it: the script node started (this file is a module of it).
  const cli = realpathSync(process.argv[1] ?? fileURLToPath(import.meta.url));
  const helper = `!${shellQuote(nodePath())} ${shellQuote(cli)} git-credential --origin ${shellQuote(u.origin)}`;
  const key = `credential.${u.origin}`;
  const git = (...args) => execFileSync("git", ["config", "--global", ...args], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    git("--remove-section", key);
  } catch {
    // None yet.
  }
  git("--add", `${key}.helper`, "");
  git("--add", `${key}.helper`, helper);
  git(`${key}.useHttpPath`, "true");
  console.log(`git signs in to ${u.origin} through appOS now: the first clone, fetch or push of a file's repository`);
  console.log("opens appOS to allow it, once per file. Tokens are kept in ~/.config/appos/git/.");
  const list = helpersFor(u.origin);
  const mine = list.findIndex((h) => h.value === helper);
  const after = mine < 0 ? list : list.slice(mine + 1);
  if (mine < 0) console.error(`\nWarning: git doesn't run appOS's helper for ${u.origin}: a credential.helper set after it clears the list.`);
  for (const h of after) {
    console.error(`\nWarning: git also runs the credential helper "${h.value}" (${h.scope} config) for ${u.origin}, after appOS's.`);
    console.error("It gets git's store, with appOS's token, and may keep it. Set it for the hosts it's for (credential.<url>.helper),");
    console.error(`or remove it there; for the global config, running appos git-setup again puts appOS's section last.`);
  }
}

/**
 * One developer command, as `appos <command> …` runs it: argv is the command and its arguments. A command that fails
 * exits the process (die, usage); `appos dev` keeps it running.
 */
export async function devCommand(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "--version" || cmd === "version") {
    console.log(CLI_VERSION);
    process.exit(0);
  }
  const opts = parseArgs(rest, cmd);
  if (cmd === "push" && opts._.length === 1) await push(opts._[0], opts);
  else if (cmd === "dev" && opts._.length === 1) await dev(opts._[0], opts);
  else if (cmd === "sign" && opts._.length === 1) await sign(opts._[0], opts);
  else if (cmd === "resign" && opts._.length === 1) await resign(opts._[0], opts);
  else if (cmd === "pack" && opts._.length === 1) await packCmd(opts._[0], opts);
  else if (cmd === "publish" && opts._.length === 1) await publish(opts._[0], opts);
  else if (cmd === "promote" && opts._.length === 1) await promote(opts._[0], opts);
  else if (cmd === "prune" && opts._.length === 1) prune(opts._[0], opts);
  else if (cmd === "keygen" && opts._.length <= 1) keygen(opts._[0], opts);
  else if (cmd === "origin" && opts._.length === 1) await origin(opts._[0], opts);
  else if (cmd === "secrets" && opts._.length === 1) await secrets(opts._[0], opts);
  else if (cmd === "git-credential" && opts._.length === 1) await gitCredential(opts._[0], opts);
  else if (cmd === "git-setup" && opts._.length <= 1) gitSetup(opts._[0]);
  else if (!USAGE.includes(`  appos ${cmd} `)) usage();
  else misuse(`${cmd} takes ${cmd === "keygen" || cmd === "git-setup" ? "at most one argument" : "one argument"}, not ${opts._.length}.`, cmd);
}
