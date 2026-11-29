#!/usr/bin/env node
// Publishes a new build of the appOS Docs app (apps/docs).
//
// Every build gets the next build number (appos.build), one above the
// highest any of the docs feeds lists, so builds only go up across the
// release and dev channels. The display version is separate text.
//
//   pnpm docs:publish                 a release on the stable channel: the next patch
//                                     version, signed into public/apps/docs/ (the demo
//                                     Worker serves it at
//                                     https://appos.assistant-ui.workers.dev/apps/docs/updates.json)
//   pnpm docs:publish --minor|--major|--version 0.1.0
//   pnpm docs:publish --local         a dev build ("<next patch>-dev") on the dev channel:
//                                     ~/.appos/docs-feed, served at --base (default
//                                     https://mac-mini.taile68139.ts.net:10061)
//   pnpm docs:publish --local --watch republishes on every change in apps/docs
//   pnpm docs:serve                   serves ~/.appos/docs-feed on 127.0.0.1:10061
//
// Every build's manifest is the same apart from version and build: appos.update
// is the release feed, appos.channels.dev the local one. App info's Channel
// picker moves an installed copy between them.
//
// The signing key: --key <file>, else $APPOS_DOCS_KEY_FILE, else
// ~/.config/appos/keys/simonfarshid-docs.pem, else the nomOS secret
// APPOS_SIMONFARSHID_DOCS_KEY (read into a temporary file, mode 600, removed after).
// --did, --out, --feed (the release feed) and --dev-feed (the dev feed) are for tests.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repo = resolve(import.meta.dirname, "..");
const app = join(repo, "apps/docs");
const RELEASE_FEED = join(repo, "public/apps/docs");
const RELEASE_UPDATE = "https://appos.assistant-ui.workers.dev/apps/docs/updates.json";
const LOCAL_BASE = "https://mac-mini.taile68139.ts.net:10061";
const LOCAL_FEED = join(homedir(), ".appos/docs-feed");
const DEFAULT_KEY = join(homedir(), ".config/appos/keys/simonfarshid-docs.pem");
const SECRET = "APPOS_SIMONFARSHID_DOCS_KEY";
const VERSION_RE = /^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){0,3}$/;

function die(message) {
  console.error(`docs:publish: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { local: false, watch: false, bump: "patch" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => argv[++i] ?? die(`${a} needs a value`);
    if (a === "--local") opts.local = true;
    else if (a === "--watch") opts.watch = true;
    else if (a === "--minor" || a === "--major") opts.bump = a.slice(2);
    else if (a === "--version") opts.version = value();
    else if (a === "--key") opts.key = value();
    else if (a === "--did") opts.did = value();
    else if (a === "--base") opts.base = value();
    else if (a === "--out") opts.out = value();
    else if (a === "--feed") opts.feed = value();
    else if (a === "--dev-feed") opts.devFeed = value();
    else die(`unknown option ${a}`);
  }
  return opts;
}

const parse = (v) => v.split(".").map(Number);
const isBuild = (v) => Number.isInteger(v) && v >= 1;

function entries(dir) {
  const file = join(dir, "updates.json");
  if (!existsSync(file)) return [];
  const list = JSON.parse(readFileSync(file, "utf8"));
  return (list.versions ?? []).filter((v) => v && typeof v.version === "string");
}

/** The highest build the feeds list; 0 when none has one (apps from before builds). */
export function highestBuild(lists) {
  return lists.flat().reduce((max, e) => (isBuild(e.build) && e.build > max ? e.build : max), 0);
}

/** The display version of a feed's newest build, else its highest dot-version. */
export function latestVersion(list) {
  const builds = list.filter((e) => isBuild(e.build)).sort((a, b) => b.build - a.build);
  if (builds.length) return builds[0].version;
  return list
    .map((e) => e.version)
    .filter((v) => VERSION_RE.test(v))
    .reduce((best, v) => (!best || compare(v, best) > 0 ? v : best), undefined);
}

function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/**
 * The next release's display version: --version, else the current one
 * bumped (0.0.1 for the first). Display only; the build orders releases.
 */
export function nextRelease(current, bump = "patch", explicit) {
  if (explicit) {
    if (!/^\d+\.\d+\.\d+$/.test(explicit)) die(`--version must be like 1.2.3, got ${explicit}`);
    return explicit;
  }
  if (!current || !/^\d+(\.\d+){0,3}$/.test(current)) return "0.0.1";
  const [major = 0, minor = 0, patch = 0] = parse(current);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** A dev build's display version: the next patch after the release, marked -dev. */
export function nextDev(release) {
  return `${nextRelease(release)}-dev`;
}

/** The key file, and a cleanup for a temporary copy of the nomOS secret. */
function signingKey(opts) {
  const file = opts.key ?? process.env.APPOS_DOCS_KEY_FILE ?? DEFAULT_KEY;
  if (existsSync(file)) return { file: resolve(file), done() {} };
  if (opts.key) die(`no key at ${opts.key}`);
  let pem;
  try {
    pem = execFileSync("nomos", ["secret", "get", SECRET, "--reveal", "--reason", "sign the appOS Docs app"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    die(`no key at ${file}, and the nomOS secret ${SECRET} is not readable. Pass --key <file>.`);
  }
  const dir = mkdtempSync(join(tmpdir(), "appos-docs-key-"));
  const tmp = join(dir, "key.pem");
  writeFileSync(tmp, pem.endsWith("\n") ? pem : `${pem}\n`, { mode: 0o600 });
  return { file: tmp, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function run(args, env = {}) {
  execFileSync(process.execPath, args, {
    cwd: repo,
    env: { ...process.env, INIT_CWD: repo, ...env },
    stdio: ["ignore", "inherit", "inherit"],
  });
}

function publishOnce(opts) {
  const releaseFeed = resolve(opts.feed ?? RELEASE_FEED);
  const devFeed = resolve(opts.devFeed ?? process.env.APPOS_DOCS_FEED_DIR ?? LOCAL_FEED);
  const out = resolve(opts.out ?? (opts.local ? devFeed : releaseFeed));
  const base = (opts.base ?? process.env.APPOS_DOCS_LOCAL_BASE ?? LOCAL_BASE).replace(/\/+$/, "");
  const released = entries(releaseFeed);
  const release = latestVersion(released);
  const build = highestBuild([released, entries(devFeed), entries(out)]) + 1;
  const version = opts.local ? nextDev(release) : nextRelease(release, opts.bump, opts.version);
  const devUpdate = `${base}/updates.json`;
  const manifest = JSON.parse(readFileSync(join(app, "manifest.json"), "utf8"));
  const did = opts.did ?? manifest.appos.did;

  const key = signingKey(opts);
  // A build folder of its own, so two publishes at once (the tests' workers) never empty each other's.
  const built = mkdtempSync(join(tmpdir(), "docs-publish-"));
  try {
    run([join(repo, "node_modules/vite/bin/vite.js"), "build", "--config", join(app, "vite.config.ts"), "--outDir", built, "--emptyOutDir", "--logLevel", "warn"], {
      APPOS_DOCS_VERSION: version,
      APPOS_DOCS_BUILD: String(build),
      APPOS_DOCS_UPDATE: RELEASE_UPDATE,
      APPOS_DOCS_DEV_FEED: devUpdate,
      APPOS_DOCS_DID: did,
    });
    run([
      join(repo, "scripts/appos.mjs"),
      "publish",
      built,
      "--key",
      key.file,
      "--did",
      did,
      "--out",
      out,
      "--feed",
      "updates.json",
      ...(opts.local ? ["--channel", "dev"] : []),
      "--no-build",
    ]);
  } finally {
    key.done();
    rmSync(built, { recursive: true, force: true });
  }
  const file = `docs-${version.replace(/[^A-Za-z0-9._-]+/g, "-")}-${build}.swbn`;
  // A stable name for install links: /?install=/apps/docs/docs.swbn
  copyFileSync(join(out, file), join(out, "docs.swbn"));
  console.log(`\nDocs ${version} (build ${build}) → ${relative(process.cwd(), out) || out}`);
  if (opts.local) console.log(`Dev channel: ${devUpdate} (serve ${out} with pnpm docs:serve)`);
  else console.log(`Commit public/apps/docs and push to main; CI deploys it to ${RELEASE_UPDATE}.`);
  return { version, build };
}

const main = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
const opts = main ? parseArgs(process.argv.slice(2)) : undefined;
if (opts) start(opts);

function start(opts) {
  if (opts.watch && !opts.local) die("--watch is for dev builds: pnpm docs:publish --local --watch");
  publishOnce(opts);
  if (opts.watch) {
    let timer;
    let busy = false;
    console.log(`Watching ${relative(process.cwd(), app)} for changes…`);
    watch(app, { recursive: true }, (_event, file) => {
      if (!file || file.startsWith("dist")) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (busy) return;
        busy = true;
        try {
          publishOnce(opts);
        } catch (error) {
          console.error(String(error));
        } finally {
          busy = false;
        }
      }, 400);
    });
  }
}
