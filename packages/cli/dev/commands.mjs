// The Alto CLI's developer commands (`alto push`, `alto dev`, `alto publish` and the rest: arguments.mjs,
// `alto push --help`, the one list of them and their flags): sign apps, push them to a running Alto or serve them to
// one in dev mode. The CLI runs them through src/dev-tool.ts, which says whose copy runs: in an Alto checkout this
// file from source, with the app's own signing code (packages/app-bundle/src/swbn). Machines without this repo get the whole CLI as one file with that
// code built in and no dependencies (bundleCli):
//   curl -fsSL "$ALTO_URL/__alto/cli.mjs" -o alto.mjs && node alto.mjs push .
//
// A folder is built first if it has a package.json "build" script (or a
// vite.config.* when run from the Alto repo), then dist/ (or build/, out/,
// or the folder itself) is packed into a .wbn and signed in its own sections (swbn/integrity.ts signBundle).
// An app's identity is a DID: the key's own did:key by default, or a
// did:web / did:plc whose DID document lists the key. `push` signs with a
// key kept per folder in ~/.config/alto/keys/, so the app keeps its
// did:key, origin and data across pushes.
//
// Every bundle signed here has a build (alto.build; packages/app-bundle/src/swbn/release.ts): a copy runs no build
// below its floor, and a build number names one bundle. A manifest's own build stays; one without gets the next:
// publish takes 1 + the highest its live feeds and --out list, sign the same from the feeds the manifest names (else
// --build), and push and dev a counter kept beside the signing keys (dev's every save, its own build as well).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { manifestRewriter, packFiles, withBuild } from "../../app-bundle/src/pack.ts";
import { bundleMcpListingError } from "../../app-bundle/src/swbn/mcp-listing.ts";
import { isBuildOutput, packedFolder, readPage } from "../../sdk/src/build/pack-walk.ts";
import { manifestPath } from "../../app-bundle/src/swbn/boot-manifest.ts";
import { readWbn, wbnText } from "../../app-bundle/src/swbn/wbn.ts";
import { buildFloorFromDidDocument, didKeyFor, labelIn, parseDid, updateFeedsFromDidDocument } from "../../app-bundle/src/swbn/identity.ts";
import { bytesHash, isSigned, isWebBundle, signBundle as signApp } from "../../app-bundle/src/swbn/integrity.ts";
import { compressP384, toMultikey } from "../../app-bundle/src/swbn/keys.ts";
import { bundleModulesError, CHANNEL_NAME } from "../../app-bundle/src/swbn/manifest.ts";
import { platformFields, withPlatformFields } from "../../app-bundle/src/swbn/platform-key.ts";
import { MINT_HOST, MintRefused, signSecretsWithMint } from "../../../apps/mint/cli/sign-client.ts";
import { developerCommands, misuse } from "./arguments.mjs";
import { gitCredential } from "./git-credential.mjs";
import { LOOPBACK_HOSTS, canOpenBrowser, openInBrowser, sameSecret } from "./loopback.mjs";
import { readJson, writePrivate } from "./private-files.mjs";
import { SAFARI_BRIDGE_PATH, serveSafariBridge } from "./safari-bridge.mjs";
import { SignedOut } from "../src/auth.ts";
import { configDir } from "../src/config.ts";
import { installedDir } from "../src/edition.ts";
import { printable } from "../src/remote.ts";
import { DEFAULT_SITE, OLD_SITE, signedInSite, siteOf } from "../src/site.ts";
import { asRelease, compareReleases, isDisplayVersion, MAX_BUILD, minimumBuildError, parseBuild, releaseLabel, sameRelease } from "../../app-bundle/src/swbn/release.ts";

/**
 * The Alto repo these commands look in for .alto-token, its Vite and its Next adapter, as scripts/alto.mjs's
 * `resolve(here, "..")` did before they moved here. Run from source (an Alto checkout),
 * this file is packages/cli/dev/commands.mjs, and the repo is three folders up. Built into the
 * one-file CLI (the dev server's /__alto/cli.mjs, an install's dev-tool/alto.mjs), it is the folder above that file's,
 * as it was for that file before: never the folder that holds the install. Where it holds no repo, nothing is found
 * there, and the token comes from the flag, $ALTO_TOKEN or the folder the command runs in (findToken).
 */
const repo = (() => {
  const file = fileURLToPath(import.meta.url);
  const fromSource = file.split(sep).slice(-4).join("/") === "packages/cli/dev/commands.mjs";
  return resolve(dirname(file), fromSource ? "../../.." : "..");
})();
/** The folder the command was typed in: pnpm runs this script in the repo root and names that folder INIT_CWD. */
const typedIn = process.env.INIT_CWD ?? process.cwd();
/** A path argument, as typed in that folder. */
const pathArg = (path) => resolve(typedIn, path);
/** Set by `alto dev`: errors throw (and the watch goes on) instead of exiting. */
let keepAlive = false;

function die(message) {
  if (keepAlive) throw new Error(message);
  console.error(printable(message));
  process.exit(1);
}

function serverLine(text) {
  console.log(process.stdout.isTTY && typeof text === "string" ? printable(text) : text);
}

function findToken(flag) {
  if (flag) return flag;
  if (process.env.ALTO_TOKEN) return process.env.ALTO_TOKEN.trim();
  for (const dir of [repo, process.cwd()]) {
    const f = join(dir, ".alto-token");
    if (existsSync(f)) return readFileSync(f, "utf8").trim();
  }
  die("No token. Pass --token, set ALTO_TOKEN, or put it in .alto-token in this folder (Alto's dev server writes one at its repo's root).");
}

function run(cmd, args, cwd, env) {
  console.error(`$ ${[cmd, ...args].join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], env: env ? { ...process.env, ...env } : undefined });
}

/** A Next.js app: its build runs with Alto's adapter, which writes <distDir>/cache/alto/. */
function isNext(dir, pkg) {
  return ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs"].some((f) => existsSync(join(dir, f))) || !!(pkg?.dependencies?.next ?? pkg?.devDependencies?.next);
}

let adapterPath;
/**
 * @alto-os/sdk's Next.js adapter for the app in `dir`: in an Alto checkout, built from its source first (once a
 * run), so it is never out of date; else (the CLI as installed) the app's own install of it.
 */
function nextAdapter(dir) {
  if (existsSync(resolve(repo, "packages/sdk/src/next/adapter.ts"))) {
    if (!adapterPath) {
      run("pnpm", ["client:build"], repo);
      adapterPath = resolve(repo, "packages/sdk/dist/next.js");
    }
    return adapterPath;
  }
  try {
    return createRequire(join(dir, "package.json")).resolve("@alto-os/sdk/next");
  } catch {
    die(`${dir} has no @alto-os/sdk to build it for Alto with: add it (npm i -D @alto-os/sdk).`);
  }
}

/** The app folder the last Next build for Alto in `dir` named (node_modules/.alto/next.json), if it is still there. */
function nextBuilt(dir) {
  try {
    const { app } = JSON.parse(readFileSync(join(dir, "node_modules/.alto/next.json"), "utf8"));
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
      run(cmd, args, dir, { NEXT_ADAPTER_PATH: nextAdapter(dir), ALTO_OUT: join(dir, "node_modules/.alto/next.wbn") });
      return nextBuilt(dir) ?? die(`next build in ${dir} named no Alto app it wrote (node_modules/.alto/next.json).`);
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
  // Example apps in the Alto repo have a vite.config.ts and use the repo's Vite.
  const config = ["vite.config.ts", "vite.config.js", "vite.config.mjs"]
    .map((f) => join(dir, f))
    .find(existsSync);
  const vite = resolve(repo, "node_modules/vite/bin/vite.js");
  if (config && existsSync(vite)) run(process.execPath, [vite, "build", "--config", config, "--logLevel", "warn"], dir);
}

/** Where a build writes the app but Next's (whose distDir varies, so its build names its folder): the alto() Vite plugin's stage, and the usual folders. */
const BUILT = ["node_modules/.alto/dist", "dist", "build", "out"];

/**
 * The built app in `dir`, or undefined: for a Next app, only the folder its last build for Alto named
 * (node_modules/.alto/next.json); else, of BUILT's folders with an index.html, the one with the file written last, the
 * last build's (an app that dropped the alto() plugin, or took it up, leaves the other behind). The one place a command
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
    if (e.isFile() && !/\.wbn$/i.test(e.name)) at = Math.max(at, statSync(join(e.parentPath, e.name)).ctimeMs);
  }
  return at;
}

/** Whether the page in `root` is unbuilt source: its index.html loads a script Vite would compile (/src/main.tsx). */
function isSource(root) {
  const html = new TextDecoder().decode(readPage(join(root, "index.html")));
  return /<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]+\.(?:tsx?|jsx|mts|cts)(?:[?#][^"'\s>]*)?["'\s>]/i.test(html);
}

/** The built app in `dir`: findBuilt's, else `dir` itself with an index.html. */
function appRoot(dir) {
  const root = findBuilt(dir) ?? (existsSync(join(dir, "index.html")) ? dir : undefined);
  if (root && isSource(root)) die(`${join(root, "index.html")} loads unbuilt source (a .ts, .tsx or .jsx script): build the app first, or name its build's folder.`);
  if (root) return root;
  die(`No index.html in ${dir} (or its ${BUILT.map((d) => `${d}/`).join(", ")}; a Next app's build for Alto names its folder in node_modules/.alto/next.json).`);
}

function slotFor(dir, manifest) {
  const m = manifest?.json;
  return m?.short_name || m?.name ? String(m.short_name || m.name) : basename(dir);
}

/** manifest.alto.did of a manifest wbnManifest found, if set. */
function declaredDid(manifest) {
  const did = platformFields(manifest?.json)?.did;
  if (did === undefined) return undefined;
  if (typeof did !== "string") die(`${manifest.path}: alto.did must be a string.`);
  return did;
}

// --- Signed bundles: packages/app-bundle/src/swbn/integrity.ts writes and reads them, identity.ts and keys.ts name their DIDs
// (imported above)

/** Extracts Alto's PublicKey ({ type: "p384" | "ed25519", raw }) from a Node private key. */
function publicKeyOf(privateKey) {
  if (privateKey.asymmetricKeyType === "ec") {
    const jwk = crypto.createPublicKey(privateKey).export({ format: "jwk" });
    if (jwk.crv !== "P-384") die(`Unsupported EC curve "${jwk.crv}"; use P-384.`);
    const uncompressed = new Uint8Array(97);
    uncompressed[0] = 0x04;
    uncompressed.set(Buffer.from(jwk.x, "base64url"), 1);
    uncompressed.set(Buffer.from(jwk.y, "base64url"), 49);
    return { type: "p384", raw: compressP384(uncompressed) };
  }
  if (privateKey.asymmetricKeyType === "ed25519") {
    return { type: "ed25519", raw: new Uint8Array(Buffer.from(crypto.createPublicKey(privateKey).export({ format: "jwk" }).x, "base64url")) };
  }
  die(`Unsupported key type "${privateKey.asymmetricKeyType}"; use a P-384 private key.`);
}

const multikey = (pub) => toMultikey(pub);

function readKey(file) {
  if (!existsSync(file)) die(`No key file at ${file}. Make one with: alto keygen ${file}`);
  const key = crypto.createPrivateKey(readFileSync(file));
  publicKeyOf(key);
  return key;
}

function writeKey(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
  return privateKey;
}

/**
 * Signs a .wbn as `id` with the app's signBundle (packages/app-bundle/src/swbn/integrity.ts): every file hashed in
 * the bundle, so it loads by range from any static host that answers Range requests.
 */
async function signBundle(wbn, privateKey, id) {
  if (!isWebBundle(wbn)) die("Not a Web Bundle (.wbn).");
  const key = publicKeyOf(privateKey);
  const signer = {
    key,
    sign: async (data) =>
      key.type === "p384"
        ? new Uint8Array(crypto.sign("sha384", data, { key: privateKey, dsaEncoding: "ieee-p1363" }))
        : new Uint8Array(crypto.sign(null, data, privateKey)),
  };
  try {
    return Buffer.from(await signApp(wbn, id, [signer]));
  } catch (error) {
    die(error instanceof Error ? error.message : String(error));
  }
}

/** --did, else the manifest's alto.did, else the key's own did:key. */
function resolveDid(flag, privateKey, declared) {
  const pub = publicKeyOf(privateKey);
  const own = didKeyFor(pub);
  if (flag && declared && flag !== declared) {
    die(`The manifest's alto.did is ${declared} but --did is ${flag}; Alto refuses bundles where they differ.`);
  }
  const did = flag ?? declared ?? own;
  if (!parseDid(did)) die(`"${did}" is not a supported DID. Use did:web:<host>[:path], did:plc:…, or leave --did off for ${own}.`);
  if (did.startsWith("did:key:") && did !== own) die(`${did} is a different key; this key signs as ${own}.`);
  return did;
}

/** Where push and dev keep the keys they make, and their build counters: ~/.config/alto/keys. */
function keysDir() {
  return join(configDir(), "keys");
}

/**
 * The stable dev key for a folder or file: ~/.config/alto/keys/<name>-<hash>.pem.
 * `alto dev` uses its own (<name>-dev-<hash>.pem), so the dev slot is a
 * separate app, with its own origin and data, from what `alto push` installs.
 */
function devKeyFile(path, variant = "") {
  const dir = keysDir();
  const tag = crypto.createHash("sha256").update(resolve(path)).digest("hex").slice(0, 12);
  const name = basename(path).replace(/\.wbn$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 40) || "app";
  return join(dir, `${name}${variant}-${tag}.pem`);
}

function devKey(path, variant) {
  const file = devKeyFile(path, variant);
  // An Ed25519 key made before Dec 19, 2026 stays: it is the app's did:key, so a new key would be another app, with
  // none of its data. New keys are P-384 (writeKey).
  if (existsSync(file)) return readKey(file);
  console.error(`New signing key for ${basename(path)}: ${file}`);
  return writeKey(file);
}

// --- Builds: every bundle signed here has one (alto.build)

/**
 * The manifest of a .wbn, as { path, json }: the file its primary page links (boot-manifest.ts manifestPath), the only
 * place Alto reads a new build's manifest from. Without one Alto can read, { why }: what a command that needs it says.
 */
function readManifest(wbn) {
  const wbnRead = readWbn(wbn);
  const { primary } = wbnRead;
  const read = wbnText(wbnRead);
  const html = read(primary ?? "/") ?? read("/index.html");
  if (html === undefined) return { why: "The app has no index.html, whose link names its web app manifest." };
  const path = manifestPath(html, primary ?? "/");
  if (!path) {
    return { why: 'The app\'s index.html links no web app manifest. Put <link rel="manifest" href="/manifest.webmanifest"> in its <head> and that file beside it, then build or pack the app again. (alto-sdk pack adds the link since @alto-os/sdk 0.0.11.)' };
  }
  const text = read(path);
  if (text === undefined) return { why: `The app's index.html links the web app manifest ${path}, but that file isn't in the app. Add it, or link the one the app has.` };
  try {
    const json = JSON.parse(text);
    return json && typeof json === "object" && !Array.isArray(json) ? { path, json } : { why: `The app's web app manifest ${path} isn't a JSON object ({ "name": … }).` };
  } catch (e) {
    return { why: `The app's web app manifest ${path} isn't valid JSON: ${e.message}` };
  }
}

/** readManifest's { path, json }, or undefined. */
function wbnManifest(wbn) {
  const found = readManifest(wbn);
  return found.why === undefined ? found : undefined;
}

/**
 * Refuses a manifest whose alto.build or alto.minimumBuild Alto would refuse (release.ts): before anything is
 * signed, as the sandbox would after.
 */
function checkBuilds(json, where) {
  const build = platformFields(json)?.build;
  if (build !== undefined && !isBuild(build)) die(`${where}: alto.build must be a whole number from 1 to ${MAX_BUILD}, got ${JSON.stringify(build)}.`);
  const problem = minimumBuildError(platformFields(json)?.minimumBuild, build);
  if (problem) die(`${where}: ${problem}`);
}

/** The .wbn `wbn`, which has a manifest, with its alto.build set to `build` (pack.ts withBuild); dies for one alto didn't pack. */
function stamped(wbn, build) {
  const out = withBuild(wbn, build);
  if (!out) die("This .wbn wasn't packed by alto, so its manifest can't be given a build here. Put alto.build in its manifest, or sign its folder.");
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

/** The feeds a manifest names (alto.update, alto.channels), as [what, url]. */
function feedUrls(json) {
  const alto = platformFields(json);
  const channels = alto?.channels && typeof alto.channels === "object" ? alto.channels : {};
  return [["alto.update", alto?.update], ...Object.entries(channels).map(([n, u]) => [`alto.channels.${n}`, u])].filter(([, u]) => typeof u === "string");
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

/** Packs a folder into a .wbn with the app's own packer (packages/app-bundle/src/pack.ts). `built`: `root` is a build's output (appRoot). */
function pack(root, built) {
  const files = packedFolder(root, built);
  console.error(`Packing ${files.length} files from ${relative(typedIn, root) || "."}`);
  return Buffer.from(packFiles(files));
}

function appUrl(opts) {
  return (opts.url ?? process.env.ALTO_URL ?? "http://localhost:10031").replace(/\/+$/, "");
}

/** Reads a target into a .wbn: a file as it is (signed or not), a folder built and packed. */
async function load(target, opts) {
  const path = pathArg(target);
  if (!existsSync(path)) die(`Not found: ${path}`);
  if (statSync(path).isFile()) {
    if (!/\.wbn$/i.test(path)) misuse(`${target} is not a folder or a .wbn.`);
    const bytes = readFileSync(path);
    // A signed .wbn is sent as it is signed; an unsigned one is read like a packed folder.
    const manifest = isSigned(bytes) ? undefined : wbnManifest(bytes);
    return { path, bytes, slot: basename(path).replace(/\.wbn$/i, ""), declared: declaredDid(manifest), manifest };
  }
  const root = (opts.build && build(path)) || appRoot(path);
  const bytes = pack(root, isBuildOutput(root, path));
  // Here and not in pack: `alto secrets` packs a build only to read its DID.
  const wrong = bundleModulesError(bytes) ?? bundleMcpListingError(bytes);
  if (wrong) die(wrong);
  const manifest = wbnManifest(bytes);
  return { path, bytes, slot: slotFor(path, manifest), declared: declaredDid(manifest), manifest };
}

/**
 * Signs a folder as `<folder>.wbn`, or an unsigned app.wbn as app.signed.wbn beside it: the input is often the only
 * copy, so only --in-place writes over it. --out names another file.
 */
async function sign(target, opts) {
  if (opts.inPlace && opts.out) misuse("--in-place writes over the .wbn it signs, so it takes no --out.", "sign");
  if (!opts.key) die("alto sign needs --key <keyfile> (make one with alto keygen).");
  let { path, bytes, declared, manifest } = await load(target, opts);
  const file = statSync(path).isFile();
  if (opts.inPlace && !file) misuse(`--in-place is for a .wbn file, and ${target} is a folder: it is signed as ${basename(path)}.wbn.`, "sign");
  if (isSigned(bytes)) die(`${target} is already signed.`);
  const key = readKey(pathArg(opts.key));
  const did = resolveDid(opts.did, key, declared);
  if (!manifest) die(readManifest(bytes).why);
  checkBuilds(manifest.json, manifest.path);
  const own = platformFields(manifest.json)?.build;
  const given = opts.buildNumber === undefined ? undefined : Number(opts.buildNumber);
  if (given !== undefined && !isBuild(given)) die(`--build must be a whole number from 1 to ${MAX_BUILD}, got ${opts.buildNumber}.`);
  if (given !== undefined && own !== undefined && given !== own) die(`The manifest's alto.build is ${own}; --build ${given} differs.`);
  if (own === undefined) {
    // The manifest's own build stays; one without takes --build, else 1 + what its feeds list.
    const build = given ?? (await nextFromFeeds(manifest.json));
    if (build === undefined) die(`${target} has no alto.build and names no update feed: pass --build <n>, a whole number above every build of it before.`);
    bytes = stamped(bytes, build);
    console.error(`Build ${build}`);
  }
  const signed = await signBundle(bytes, key, did);
  const out = opts.out ? pathArg(opts.out) : opts.inPlace ? path : file ? path.replace(/\.wbn$/i, ".signed.wbn") : `${path.replace(/\/+$/, "")}.wbn`;
  writeFileSync(out, signed);
  console.log(`Signed as ${did} → ${relative(typedIn, out) || out}`);
  const pub = publicKeyOf(key);
  const label = pub.type === "p384" ? "P-384 Multikey" : "Ed25519 Multikey";
  if (did.startsWith("did:plc:")) {
    console.log(`The DID document must list ${multikey(pub)} (${label}) at ${did}#alto: set verificationMethods.alto to ${didKeyFor(pub)} in a PLC operation.`);
  } else if (!did.startsWith("did:key:")) {
    console.log(`The DID document must list ${multikey(pub)} (${label}) in its assertionMethod.`);
  }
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

// --- Publishing updates (see packages/app-bundle/src/swbn/updates.ts for the format)

// packages/app-bundle/src/swbn/release.ts orders builds (imported above): "version" is display text and the integer alto.build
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
 * What publish says when the built manifest has no version: the file to put it in. A manifest the source lacks is the
 * build's own (packages/sdk/src/build/default-manifest.ts: the alto() Vite plugin's or withAlto's), which the next build writes
 * again, so there the app gets one to edit: public/manifest.webmanifest, which both take instead.
 */
function noVersion(dir, { path, json }) {
  const need = `The app's web app manifest has no "version", the release's name people see (1 to 64 characters; package.json's isn't read).`;
  const source = [`public${path}`, path.slice(1)].find((f) => existsSync(join(dir, f)));
  if (source) return `${need} Add a top-level "version" to ${relative(typedIn, join(dir, source))}.`;
  const generated = path === "/manifest.webmanifest" && existsSync(join(dir, "package.json")) && Object.keys(json).every((k) => ["name", "start_url", "alto"].includes(k));
  if (!generated) return `${need} The build has it at ${path}: add a top-level "version" where the app's source makes that file.`;
  const { alto, ...own } = json;
  return `${need} The build made this manifest, because the app has none of its own. Create ${relative(typedIn, join(dir, "public/manifest.webmanifest"))} with ${JSON.stringify(own)} and a "version" of your choice, then publish again.`;
}

/**
 * Signs a folder as `<name>-<version>-<build>.wbn` in --out and adds it to
 * the channel's feed there (made if missing): updates.json for stable (the
 * manifest's alto.update), updates-<channel>.json for --channel <name>
 * (or the file name of alto.channels[<name>]). Upload the folder's
 * contents to where those URLs point. With --keep <n>, the feed is then
 * pruned to its newest n builds (pruneFeeds).
 */
async function publish(target, opts) {
  if (!opts.key) die("alto publish needs --key <keyfile> (make one with alto keygen).");
  if (!opts.out) die("alto publish needs --out <dir> (where the signed bundles and updates.json live).");
  const keep = opts.keep === undefined ? undefined : keepCount(opts.keep);
  if (!existsSync(pathArg(target)) || !statSync(pathArg(target)).isDirectory()) {
    die("alto publish takes an app folder.");
  }
  let { bytes, declared, manifest, slot } = await load(target, opts);
  if (!manifest) die(readManifest(bytes).why);
  const version = manifest.json.version;
  checkBuilds(manifest.json, manifest.path);
  let build = platformFields(manifest.json)?.build;
  if (version === undefined) die(noVersion(pathArg(target), manifest));
  if (!isDisplayVersion(version)) {
    die(`${manifest.path}: "version" must be 1 to 64 characters, got ${JSON.stringify(version)}.`);
  }
  const channel = opts.channel ?? "stable";
  if (!CHANNEL_NAME.test(channel)) die(`--channel must be a name like beta, got ${channel}.`);
  const update = platformFields(manifest.json)?.update;
  const channels = platformFields(manifest.json)?.channels ?? {};
  const feedUrl = channel === "stable" ? update : channels[channel];
  if (update === undefined) {
    console.error(`Warning: ${manifest.path} has no alto.update, so installed copies won't look for updates.`);
  }
  for (const [what, url] of [["alto.update", update], ...Object.entries(channels).map(([n, u]) => [`alto.channels.${n}`, u])]) {
    // http only for local feeds (VITE_ALTO_DEV_UPDATE_ORIGINS in a dev dashboard).
    if (url !== undefined && (typeof url !== "string" || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url))) {
      die(`${manifest.path}: ${what} must be an https URL.`);
    }
  }
  if (channel !== "stable" && feedUrl === undefined) {
    console.error(`Warning: ${manifest.path} lists no alto.channels.${channel}, so App info won't offer it (a custom feed URL still works).`);
  }
  const key = readKey(pathArg(opts.key));
  const did = resolveDid(opts.did, key, declared);
  const { floor, feeds = [] } = (await checkDidCors(did)) ?? {};
  // Copies follow the DID document's feed (identity.ts followedFeed): alto.update only when it names none.
  if (feeds.length && update !== undefined && feeds[0] !== update) {
    console.error(printable(`Warning: ${did}'s DID document names the feed ${feeds[0]}, which copies follow, not alto.update (${update}). List the same one in both, or upload to the DID's.`));
  }
  const name = String(slot).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "app";
  const outDir = pathArg(opts.out);
  mkdirSync(outDir, { recursive: true });
  const urlName = opts.feed || (typeof feedUrl === "string" && /\.json$/.test(new URL(feedUrl).pathname)
    ? basename(new URL(feedUrl).pathname)
    : channel === "stable" ? "updates.json" : `updates-${channel}.json`);
  // An older CLI left the feed under the URL's escaped name: its versions go on in listFile.
  const oldFile = resolve(outDir, urlName);
  const listFile = opts.feed ? oldFile : join(outDir, feedName(urlName));
  const source = !existsSync(listFile) && existsSync(oldFile) ? oldFile : listFile;
  const list = existsSync(source) ? readFeed(source) : { versions: [] };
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
  if (top && top.build > build) die(`${basename(source)} already has build ${top.build}. Builds only go up: use ${top.build + 1} or more.`);
  if (top && top.build === build) die(`${basename(source)} already has build ${build}: a build number names one bundle. Use ${build + 1}.`);
  for (const feed of feedsIn(outDir)) {
    if (feed.file === listFile) continue;
    const other = feed.list.versions.find((v) => v?.build === build);
    if (other) die(`${basename(feed.file)} already has build ${build}. Use a new build, or alto promote to list that one here.`);
  }
  const safe = String(version).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "v";
  const signed = await signBundle(bytes, key, did);
  const file = `${name}-${safe}-${build}.wbn`;
  const out = join(outDir, file);
  if (existsSync(out)) die(`${out} exists. Raise alto.build (installed copies only take higher builds).`);
  writeFileSync(out, signed);

  list.versions = sortEntries([
    // hash: the bundle's hash (verify.ts bundleHash), so the Alto cloud can use a copy it holds.
    { version, build, src: file, hash: await innerHash(signed) },
    ...list.versions.filter((v) => !sameEntry(v, { version, build })),
  ]);
  writeFeed(listFile, list);
  console.log(`Signed ${name} ${label({ version, build })} as ${did} → ${relative(typedIn, out) || out}`);
  console.log(`${basename(listFile)} lists ${list.versions.length} version${list.versions.length === 1 ? "" : "s"}: ${list.versions.map(label).join(", ")}`);
  if (source !== listFile) console.log(`${basename(listFile)} takes over from ${basename(source)}, which stays as it was: a server looks for the decoded name.`);
  if (keep !== undefined) pruneFeeds([listFile], keep);
  if (typeof feedUrl === "string") {
    console.log(`Upload ${relative(typedIn, outDir) || outDir}/ so that ${feedUrl} is its ${basename(listFile)}.`);
  }
}

/**
 * The file a server looks for when a URL ends in `name`: it decodes the % escapes. A name stays as the URL has it when it
 * can't be decoded, or when that gives a character some system has in no file name.
 */
function feedName(name) {
  try {
    const plain = decodeURIComponent(name);
    return /[/\\:*?"<>|\0-\x1f]/.test(plain) ? name : plain;
  } catch {
    return name;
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
 * (workers/dashboard/src/apps/bundles/hosted.ts) reads its build's file by range: a session open as a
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
  if (opts.keep === undefined) die("alto prune needs --keep <n> (how many of the newest builds each feed keeps).");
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
  if (!opts.from || !opts.to) die("alto promote needs --from <channel|feed.json> and --to <channel|feed.json>.");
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

/** A signed bundle's hash (what feeds list as `hash`): its build hash. */
function innerHash(signed) {
  if (!isSigned(signed)) die("Not a signed bundle.");
  return bytesHash(signed);
}

function keygen(target, opts) {
  const file = pathArg(target ?? "alto-signing.key");
  if (existsSync(file)) die(`${file} exists; not overwriting it.`);
  const did = opts.did ?? "did:web:example.com";
  const web = parseDid(did);
  if (web?.method !== "web") die(`"${did}" is not a did:web like did:web:example.com:apps:todo.`);
  const key = writeKey(file);
  const pub = publicKeyOf(key);
  console.log(`Private key: ${file} (mode 600). Keep it secret.`);
  console.log(`did:key:     ${didKeyFor(pub)}`);
  console.log(`Multikey:    ${multikey(pub)}`);
  console.log(`\nSigned as its did:key (the default), the app needs nothing published.`);
  console.log(`To publish it as ${did}, serve this at ${web.url}`);
  console.log(`(HTTPS, no redirects to other hosts):\n`);
  const vm = `${did}#alto`;
  console.log(
    JSON.stringify(
      {
        "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
        id: did,
        verificationMethod: [{ id: vm, type: "Multikey", controller: did, publicKeyMultibase: multikey(pub) }],
        assertionMethod: [vm],
      },
      null,
      2,
    ),
  );
  console.log(`\nThen: alto sign <dir> --key ${relative(typedIn, file) || file} --did ${did}`);
}

/**
 * A did:web or did:plc document must be readable from a browser: the app's sandbox reads it there, straight from its
 * host, so no server of Alto's learns which app runs (packages/app-bundle/src/swbn/did-fetch.ts). Refuses a host that doesn't send
 * the header; warns when nothing is served there yet. Returns the document's build floor (an AltoUpdates entry's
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
    die(`Could not read ${parsed.url} (${e instanceof Error ? e.message : e}). Alto reads it from the browser: it must be reachable over https, with no redirects, and send\n\n  ${header}\n`);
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
  const template = opts.sandbox ?? process.env.VITE_ALTO_SANDBOX_ORIGIN ?? "https://{key}.apps.auiusercontent.com";
  let parent;
  try {
    parent = new URL(opts.parent).origin;
  } catch {
    die("alto origin needs --parent <origin>: an app runs on an origin made for the page around it (https://example.com).");
  }
  console.log(template.replace("{key}", await labelIn(did, parent)));
  // A page that brings a salt (Alto does) runs it on labelInSalted(did, parent, salt): only that page knows it.
  console.error(`That is the app's origin inside ${parent}. A page with a salt (Alto) runs it on an origin only it knows: App info shows it.`);
}

/** Uploads a bundle to Alto's relay. Returns the HTTP status and its JSON. */
async function upload(bytes, slot, opts) {
  const url = appUrl(opts);
  const res = await fetch(`${url}/__alto/push?slot=${encodeURIComponent(slot)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${findToken(opts.token)}`, "content-type": "application/webbundle" },
    body: bytes,
  }).catch((e) => die(`Could not reach Alto at ${url}: ${e.cause?.message ?? e.message}`));
  const text = await res.text();
  let out;
  try {
    out = JSON.parse(text);
  } catch {
    out = { message: text };
  }
  if (res.status !== 200 && res.status !== 202) die(`Alto: ${res.status} ${out.message ?? out.error ?? text}`);
  return { status: res.status, out };
}

async function signFor(path, bytes, declared, opts, variant) {
  if (isSigned(bytes)) return bytes;
  const key = opts.key ? readKey(pathArg(opts.key)) : devKey(path, variant);
  const did = resolveDid(opts.did, key, declared);
  if (!corsChecked.has(did)) corsChecked.set(did, await checkDidCors(did));
  const manifest = wbnManifest(bytes);
  checkBuilds(manifest?.json, manifest?.path ?? path);
  const own = platformFields(manifest?.json)?.build;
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
/** DIDs whose document's host checkDidCors found readable (alto dev signs on every change), with their floors and feeds. */
const corsChecked = new Map();

async function push(target, opts) {
  const url = appUrl(opts);
  findToken(opts.token);
  let { path, bytes, slot, declared } = await load(target, opts);
  slot = opts.name ?? slot;
  bytes = await signFor(path, bytes, declared, opts);
  const { status, out } = await upload(bytes, slot, opts);
  if (status === 200) {
    serverLine(`${out.status === "updated" ? "Updated" : "Installed"} ${out.name} → ${url}/apps/${out.appId}`);
  } else {
    serverLine(out.message);
  }
}

// --- alto dev: push, open, then rebuild and push again on every change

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

/**
 * The port and key of a folder's dev link, kept beside its dev key (0600): the same folder gets the same link every
 * run, so a dev page left open picks up again when alto dev runs again. A new folder gets a free port and 32 random
 * bytes.
 */
async function devLink(dir) {
  const file = devKeyFile(dir, "-dev").replace(/\.pem$/, ".link.json");
  const kept = readJson(file);
  if (Number.isInteger(kept?.port) && typeof kept?.key === "string" && /^[\w-]{43}$/.test(kept.key)) return kept;
  const port = await new Promise((done, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
  const made = { port, key: crypto.randomBytes(32).toString("base64url") };
  writePrivate(file, `${JSON.stringify(made)}\n`);
  return made;
}

/**
 * Serves the newest good build on 127.0.0.1:`port` to the shell's dev page (/dev/run): GET /bundle.wbn is the build,
 * GET /events a stream that names each new build (and each failed one). Both need the key as a bearer token; a wrong or
 * missing one gets 401. The page fetches them straight from its own origin, so they answer CORS for the shell origins
 * in `origins` only (with Chrome's private network preflight). A Host other than this computer's name for the port is
 * refused (DNS rebinding). Safari can't fetch them from an https page: it gets safari-bridge.mjs's window instead.
 */
function devServer(port, key, origins) {
  const clients = new Set();
  let current;
  let failure;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const send = (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  const server = createServer((req, res) => {
    const base = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", vary: "origin" };
    // Its own origin's requests (the Safari bridge's) may carry an Origin too; a cross-origin one answers only a shell's.
    const origin = req.headers.origin === `http://${req.headers.host}` ? undefined : req.headers.origin;
    if (!hosts.has(req.headers.host ?? "") || (origin !== undefined && !origins.includes(origin))) {
      res.writeHead(403, base);
      return res.end();
    }
    const cors = origin
      ? { ...base, "access-control-allow-origin": origin, "access-control-allow-headers": "authorization", "access-control-allow-methods": "GET", "access-control-allow-private-network": "true", "access-control-max-age": "600" }
      : base;
    if (req.method === "OPTIONS" && origin) {
      res.writeHead(204, cors);
      return res.end();
    }
    if (req.method !== "GET") {
      res.writeHead(405, base);
      return res.end();
    }
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (path === SAFARI_BRIDGE_PATH) return serveSafariBridge(res, origins);
    const auth = req.headers.authorization ?? "";
    if (!sameSecret(auth.startsWith("Bearer ") ? auth.slice(7) : undefined, key)) {
      res.writeHead(401, cors);
      return res.end();
    }
    if (path === "/bundle.wbn" && current) {
      res.writeHead(200, { ...cors, "content-type": "application/webbundle" });
      return res.end(current.bytes);
    }
    if (path === "/events") {
      res.writeHead(200, { ...cors, "content-type": "text/event-stream" });
      // In one message: a hash without an error says no failure is left.
      if (current || failure) send(res, { hash: current?.hash, error: failure });
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
      req.on("close", () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    res.writeHead(404, cors);
    res.end();
  });
  return {
    listen: () =>
      new Promise((done, fail) => {
        server.once("error", fail);
        server.listen(port, "127.0.0.1", done);
      }),
    build(bytes, hash) {
      current = { bytes, hash };
      failure = undefined;
      for (const c of clients) send(c, { hash });
    },
    fail(message) {
      failure = message;
      for (const c of clients) send(c, { error: message });
    },
    /** The current build is the newest again, after a failed one: its hash, or undefined where none failed. */
    recover() {
      if (!failure) return undefined;
      failure = undefined;
      for (const c of clients) send(c, { hash: current.hash });
      return current.hash;
    },
    close() {
      for (const c of clients) c.end();
      server.close();
    },
  };
}

/**
 * `alto dev <dir>`: builds and signs the folder with its dev key, serves it on this computer for the link it prints
 * (https://alto-os.com/dev/run#<port>.<key>), and builds it again on every change; open dev pages reload. The link
 * is the only way a dev build opens, and only while this runs.
 */
async function dev(target, opts) {
  const dir = pathArg(target);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) die("alto dev takes an app folder.");
  const shell = (opts.url ?? process.env.ALTO_URL ?? DEFAULT_SITE).replace(/\/+$/, "");
  const shellOrigin = URL.parse(shell)?.origin;
  if (!shellOrigin || shellOrigin === "null") die(`--url must be Alto's address, like ${DEFAULT_SITE}.`);
  const json = !!opts.json;
  /** One line for people, or with --json one JSON line, for the dev server's relay and agents. */
  const tell = (data, text) => (json ? console.log(JSON.stringify(data)) : console.log(text));
  const kept = await devLink(dir);
  let port = kept.port;
  if (opts.port !== undefined) {
    port = Number(opts.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) die(`--port must be a port from 1024 to 65535, got ${opts.port}.`);
  }
  // The shells whose dev page may take the builds: the one the link names, alto-os.com and the Alto cloud's.
  const server = devServer(port, kept.key, [...new Set([shellOrigin, DEFAULT_SITE, OLD_SITE])]);
  await server.listen().catch((e) =>
    die(e.code === "EADDRINUSE" ? `Port ${port} is in use: is alto dev already running for this folder? Stop it, or pass --port <port>.` : `Couldn't serve on 127.0.0.1:${port}: ${e.message}`),
  );
  const link = `${shellOrigin}/dev/run#${port}.${kept.key}`;
  keepAlive = true;

  let lastHash;
  let first = true;
  const cycle = async () => {
    const started = Date.now();
    try {
      if (!first) console.error(`\nChange in ${relative(typedIn, dir) || "."}: rebuilding…`);
      let { bytes: wbn, declared } = await load(dir, opts);
      const hash = crypto.createHash("sha256").update(wbn).digest("hex");
      if (hash === lastHash) {
        console.error("No change in the built app.");
        const build = server.recover();
        if (build && json) tell({ build, ms: Date.now() - started });
        return;
      }
      // A dev build follows no feed, whatever its manifest names: the published app's lists builds the dev key didn't
      // sign, and an app that isn't published yet has none to read.
      if (feedUrls(wbnManifest(wbn)?.json).length) {
        const rewrite = manifestRewriter(wbn);
        if (!rewrite) die("The manifest names an update feed, which a dev build can't follow, and it can't be changed in this bundle.");
        wbn = Buffer.from(rewrite((manifest) => {
          const { update: _update, channels: _channels, ...alto } = platformFields(manifest);
          return withPlatformFields(manifest, alto);
        }));
      }
      // It is an app of its own under the dev key, which no published DID's document lists: a manifest that
      // names one (did:web, did:plc) runs as the key's did:key.
      if (declared && !declared.startsWith("did:key:")) {
        const did = didKeyFor(publicKeyOf(devKey(dir, "-dev")));
        const rewrite = manifestRewriter(wbn);
        if (!rewrite) die(`The manifest names ${declared}, which the dev key can't sign as, and it can't be changed in this bundle.`);
        wbn = Buffer.from(rewrite((manifest) => withPlatformFields(manifest, { ...platformFields(manifest), did })));
        console.error(`${declared} runs in dev mode as ${did}.`);
        declared = did;
      }
      const bytes = await signFor(dir, wbn, declared, opts, "-dev");
      lastHash = hash;
      const signed = crypto.createHash("sha256").update(bytes).digest("hex");
      server.build(bytes, signed);
      tell({ build: signed, ms: Date.now() - started }, `Built in ${Date.now() - started} ms.${first ? "" : " Open dev pages reload."}`);
    } catch (error) {
      const why = error instanceof Error ? error.message.split("\n")[0] : String(error);
      server.fail(why);
      if (json) tell({ error: why });
      console.error(printable(`\nNot built: ${why}`));
      console.error("Open dev pages keep the last good build. Watching for changes…");
    } finally {
      first = false;
    }
  };

  await cycle();
  tell({ link }, `\nOpen ${basename(dir)} in dev mode:\n  ${link}\n\nThe link works on this computer while alto dev runs.`);
  if (opts.open !== false && !json && canOpenBrowser()) openInBrowser(link);
  const runner = coalesce(cycle, 300);
  const watcher = watch(dir, { recursive: true }, (_event, file) => {
    if (isSourceChange(file ? String(file) : "")) runner.trigger();
  });
  console.error(`Watching ${relative(typedIn, dir) || "."} for changes (Ctrl-C to stop).`);
  const stop = () => {
    runner.cancel();
    watcher.close();
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

// --- Server secrets (workers/cloud/apps/deployment/secrets.ts)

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
  if (!existsSync(file)) die(`No such file: ${file}. alto secrets reads the app's .env, or the file --env names.`);
  const values = {};
  for (const [i, raw] of readFileSync(file, "utf8").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(?:\s+#.*|\s*(.*))$/.exec(line);
    if (!m) die(`${file}:${i + 1}: not NAME=value.`);
    let value = m[2] ?? "";
    // A # after a closing quote and a space starts a comment; one inside the quotes is the value's own.
    value = value.replace(/^("(?:\\.|[^"\\])*"|'[^']*')\s+#.*$/, "$1");
    if (/^"(.*)"$/.test(value)) value = value.slice(1, -1).replace(/\\n/g, "\n");
    else if (/^'(.*)'$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    if (!m[1].startsWith("NEXT_PUBLIC_")) values[m[1]] = value;
  }
  return values;
}

/**
 * Uploads the app server's env (workers/cloud/apps/deployment/secrets.ts): their JSON, and a payload naming its SHA-256 signed with the
 * app's key: --key's, else the one Mint holds for the app (it sees the digest, never a value), signed in as for `pnpm app
 * publish` (alto login, or MINT_TOKEN). That Mint is --mint's, else the cloud's own when they go to the Alto cloud;
 * for any other host (a personal one) name it. The cloud replaces what it had and answers which names that removed.
 * An env with no secret in it (a wrong file, only NEXT_PUBLIC_* names) is refused: --clear empties the set.
 */
async function secrets(target, opts) {
  const dir = pathArg(target);
  if (opts.clear && opts.env) misuse("--clear sends no secret, so it takes no --env.", "secrets");
  const values = opts.clear ? {} : serverEnv(dir, opts.env && resolve(dir, opts.env));
  const key = opts.key && readKey(pathArg(opts.key));
  if (key && opts.mint) die("alto secrets signs with --key or through --mint, not both.");
  // The secrets are for the app's DID, its manifest's: never the key's by default when there is no build to read it from.
  const built = findBuilt(dir);
  if (!built && !(opts.did)) die(`alto secrets found no build of ${dir} to read the app's DID from its manifest: build it (alto pack ${target}), or name the DID with --did.`);
  const declared = built ? declaredDid(wbnManifest(pack(built, true))) : undefined;
  if (!key && opts.did && declared && opts.did !== declared) die(`The manifest's alto.did is ${declared} but --did is ${opts.did}.`);
  const did = key ? resolveDid(opts.did, key, declared) : (opts.did ?? declared);
  if (!key && !parseDid(did)) die(`"${did}" is not a supported DID.`);
  const cloud = (opts.cloud ?? signedInSite()).replace(/\/+$/, "");
  const names = Object.keys(values);
  if (!names.length && !opts.clear) {
    die(`No secret to send for ${did}: ${opts.env ?? "the app's .env"} names none (NEXT_PUBLIC_* ones are public, so they are never sent). Each upload replaces the whole set, so this would remove every secret the app has at ${cloud}. Nothing was changed. To remove them all, pass --clear.`);
  }
  const mint = key ? undefined : mintFor(opts.mint, cloud);
  const b64 = (b) => Buffer.from(b).toString("base64url");
  const text = Buffer.from(JSON.stringify(values));
  const payload = Buffer.from(JSON.stringify({ type: "appos-secrets", did, iat: Date.now(), sha256: crypto.createHash("sha256").update(text).digest("hex") }));
  const sig = key
    ? b64(key.asymmetricKeyType === "ec" ? crypto.sign("sha384", payload, { key, dsaEncoding: "ieee-p1363" }) : crypto.sign(null, payload, key))
    : await mintSecretsSig(payload, mint);
  const res = await fetch(`${cloud}/api/cloud/secrets/${encodeURIComponent(did)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: b64(payload), sig, values: b64(text) }),
  }).catch((e) => die(`Could not reach ${cloud}: ${e.cause?.message ?? e.message}`));
  const answer = (await res.json().catch(() => null)) ?? {};
  if (!res.ok) die(`The cloud refused the secrets: ${res.status} ${answer.message ?? answer.error ?? ""}`);
  serverLine(`${did}: ${names.length ? names.join(", ") : "no secrets"} set (revision ${answer.rev}).`);
  if (!Array.isArray(answer.removed)) console.log(`${cloud} doesn't say which secrets this removed: any it had that isn't set above is gone.`);
  else if (answer.removed.length) serverLine(`Removed: ${answer.removed.join(", ")}.`);
}

/** The Alto cloud's two addresses. */
const ALTO_CLOUD = [DEFAULT_SITE, OLD_SITE];

/**
 * The Mint that signs: --mint (https, or http on this machine), else the Alto cloud's own when the secrets go there.
 * Never one inferred from another host: the sign-in goes to it.
 */
function mintFor(flag, cloud) {
  if (flag) {
    const u = URL.parse(flag);
    if (!u || !(u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))) die(`--mint is an https origin, not ${flag}.`);
    return u.origin;
  }
  const origin = URL.parse(cloud)?.origin;
  if (ALTO_CLOUD.includes(origin)) {
    // MINT_TOKEN goes to MINT_HOST alone (sign-client.ts), the same Mint at either address.
    const token = process.env.MINT_TOKEN && URL.parse(MINT_HOST)?.origin;
    return ALTO_CLOUD.includes(token) ? token : origin;
  }
  die(`alto secrets without --key: name the Mint that holds the app's key with --mint <origin> (the Alto cloud's is ${DEFAULT_SITE}).`);
}

/** The secrets' signature from the Mint at `mint`, with the key it holds for the app (apps/mint/cli/sign-client.ts). */
async function mintSecretsSig(payload, mint) {
  try {
    return await signSecretsWithMint(payload, mint);
  } catch (e) {
    if (e instanceof SignedOut) die(`alto secrets without --key signs through Mint at ${mint}: sign in there first (alto login ${mint}), or pass --key.`);
    if (e instanceof MintRefused && e.code === "not-held") die(`${e.message} Pass --key <keyfile> to sign with your own.`);
    die(`Mint at ${mint} didn't sign the secrets: ${e.message}`);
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

/** What marks a credential.helper of git-setup's own, whichever install wrote it: an extended regular expression. */
const GIT_HELPER = " git-credential --origin ";

/**
 * Points git (global config) at this helper for one Alto: a `credential.<origin>` section at the end of the
 * global config, whose helper list starts empty (so a keychain helper set before it, such as the system's, never
 * sees Alto's tokens), then this helper pinned to the origin (--origin), then useHttpPath, since tokens are per file.
 * Running it again changes nothing while git still runs this helper alone; else its own entries (GIT_HELPER, the empty
 * one, useHttpPath) are taken out and written again, last. Everything else set for the origin stays, another helper too:
 * the empty entry after it keeps git from running it. A helper git runs after it (one set later in the global
 * config, or in a repository's) still gets git's `store`, with the token: it says which.
 */
function gitSetupFor(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    die(`${raw} is not a URL. Give Alto's origin, like ${DEFAULT_SITE}.`);
  }
  if (u.origin !== raw) die(`Give Alto's origin only, like ${DEFAULT_SITE}.`);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname))) die("git signs in to Alto over https (or http to this machine).");
  // The CLI that runs now, as git will run it: the script node started (this file is a module of it), by the install's
  // own path, which every update keeps, not the folder of the release it is now (edition.ts), which a later one deletes.
  const cli = installedDir(realpathSync(process.argv[1] ?? fileURLToPath(import.meta.url)));
  const helper = `!${shellQuote(nodePath())} ${shellQuote(cli)} git-credential --origin ${shellQuote(u.origin)}`;
  const key = `credential.${u.origin}`;
  const git = (...args) => execFileSync("git", ["config", "--global", ...args], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  /** The global values of one of the origin's settings, oldest first. */
  const values = (name) => {
    try {
      return git("-z", "--get-all", `${key}.${name}`).split("\0").slice(0, -1);
    } catch {
      return [];
    }
  };
  /** Takes the values that match out of one of the origin's settings. */
  const unset = (name, ...match) => {
    try {
      git("--unset-all", `${key}.${name}`, ...match);
    } catch (e) {
      // 5: none there.
      if (e.status !== 5) throw e;
    }
  };
  const runs = helpersFor(u.origin).filter((h) => h.scope === "global" || h.scope === "system");
  const set = values("helper").slice(-2).join("\0") === `\0${helper}` && runs.length === 1 && runs[0].value === helper && values("useHttpPath").join() === "true";
  if (set) console.log(`Your global Git config has these for ${u.origin} already; nothing changed:`);
  else {
    // Written under a name of its own first, then renamed: git adds to a section where it stands, and this one goes last.
    const fresh = `credential.alto-git-setup-${process.pid}`;
    git("--add", `${fresh}.helper`, "");
    git("--add", `${fresh}.helper`, helper);
    git("--add", `${fresh}.useHttpPath`, "true");
    unset("helper", `^$|${GIT_HELPER}`);
    unset("useHttpPath");
    git("--rename-section", fresh, key);
    console.log(`Set in your global Git config, for ${u.origin} only (its other settings stay):`);
  }
  console.log(`  ${key}.helper = (empty: git asks no helper set before Alto's)`);
  console.log(`  ${key}.helper = ${helper}`);
  console.log(`  ${key}.useHttpPath = true`);
  console.log(`git signs in to ${u.origin} through Alto now: the first clone, fetch or push of a file's repository`);
  console.log("opens Alto to allow it, once per file. Tokens are kept in ~/.config/alto/git/.");
  const list = helpersFor(u.origin);
  const mine = list.findIndex((h) => h.value === helper);
  const after = mine < 0 ? list : list.slice(mine + 1);
  if (mine < 0) console.error(`\nWarning: git doesn't run Alto's helper for ${u.origin}: a credential.helper set after it clears the list.`);
  for (const h of after) {
    console.error(`\nWarning: git also runs the credential helper "${h.value}" (${h.scope} config) for ${u.origin}, after Alto's.`);
    console.error("It gets git's store, with Alto's token, and may keep it. Set it for the hosts it's for (credential.<url>.helper),");
    console.error(`or remove it there; for the global config, running alto git-setup ${u.origin} again puts Alto's section last.`);
  }
}

/**
 * `alto git-setup [<origin>]`: git's sign-in for that Alto, else for the Alto site. A machine set up for the site's
 * older address (the default until 0.1.6) has clones from there, so that one is brought up to date along with it.
 */
function gitSetup(target) {
  const old = target === undefined && !process.env.ALTO_SITE && helpersFor(OLD_SITE).some((h) => h.scope === "global" && h.value.includes(`${GIT_HELPER}'${OLD_SITE}'`));
  for (const origin of old ? [OLD_SITE, DEFAULT_SITE] : [target ?? siteOf()]) gitSetupFor(origin.replace(/\/+$/, ""));
}

export const devCommand = developerCommands({
  push,
  dev,
  sign,
  pack: packCmd,
  publish,
  promote,
  prune,
  keygen,
  origin,
  secrets,
  "git-credential": gitCredential,
  "git-setup": gitSetup,
});
