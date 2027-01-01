// The Alto CLI's developer commands sign apps, push them to a running Alto or serve them in dev mode.
// `alto push --help` lists the commands and their flags. runDevTool chooses which copy runs. In an Alto
// checkout it runs devCommand from source with the app's own signing code. Elsewhere bundleCli supplies
// the whole CLI in one file with that code built in and no dependencies.
//   curl -fsSL "$ALTO_URL/__alto/cli.mjs" -o alto.mjs && node alto.mjs push .
//
// A folder is built first if it has a package.json "build" script (or a
// vite.config.* when run from the Alto repo), then dist/ (or build/, out/,
// or the folder itself) is packed into a .wbn and signed in its own sections (signBundle).
// An app's identity is a DID: the key's own did:key by default, or a
// did:web / did:plc whose DID document lists the key. `push` signs with a
// key kept per folder in ~/.config/alto/keys/, so the app keeps its
// did:key, origin and data across pushes.
//
// Every bundle signed here has a build (alto.build). A copy runs no build
// below its floor, and a build number names one bundle. A manifest's own build stays; one without gets the next:
// publish takes 1 + the highest its live feeds and --out list, sign the same from the feeds the manifest names (else
// --build), and push and dev a counter kept beside the signing keys (dev's every save, its own build as well).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { manifestRewriter } from "../../app-bundle/src/pack.ts";
import { readWbn } from "../../app-bundle/src/swbn/wbn.ts";
import { isBuildOutput } from "../../app-bundle/src/pack-walk.ts";
import { didKeyFor, labelIn, parseDid } from "../../app-bundle/src/swbn/identity.ts";
import { isSigned } from "../../app-bundle/src/swbn/integrity.ts";
import { packedBundleError, CHANNEL_NAME } from "../../app-bundle/src/swbn/manifest.ts";
import { platformFields, withPlatformFields } from "../../app-bundle/src/swbn/platform-key.ts";
import { developerCommands, die, keepWatchingOnError, misuse, pathArg, typedIn, serverLine } from "./arguments.mjs";
import { devKey, devKeyFile, keygen, multikey, publicKeyOf, readKey, resolveDid, signBundle } from "./keys.mjs";
import { checkBuilds, checkDidCors, checkDidFloor, declaredDid, feedUrls, isBuild, nextFromFeeds, readManifest, signFor, stamped, wbnManifest } from "./releases.mjs";
import { feedsIn, innerHash, keepCount, label, promote, prune, pruneFeeds, readFeed, sameEntry, sortEntries, writeFeed } from "./feeds.mjs";
import { appRoot, build, isSourceChange, pack, slotFor } from "./build-output.mjs";
import { secrets } from "./server-env.mjs";
import { gitCredential } from "./git-credential.mjs";
import { LOOPBACK_HOSTS, canOpenBrowser, openInBrowser } from "./loopback.mjs";
import { readJson, writePrivate } from "./private-files.mjs";
import { coalesce, devServer } from "./server.mjs";
import { installedDir } from "../src/edition.ts";
import { causeMessage, printable } from "../src/printable.ts";
import { quoted, shellWord } from "../src/shell.ts";
import { DEFAULT_SITE, OLD_SITE, siteOf } from "../src/site.ts";
import { isDisplayVersion, MAX_BUILD } from "../../app-bundle/src/swbn/release.ts";

/**
 * The Alto repo these commands look in for .alto-token, Vite and the Next adapter. When devCommand runs
 * from source (an Alto checkout), the repo is three folders up.
 * The one-file CLI looks one folder up from its own directory. In an install this keeps the search inside
 * the install. If there's no repo there, findToken still checks the flag, $ALTO_TOKEN and the working folder.
 */
const repo = (() => {
  const file = fileURLToPath(import.meta.url);
  const fromSource = file.split(sep).slice(-4).join("/") === "packages/cli/dev/commands.mjs";
  return resolve(dirname(file), fromSource ? "../../.." : "..");
})();

function findToken(flag) {
  if (flag) return flag;
  if (process.env.ALTO_TOKEN) return process.env.ALTO_TOKEN.trim();
  for (const dir of [repo, process.cwd()]) {
    const f = join(dir, ".alto-token");
    if (existsSync(f)) return readFileSync(f, "utf8").trim();
  }
  die("No token. Pass --token, set ALTO_TOKEN, or put it in .alto-token in this folder (Alto's dev server writes one at its repo's root).");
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
  const root = (opts.build && build(path, repo)) || appRoot(path);
  const { bytes, notes } = pack(root, isBuildOutput(root, path), root === path);
  // Here and not in pack: `alto secrets` packs a build only to read its DID.
  for (const line of notes.lines) console.error(line);
  if (notes.error) die(notes.error);
  const reader = readWbn(bytes);
  const wrong = packedBundleError(reader);
  if (wrong) die(wrong);
  const manifest = wbnManifest(bytes, reader);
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

/**
 * What publish says when the built manifest has no version: the file to put it in. A manifest the source lacks is the
 * build's own (defaultManifest in the alto() Vite plugin or withAlto), which the next build writes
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
  // Copies follow the DID document's feed (followedFeed). They use alto.update only when it names none.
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
    // hash: the bundle's hash (bundleHash), so the Alto cloud can use a copy it holds.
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
  }).catch((e) => die(`Could not reach Alto at ${url}: ${causeMessage(e.cause, e.message)}`));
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
  keepWatchingOnError();

  let lastHash;
  let first = true;
  const cycle = async () => {
    const started = Date.now();
    try {
      if (!first) console.error(`\nChange in ${relative(typedIn, dir) || "."}: rebuilding…`);
      let { bytes: wbn, declared, manifest } = await load(dir, opts);
      const hash = crypto.createHash("sha256").update(wbn).digest("hex");
      if (hash === lastHash) {
        console.error("No change in the built app.");
        const build = server.recover();
        if (build && json) tell({ build, ms: Date.now() - started });
        return;
      }
      // A dev build follows no feed, whatever its manifest names: the published app's lists builds the dev key didn't
      // sign, and an app that isn't published yet has none to read.
      if (feedUrls((manifest ?? wbnManifest(wbn))?.json).length) {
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
  // Give git the path to the CLI that Node started. installedDir finds the stable install path
  // because a later update can delete the current release folder.
  const cli = installedDir(realpathSync(process.argv[1] ?? fileURLToPath(import.meta.url)));
  const helper = `!${quoted(nodePath())} ${quoted(cli)} git-credential --origin ${quoted(u.origin)}`;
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
    console.error(`or remove it there; for the global config, running alto git-setup ${shellWord(u.origin)} again puts Alto's section last.`);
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
  push: [push, `<dir|file.wbn> [--name <slot>] [--key <keyfile>] [--did <did>]
             [--url <alto-url>] [--token <token>] [--no-build]`],
  dev: [dev, `<dir> [--url <alto-url>] [--port <port>] [--no-build] [--no-open] [--json]
             serve the app on this computer in dev mode, open the link it prints (Alto's /dev/run), and
             rebuild on every change; the link is the only way a dev build opens, and only while this runs.
             A manifest's did:web or did:plc runs as the dev key's did:key. --url: the Alto the link names
             ($ALTO_URL, default https://alto-os.com). --port: another port than the folder's own.
             --json: one JSON line per event ({"link"}, {"build"}, {"error"})`],
  sign: [sign, `<dir|file.wbn> --key <keyfile> [--did <did>] [--out <file.wbn> | --in-place]
             [--build <n>] [--no-build]
             prints the file it wrote: <dir>.wbn for a folder; for app.wbn a second file beside it, app.signed.wbn,
             app.wbn staying as it is (before Dec 27, 2026 it was overwritten). --in-place: overwrite it. --out:
             the file to write
             --build: the build, for a manifest with no alto.build and no update feed`],
  pack: [packCmd, `<dir> [--out <file.wbn>] [--no-build]
             an unsigned .wbn, for a site that embeds it (@alto-os/sdk)`],
  publish: [publish, `<dir> --key <keyfile> [--did <did>] --out <dir> [--channel <name>] [--feed <file>]
                [--keep <n>] [--no-build]
             a manifest without alto.build gets 1 + the highest build its feeds list`],
  prune: [prune, `<dir|feed.json> --keep <n>
             a feed keeps its newest n builds and those marked "pinned": true; the others' bundles go
             unless another .json feed in the folder lists them`],
  promote: [promote, `<dir> --from <channel|feed.json> --to <channel|feed.json> [--build <n>]`],
  keygen: [keygen, `[<keyfile>] [--did did:web:<host>[:path]]`],
  origin: [origin, `<did> --parent <origin> [--sandbox <origin template>]
             the app's origin in the page at <origin> that embeds it. A page that adds a salt (Alto does)
             runs it on an origin only it knows: in Alto, App info shows it`],
  secrets: [secrets, `<dir> [--key <keyfile> | --mint <origin>] [--did <did>] [--env <file> | --clear] [--cloud <Alto origin>]
             the app's server env (not NEXT_PUBLIC_*), for its server Worker and LiveWorkers in the Alto
             cloud: a Next app's .env files, else <dir>/.env; --env <file> (relative to <dir>) reads only that file; without --key, Mint signs their digest
             with the key it holds for the app (alto login): the Alto cloud's, or --mint's for another host.
             Each upload replaces the app's whole set: a secret it doesn't name is removed. It says which
             names it set and removed, never a value. With no secret to send it stops, and changes nothing;
             --clear removes them all, reading no .env`],
  "git-setup": [gitSetup, `[<Alto origin>]
             git signs in to Alto's files (git clone <Alto>/<handle>/<name>.git) through alto git-credential:
             sets credential.<Alto origin>.helper and .useHttpPath in your global Git config, nothing else`],
  "git-credential": [gitCredential, `--origin <Alto origin> <get|store|erase>
             git's credential helper (git runs it)`],
});
