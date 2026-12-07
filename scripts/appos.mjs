#!/usr/bin/env node
// appos: sign apps and send them to a running appOS. Zero dependencies
// (Node 20+), so it also runs on machines without this repo:
//   curl -fsSL "$APPOS_URL/__appos/cli.mjs" -o appos.mjs && node appos.mjs push .
//
//   appos push <dir|file.wbn|file.swbn> [--name <slot>] [--key <keyfile>] [--did <did>]
//              [--url <appos>] [--token <t>] [--no-build]
//   appos dev <dir> [--name <slot>] [--url <appos>] [--token <t>] [--no-build] [--no-open]
//   appos sign <dir|file.wbn> --key <keyfile> [--did <did>] [--out <file.swbn>] [--no-build]
//   appos pack <dir> [--out <file.wbn>] [--no-build]
//              an unsigned .wbn, for a site that embeds it (appos-host)
//   appos publish <dir> --key <keyfile> [--did <did>] --out <dir> [--channel <name>] [--feed <file>]
//                 [--keep <n>] [--force] [--no-build]
//   appos prune <dir|feed.json> --keep <n>
//   appos promote <dir> --from <channel|feed.json> --to <channel|feed.json> [--build <n>]
//   appos keygen [<keyfile>] [--did did:web:<host>[:path]]
//   appos origin <did> [--sandbox <origin template>]
//   appos secrets <dir> --key <keyfile> [--did <did>] [--env <file>] [--cloud <dashboard url>]
//                 the server env (not NEXT_PUBLIC_*) of a Next.js app's .env files, for
//                 its server Worker in the appOS cloud; signed with the app's key, never bundled
//   appos git-setup [<appOS origin>]
//                 makes git sign in to appOS's files through `appos git-credential` (below)
//   appos git-credential --origin <appOS origin> <get|store|erase>
//                 git's credential helper for files' repositories: `git clone <appOS>/<handle>/<name>.git`
//                 signs in to that one file through appOS's OAuth server (docs/oauth.md, "git")
//
// A folder is built first if it has a package.json "build" script (or a
// vite.config.* when run from the appOS repo), then dist/ (or build/, out/,
// or the folder itself) is packed into a .wbn and signed into a .swbn.
// An app's identity is a DID: the key's own did:key by default, or a
// did:web / did:plc whose DID document lists the key. `push` signs with a
// key kept per folder in ~/.config/appos/keys/, so the app keeps its
// did:key, origin and data across pushes.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { chmodSync, closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { ReadStream, isatty } from "node:tty";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
/** This CLI's version (appOS's own, as in package.json). */
const CLI_VERSION = "0.0.1";

function usage(code = 1) {
  console.error(
    "usage:\n" +
      "  appos push <dir|file.wbn|file.swbn> [--name <slot>] [--key <keyfile>] [--did <did>]\n" +
      "             [--url <appos-url>] [--token <token>] [--no-build]\n" +
      "  appos dev <dir> [--name <slot>] [--url <appos-url>] [--token <token>] [--no-build] [--no-open]\n" +
      "             push, open it in appOS, then rebuild and push again on every change\n" +
      "  appos sign <dir|file.wbn> --key <keyfile> [--did <did>] [--out <file.swbn>] [--no-build]\n" +
      "  appos resign <file.swbn> --key <keyfile> [--out <file.swbn>]\n" +
      "             sign a published bundle again with the key that signed it, adding its signed file list\n" +
      "  appos pack <dir> [--out <file.wbn>] [--no-build]\n" +
      "             an unsigned .wbn, for a site that embeds it (appos-host)\n" +
      "  appos publish <dir> --key <keyfile> [--did <did>] --out <dir> [--channel <name>] [--feed <file>]\n" +
      "                [--keep <n>] [--force] [--no-build]\n" +
      "  appos prune <dir|feed.json> --keep <n>\n" +
      "             a feed keeps its newest n builds and those marked \"pinned\": true; the others' bundles go\n" +
      "  appos promote <dir> --from <channel|feed.json> --to <channel|feed.json> [--build <n>]\n" +
      "  appos keygen [<keyfile>] [--did did:web:<host>[:path]]\n" +
      "  appos origin <did>\n" +
      "  appos secrets <dir> --key <keyfile> [--did <did>] [--env <file>] [--cloud <dashboard-url>]\n" +
      "             the app server's env (not NEXT_PUBLIC_*), for its server Worker in the appOS cloud\n" +
      "  appos git-setup [<appOS origin>]\n" +
      "             git signs in to appOS's files (git clone <appOS>/<handle>/<name>.git) through appos git-credential\n" +
      "  appos git-credential --origin <appOS origin> <get|store|erase>\n" +
      "             git's credential helper (git runs it)\n" +
      "  appos --version\n" +
      "  token: --token, $APPOS_TOKEN, or .appos-token in the appOS repo\n" +
      "  url:   --url, $APPOS_URL, default http://localhost:10031\n" +
      "  did:   the key's did:key by default; did:web:… or did:plc:… for published apps",
  );
  process.exit(code);
}

/** Set by `appos dev`: errors throw (and the watch goes on) instead of exiting. */
let keepAlive = false;

function die(message) {
  if (keepAlive) throw new Error(message);
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { _: [], build: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-build") out.build = false;
    else if (a === "--no-open") out.open = false;
    else if (a === "--force") out.force = true;
    else if (a === "-h" || a === "--help") usage(0);
    else if (a.startsWith("--")) {
      const [k, v] = a.includes("=") ? a.slice(2).split(/=(.*)/s) : [a.slice(2), argv[++i]];
      if (v === undefined) usage();
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}

function findToken(flag) {
  if (flag) return flag;
  if (process.env.APPOS_TOKEN) return process.env.APPOS_TOKEN.trim();
  for (const dir of [resolve(here, ".."), process.cwd()]) {
    const f = join(dir, ".appos-token");
    if (existsSync(f)) return readFileSync(f, "utf8").trim();
  }
  die("No token. Set APPOS_TOKEN (see .appos-token in the appOS repo) or pass --token.");
}

/**
 * The files under `dir`. A symlink is neither file nor folder here (readdir describes the link, not its target), so
 * none leads out of `dir` (a pnpm install is all links). A node_modules is an install and stays out, except below the
 * top of a build's output (`built`), where it is a library the app serves as files (the VS Code app's workbench). In
 * a folder packed as it is, any node_modules is an install, a subproject's too.
 */
function walk(dir, built, top = true) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith(".") || (e.name === "node_modules" && (top || !built))) return [];
    const full = join(dir, e.name);
    return e.isDirectory() ? walk(full, built, false) : e.isFile() ? [full] : [];
  });
}

function run(cmd, args, cwd, env) {
  console.error(`$ ${[cmd, ...args].join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], env: env ? { ...process.env, ...env } : undefined });
}

/** A Next.js app: its build runs with appOS's adapter, which writes .next/appos/ (docs/nextjs.md). */
function isNext(dir, pkg) {
  return ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs"].some((f) => existsSync(join(dir, f))) || !!(pkg?.dependencies?.next ?? pkg?.devDependencies?.next);
}

/** appos-host's Next.js adapter, built from its source first, so it is never out of date. */
function nextAdapter() {
  run("pnpm", ["host:build"], resolve(here, ".."));
  return resolve(here, "../packages/appos-host/dist/next.js");
}

function build(dir) {
  const pkgPath = join(dir, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    if (isNext(dir, pkg)) {
      const bin = join(dir, "node_modules/.bin/next");
      const [cmd, ...args] = existsSync(bin) ? [bin, "build"] : ["npx", "next", "build"];
      run(cmd, args, dir, { NEXT_ADAPTER_PATH: nextAdapter() });
      return;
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
  const vite = resolve(here, "../node_modules/vite/bin/vite.js");
  if (config && existsSync(vite)) run(process.execPath, [vite, "build", "--config", config, "--logLevel", "warn"], dir);
}

function appRoot(dir) {
  for (const sub of [".next/appos", "dist", "build", "out"]) {
    if (existsSync(join(dir, sub, "index.html"))) return join(dir, sub);
  }
  if (existsSync(join(dir, "index.html"))) return dir;
  die(`No index.html in ${dir} (or its .next/appos/, dist/, build/, out/).`);
}

/** The web app manifest of a built folder, parsed, if it has one. */
function manifestJson(root) {
  const html = existsSync(join(root, "index.html")) ? readFileSync(join(root, "index.html"), "utf8") : "";
  const files = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (href && rel.toLowerCase().split(/\s+/).includes("manifest") && !/^[a-z]+:/i.test(href)) {
      files.push(join(root, href.replace(/^\/+/, "").split(/[?#]/)[0]));
    }
  }
  files.push(join(root, "manifest.webmanifest"), join(root, "manifest.json"));
  for (const f of files) {
    if (!existsSync(f)) continue;
    try {
      const json = JSON.parse(readFileSync(f, "utf8"));
      if (json && typeof json === "object") return { file: f, json };
    } catch {}
  }
  return undefined;
}

/** manifest.appos.did in a built folder, if set. */
function manifestDid(root) {
  const m = manifestJson(root);
  const did = m?.json.appos?.did;
  if (did === undefined) return undefined;
  if (typeof did !== "string") die(`${m.file}: appos.did must be a string.`);
  return did;
}

function slotFor(dir, root) {
  for (const f of ["manifest.webmanifest", "manifest.json"]) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    try {
      const m = JSON.parse(readFileSync(p, "utf8"));
      if (m.short_name || m.name) return String(m.short_name || m.name);
    } catch {}
  }
  return basename(dir);
}

// --- Signed Web Bundles (see src/lib/swbn/integrity.ts for the format)

const MAGIC = Buffer.from([0xf0, 0x9f, 0x96, 0x8b, 0xf0, 0x9f, 0x93, 0xa6]);
const VERSION = Buffer.from([0x32, 0x62, 0x00, 0x00]); // "2b\0\0", as wbn-sign and Chrome
const WBN_MAGIC = Buffer.from([0xf0, 0x9f, 0x8c, 0x90, 0xf0, 0x9f, 0x93, 0xa6]);
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function cborHead(major, n) {
  const m = major << 5;
  if (n < 24) return Buffer.from([m | n]);
  if (n < 0x100) return Buffer.from([m | 24, n]);
  if (n < 0x10000) return Buffer.from([m | 25, n >> 8, n & 0xff]);
  if (n < 0x100000000) {
    const b = Buffer.alloc(5);
    b[0] = m | 26;
    b.writeUInt32BE(n, 1);
    return b;
  }
  const b = Buffer.alloc(9);
  b[0] = m | 27;
  b.writeBigUInt64BE(BigInt(n), 1);
  return b;
}

/** Deterministic CBOR for unsigned integers, byte strings, text, arrays and string-keyed maps. */
function cbor(v) {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return cborHead(0, v);
  if (v instanceof Uint8Array) return Buffer.concat([cborHead(2, v.length), v]);
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([cborHead(3, b.length), b]);
  }
  if (Array.isArray(v)) return Buffer.concat([cborHead(4, v.length), ...v.map(cbor)]);
  if (v instanceof Map) {
    const entries = [...v].map(([k, val]) => [cbor(k), cbor(val)]).sort((a, b) => Buffer.compare(a[0], b[0]));
    return Buffer.concat([cborHead(5, entries.length), ...entries.flat()]);
  }
  throw new Error("cbor: unsupported value");
}

/**
 * Reads one CBOR item at `at` (what Web Bundles use: unsigned integers, byte
 * strings, text, arrays, maps), with where it starts and ends. Byte strings
 * are views, not copies.
 */
function readCborItem(bytes, at = 0) {
  const first = bytes[at];
  if (first === undefined) throw new Error("CBOR: unexpected end of data");
  const major = first >> 5;
  const info = first & 31;
  let n;
  let next = at + 1;
  if (info < 24) n = info;
  else if (info <= 27) {
    const size = 1 << (info - 24);
    n = 0;
    for (let i = 0; i < size; i++) n = n * 256 + bytes[next + i];
    next += size;
  } else throw new Error("CBOR: unsupported item");
  if (major === 0) return { value: n, start: at, end: next };
  if (major === 2 || major === 3) {
    const body = bytes.subarray(next, next + n);
    return { value: major === 2 ? body : Buffer.from(body).toString("utf8"), start: at, end: next + n };
  }
  if (major === 4 || major === 5) {
    const items = [];
    let pos = next;
    for (let i = 0; i < (major === 5 ? n * 2 : n); i++) {
      const item = readCborItem(bytes, pos);
      items.push(item);
      pos = item.end;
    }
    const value = major === 4 ? items.map((i) => i.value) : new Map(Array.from({ length: n }, (_, i) => [items[i * 2].value, items[i * 2 + 1].value]));
    return { value, start: at, end: pos, items };
  }
  throw new Error("CBOR: unsupported item");
}

// --- The signed file list (src/lib/swbn/range.ts has the format; tests/unit/range.test.ts checks these write the same bytes)

const CHUNK_SIZE = 1024 * 1024;
const CHUNK_CUTOFF = 4 * 1024 * 1024;
const CHUNKS_PREFIX = "/__appos/chunks";

const urlPath = (url, base = "/") => new URL(url, new URL(base, "https://bundle.invalid/")).pathname;

/** Each response of a b2 .wbn: path, status, headers, and where its payload is. */
function wbnResponses(wbn) {
  const top = readCborItem(wbn);
  if (top.items?.length !== 5) die("Only version b2 Web Bundles can be signed.");
  const names = readCborItem(top.items[2].value).value;
  const sections = top.items[3].items;
  const section = (name) => {
    const i = names.indexOf(name);
    return i >= 0 && i % 2 === 0 ? sections[i / 2] : undefined;
  };
  const responses = section("responses");
  const byOffset = new Map(responses.items.map((r) => [r.start - responses.start, r]));
  const out = [];
  for (const [url, [offset]] of section("index").value) {
    const [head, body] = byOffset.get(offset).items;
    const headers = {};
    let status = 200;
    for (const [k, v] of readCborItem(head.value).value) {
      const name = Buffer.from(k).toString("utf8");
      if (name === ":status") status = Number(Buffer.from(v).toString("utf8"));
      else headers[name] = Buffer.from(v).toString("utf8");
    }
    out.push({ path: urlPath(url), status, headers, offset: body.end - body.value.length, length: body.value.length });
  }
  const primary = section("primary")?.value;
  return { primary: typeof primary === "string" ? urlPath(primary) : undefined, responses: out };
}

/** The manifest's version and appos.build, found the way readManifest (src/lib/swbn/manifest.ts) finds it. */
function wbnRelease(wbn, primary, byPath) {
  const text = (path) => {
    const r = byPath.get(path);
    return r && r.status === 200 ? Buffer.from(wbn.subarray(r.offset, r.offset + r.length)).toString("utf8") : undefined;
  };
  const start = primary ?? "/";
  const html = text(start) ?? text("/index.html") ?? "";
  const candidates = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (href && rel.toLowerCase().split(/\s+/).includes("manifest")) candidates.push(urlPath(href, start));
  }
  candidates.push("/manifest.webmanifest", "/manifest.json");
  for (const path of candidates) {
    const json = text(path);
    if (json === undefined) continue;
    let m;
    try {
      m = JSON.parse(json);
    } catch {
      continue;
    }
    if (!m || typeof m !== "object") continue;
    const version = m.version === undefined ? "0" : typeof m.version === "string" ? m.version : JSON.stringify(m.version);
    const build = m.appos && typeof m.appos === "object" && isBuild(m.appos.build) ? m.appos.build : undefined;
    return { version, build };
  }
  return { version: "0" };
}

const sha256 = (b) => crypto.createHash("sha256").update(b).digest();

/** The integrity block's apposFiles attribute: every file's hash, headers and place, so it can load by range reads. */
function fileList(wbn) {
  const { primary, responses } = wbnResponses(wbn);
  const byPath = new Map(responses.map((r) => [r.path, r]));
  const files = new Map();
  for (const r of responses) {
    if (r.path.startsWith("/__appos/")) continue;
    const body = wbn.subarray(r.offset, r.offset + r.length);
    const entry = [r.status, new Map(Object.entries(r.headers)), r.offset, r.length, sha256(body)];
    const t = byPath.get(CHUNKS_PREFIX + r.path);
    if (t && r.length >= CHUNK_CUTOFF) {
      const table = wbn.subarray(t.offset, t.offset + t.length);
      const want = Buffer.concat(Array.from({ length: Math.ceil(r.length / CHUNK_SIZE) }, (_, i) => sha256(body.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE))));
      if (!want.equals(table)) die(`The chunk table for ${r.path} does not match the file.`);
      entry.push([t.offset, t.length, sha256(table)]);
    }
    files.set(r.path, entry);
  }
  const { version, build } = wbnRelease(wbn, primary, byPath);
  return new Map([
    ["v", 1],
    ["wbn", crypto.createHash("sha512").update(wbn).digest()],
    ["version", version],
    ...(build !== undefined ? [["build", build]] : []),
    ["primary", primary ?? (byPath.has("/") ? "/" : "/index.html")],
    ["files", files],
  ]);
}

function u64(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
}

function isSigned(bytes) {
  return bytes.length > 10 && bytes[0] === 0x84 && bytes[1] === 0x48 && MAGIC.equals(bytes.subarray(2, 10));
}

function isWebBundle(bytes) {
  return bytes.length > 10 && bytes[1] === 0x48 && WBN_MAGIC.equals(bytes.subarray(2, 10));
}

function base32(bytes) {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function rawPublicKey(privateKey) {
  return Buffer.from(crypto.createPublicKey(privateKey).export({ format: "jwk" }).x, "base64url");
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58btc(bytes) {
  let n = bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

/** Ed25519 Multikey: "z" + base58btc(0xed 0x01 + key). */
function multikey(raw) {
  return `z${base58btc(Buffer.concat([Buffer.from([0xed, 0x01]), raw]))}`;
}

function didKey(raw) {
  return `did:key:${multikey(raw)}`;
}

/** Same rules as parseDid in src/lib/swbn/identity.ts. */
function supportedDid(did) {
  if (did.startsWith("did:key:")) return /^did:key:z6Mk[1-9A-HJ-NP-Za-km-z]+$/.test(did);
  if (/^did:plc:[a-z2-7]{24}$/.test(did)) return true;
  if (!did.startsWith("did:web:")) return false;
  const [hostname, ...path] = did.slice(8).split(":");
  const labels = hostname.split(".");
  return (
    hostname.length <= 253 &&
    !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|onion|invalid|test|alt)$/.test(hostname) &&
    labels.length >= 2 &&
    labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) &&
    !/^[0-9]+$/.test(labels.at(-1)) &&
    path.every((s) => /^(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/.test(s) && s !== "." && s !== "..") &&
    [...path.join("").matchAll(/%([0-9A-F]{2})/g)].every((m) => !/[A-Za-z0-9._~-]/.test(String.fromCharCode(parseInt(m[1], 16))))
  );
}

/** The origin label: base32 of SHA-256 of the DID, all 52 characters. */
function originLabel(did) {
  return base32(crypto.createHash("sha256").update(did, "utf8").digest());
}

function didWebUrl(did) {
  const [host, ...path] = did.slice(8).split(":");
  return `https://${host}/${path.length ? `${path.join("/")}/did.json` : ".well-known/did.json"}`;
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
 * Signs a .wbn into a .swbn as `id`, with the signed file list in its
 * integrity block (range.ts), so it also loads from any static host that
 * answers Range requests. Writes the same bytes as signBundle in
 * src/lib/swbn/integrity.ts (tests/unit/range.test.ts checks); without the
 * list, the same bytes as wbn-sign (tests/unit/cli.test.ts).
 */
async function signBundle(wbn, privateKey, id) {
  if (!isWebBundle(wbn)) die("Not a Web Bundle (.wbn).");
  const raw = rawPublicKey(privateKey);
  const attributes = new Map([["webBundleId", id]]);
  if (!process.env.APPOS_NO_FILE_LIST) attributes.set("apposFiles", fileList(wbn));
  const stripped = cbor([MAGIC, VERSION, attributes, []]);
  const sigAttrs = new Map([["ed25519PublicKey", raw]]);
  const attrBytes = cbor(sigAttrs);
  const hash = crypto.createHash("sha512").update(wbn).digest();
  const data = Buffer.concat([u64(hash.length), hash, u64(stripped.length), stripped, u64(attrBytes.length), attrBytes]);
  const signature = crypto.sign(null, data, privateKey);
  return Buffer.concat([cbor([MAGIC, VERSION, attributes, [[sigAttrs, signature]]]), wbn]);
}

/** --did, else the manifest's appos.did, else the key's own did:key. */
function resolveDid(flag, privateKey, declared) {
  const own = didKey(rawPublicKey(privateKey));
  if (flag && declared && flag !== declared) {
    die(`The manifest's appos.did is ${declared} but --did is ${flag}; appOS refuses bundles where they differ.`);
  }
  const did = flag ?? declared ?? own;
  if (!supportedDid(did)) die(`"${did}" is not a supported DID. Use did:web:<host>[:path], did:plc:…, or leave --did off for ${own}.`);
  if (did.startsWith("did:key:") && did !== own) die(`${did} is a different key; this key signs as ${own}.`);
  return did;
}

/**
 * The stable dev key for a folder or file: ~/.config/appos/keys/<name>-<hash>.pem.
 * `appos dev` uses its own (<name>-dev-<hash>.pem), so the dev slot is a
 * separate app, with its own origin and data, from what `appos push` installs.
 */
function devKeyFile(path, variant = "") {
  const dir = process.env.APPOS_KEYS_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "appos", "keys");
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

// --- Packing folders into .wbn

/** Packs with the repo's own packer if present, else asks appOS to. `built`: `root` is a build's output (appRoot). */
async function pack(root, built, opts) {
  const files = walk(root, built).map((f) => ({
    path: "/" + relative(root, f).split(sep).join("/"),
    body: readFileSync(f),
  }));
  console.error(`Packing ${files.length} files from ${relative(process.cwd(), root) || "."}`);
  const local = resolve(here, "../src/lib/pack.ts");
  if (existsSync(local) && existsSync(resolve(here, "../node_modules/wbn"))) {
    try {
      const { packFiles } = await import(pathToFileURL(local).href);
      return Buffer.from(packFiles(files));
    } catch (error) {
      if (!(error instanceof Error) || !/Unknown file extension|ERR_UNKNOWN_FILE_EXTENSION/.test(String(error))) throw error;
    }
  }
  const url = appUrl(opts);
  const res = await fetch(`${url}/__appos/pack`, {
    method: "POST",
    headers: { authorization: `Bearer ${findToken(opts.token)}`, "content-type": "application/json" },
    body: JSON.stringify({ files: files.map((f) => ({ path: f.path, data: f.body.toString("base64") })) }),
  }).catch((e) => die(`Could not reach appOS at ${url} to pack: ${e.cause?.message ?? e.message}`));
  if (!res.ok) die(`appOS could not pack the app: ${res.status} ${await res.text()}`);
  return Buffer.from(await res.arrayBuffer());
}

function appUrl(opts) {
  return (opts.url ?? process.env.APPOS_URL ?? "http://localhost:10031").replace(/\/+$/, "");
}

/** Reads a target into a .wbn (building and packing folders) or a .swbn. */
async function load(target, opts) {
  const base = process.env.INIT_CWD ?? process.cwd();
  const path = resolve(base, target);
  if (!existsSync(path)) die(`Not found: ${path}`);
  if (statSync(path).isFile()) {
    if (!/\.s?wbn$/i.test(path)) usage();
    return { path, bytes: readFileSync(path), slot: basename(path).replace(/\.s?wbn$/i, "") };
  }
  if (opts.build) build(path);
  const root = appRoot(path);
  return {
    path,
    // A build's output: appRoot's dist/ (or the like), or a folder without a package.json (`appos sign app/dist`).
    bytes: await pack(root, root !== path || !existsSync(join(root, "package.json")), opts),
    slot: slotFor(path, root),
    declared: manifestDid(root),
    manifest: manifestJson(root),
  };
}

async function sign(target, opts) {
  if (!opts.key) die("appos sign needs --key <keyfile> (make one with appos keygen).");
  const { path, bytes, declared } = await load(target, opts);
  if (isSigned(bytes)) die(`${target} is already signed.`);
  const key = readKey(resolve(opts.key));
  const did = resolveDid(opts.did ?? opts.id, key, declared);
  const out = resolve(opts.out ?? `${path.replace(/\.wbn$/i, "").replace(/\/+$/, "")}.swbn`);
  writeFileSync(out, await signBundle(bytes, key, did));
  console.log(`Signed as ${did} → ${relative(process.cwd(), out) || out}`);
  if (!did.startsWith("did:key:")) {
    console.log(`The DID document must list ${multikey(rawPublicKey(key))} (Ed25519 Multikey).`);
  }
}

/**
 * Signs a published .swbn again with the key that signed it, adding the signed file list (range.ts), so its host can
 * serve it by range. Only the integrity block changes: the .wbn inside, its hash (what feeds and the cloud name a build
 * by), version and build stay. Written in place unless --out. A bundle that has the list already is left alone.
 */
async function resign(target, opts) {
  if (!opts.key) die("appos resign needs --key <keyfile>: the key that signed it.");
  const path = resolve(target);
  const bytes = readFileSync(path);
  if (!isSigned(bytes)) die(`${target} is not a signed bundle (.swbn).`);
  const block = readCborItem(bytes);
  const [, , attributes, signatures] = block.value;
  const id = attributes instanceof Map ? attributes.get("webBundleId") : undefined;
  if (typeof id !== "string" || !supportedDid(id)) die(`${target} names no supported DID.`);
  const out = resolve(opts.out ?? path);
  if (attributes.has("apposFiles")) {
    if (out !== path) writeFileSync(out, bytes);
    console.log(`${relative(process.cwd(), path) || path} has its file list already.`);
    return;
  }
  const key = readKey(resolve(opts.key));
  const raw = rawPublicKey(key);
  const signers = (Array.isArray(signatures) ? signatures : []).map(([a]) => (a instanceof Map ? a.get("ed25519PublicKey") : undefined));
  if (!signers.some((k) => k instanceof Uint8Array && Buffer.from(k).equals(raw))) {
    die(`${target} wasn't signed with this key; resign uses the key that signed it, so ${id}'s keys stay the same.`);
  }
  const wbn = bytes.subarray(block.end);
  const signed = await signBundle(wbn, key, id);
  if (innerHash(signed) !== innerHash(bytes)) die("The signed .wbn changed; nothing written.");
  writeFileSync(`${out}.part`, signed);
  renameSync(`${out}.part`, out);
  console.log(`Signed ${relative(process.cwd(), out) || out} again as ${id}, with its file list (hash ${innerHash(signed).slice(0, 16)}…, unchanged).`);
}

/** Builds and packs a folder into an unsigned .wbn. */
async function packCmd(target, opts) {
  const { path, bytes } = await load(target, opts);
  if (isSigned(bytes)) die(`${target} is signed; embed the .swbn as it is.`);
  const out = resolve(process.env.INIT_CWD ?? process.cwd(), opts.out ?? `${path.replace(/\.wbn$/i, "").replace(/\/+$/, "")}.wbn`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes);
  console.log(`Packed → ${relative(process.cwd(), out) || out} (${bytes.length} bytes, unsigned)`);
}

// --- Publishing updates (see src/lib/swbn/updates.ts for the format)

// Same rules as src/lib/swbn/release.ts: "version" is display text; the
// integer appos.build orders builds. Apps without a build order by a
// dot-number version, and any build is newer than any of those.

/** Same rule as parseVersion in src/lib/swbn/release.ts. */
const VERSION_RE = /^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){0,3}$/;
const CHANNEL_RE = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_BUILD = 2 ** 31 - 1;

const isBuild = (v) => Number.isInteger(v) && v >= 1 && v <= MAX_BUILD;
// eslint-disable-next-line no-control-regex
const isDisplayVersion = (v) => typeof v === "string" && v.length >= 1 && v.length <= 64 && !/[\u0000-\u001f\u007f]/.test(v);
const label = (e) => (isBuild(e?.build) ? `${e.version} (${e.build})` : String(e?.version));

function compareVersions(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** -1, 0, 1, as compareReleases in release.ts. */
function compareReleases(a, b) {
  const x = isBuild(a?.build) ? a.build : undefined;
  const y = isBuild(b?.build) ? b.build : undefined;
  if (x !== undefined && y !== undefined) return Math.sign(x - y);
  if (x !== undefined) return 1;
  if (y !== undefined) return -1;
  const va = VERSION_RE.test(a?.version) ? a.version : "0";
  const vb = VERSION_RE.test(b?.version) ? b.version : "0";
  return compareVersions(va, vb);
}

/** Newest first. */
const sortEntries = (list) => [...list].sort((a, b) => compareReleases(b, a));

const sameEntry = (v, r) => (isBuild(r.build) || isBuild(v?.build) ? v?.build === r.build : v?.version === r.version);

/** Every build any feed in `dir` lists. */
function feedsIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^updates(-[a-z][a-z0-9-]*)?\.json$/.test(f))
    .map((f) => ({ file: join(dir, f), list: readFeed(join(dir, f)) }));
}

/**
 * Signs a folder as `<name>-<version>-<build>.swbn` in --out and adds it to
 * the channel's feed there (made if missing): updates.json for stable (the
 * manifest's appos.update), updates-<channel>.json for --channel <name>
 * (or the file name of appos.channels[<name>]). Upload the folder's
 * contents to where those URLs point. With --keep <n>, the feed is then
 * pruned to its newest n builds (pruneFeeds).
 */
async function publish(target, opts) {
  if (!opts.key) die("appos publish needs --key <keyfile> (make one with appos keygen).");
  if (!opts.out) die("appos publish needs --out <dir> (where the .swbn files and updates.json live).");
  const keep = opts.keep === undefined ? undefined : keepCount(opts.keep);
  const base = process.env.INIT_CWD ?? process.cwd();
  if (!existsSync(resolve(base, target)) || !statSync(resolve(base, target)).isDirectory()) {
    die("appos publish takes an app folder.");
  }
  const { bytes, declared, manifest, slot } = await load(target, opts);
  if (!manifest) die("The app has no web app manifest; publish needs its \"version\" and appos.build.");
  const version = manifest.json.version;
  const rawBuild = manifest.json.appos?.build;
  const build = rawBuild === undefined ? undefined : rawBuild;
  if (build !== undefined && !isBuild(build)) {
    die(`${manifest.file}: appos.build must be a whole number from 1 to ${MAX_BUILD}, got ${JSON.stringify(rawBuild)}.`);
  }
  if (build !== undefined && !isDisplayVersion(version)) {
    die(`${manifest.file}: "version" must be 1 to 64 characters, got ${JSON.stringify(version)}.`);
  }
  if (build === undefined) {
    if (typeof version !== "string" || !VERSION_RE.test(version)) {
      die(
        `${manifest.file}: without appos.build, "version" must be like 1.2.3 (one to four numbers), got ${JSON.stringify(version)}. ` +
          "Add appos.build (a whole number that goes up with every build) to use any version text.",
      );
    }
    console.error(`Warning: ${manifest.file} has no appos.build. Add one (1, 2, 3, …); updates are then ordered by it.`);
  }
  const channel = opts.channel ?? "stable";
  if (!CHANNEL_RE.test(channel)) die(`--channel must be a name like beta, got ${channel}.`);
  const update = manifest.json.appos?.update;
  const channels = manifest.json.appos?.channels ?? {};
  const feedUrl = channel === "stable" ? update : channels[channel];
  if (update === undefined) {
    console.error(`Warning: ${manifest.file} has no appos.update, so installed copies won't look for updates.`);
  }
  for (const [what, url] of [["appos.update", update], ...Object.entries(channels).map(([n, u]) => [`appos.channels.${n}`, u])]) {
    // http only for local feeds (VITE_APPOS_DEV_UPDATE_ORIGINS in a dev dashboard).
    if (url !== undefined && (typeof url !== "string" || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url))) {
      die(`${manifest.file}: ${what} must be an https URL.`);
    }
  }
  if (channel !== "stable" && feedUrl === undefined) {
    console.error(`Warning: ${manifest.file} lists no appos.channels.${channel}, so App info won't offer it (a custom feed URL still works).`);
  }
  const key = readKey(resolve(base, opts.key));
  const did = resolveDid(opts.did ?? opts.id, key, declared);
  const name = String(slot).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "app";
  const outDir = resolve(base, opts.out);
  mkdirSync(outDir, { recursive: true });
  const listFile = opts.feed
    ? resolve(outDir, opts.feed)
    : join(outDir, typeof feedUrl === "string" && /\.json$/.test(new URL(feedUrl).pathname)
        ? basename(new URL(feedUrl).pathname)
        : channel === "stable" ? "updates.json" : `updates-${channel}.json`);
  const list = existsSync(listFile) ? readFeed(listFile) : { versions: [] };
  if (build !== undefined) {
    const top = sortEntries(list.versions.filter((v) => isBuild(v?.build)))[0];
    if (top && top.build > build) die(`${basename(listFile)} already has build ${top.build}. Builds only go up: use ${top.build + 1} or more.`);
    if (top && top.build === build && !opts.force) die(`${basename(listFile)} already has build ${build}. Use ${build + 1}, or pass --force to replace it.`);
    for (const feed of feedsIn(outDir)) {
      if (feed.file === listFile) continue;
      const other = feed.list.versions.find((v) => v?.build === build);
      if (other && !opts.force) {
        die(`${basename(feed.file)} already has build ${build}. Use a new build, or appos promote to list that one here.`);
      }
    }
  }
  const safe = String(version).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "v";
  const file = build !== undefined ? `${name}-${safe}-${build}.swbn` : `${name}-${version}.swbn`;
  const out = join(outDir, file);
  if (existsSync(out) && !opts.force) {
    die(`${out} exists. Raise ${build !== undefined ? "appos.build" : '"version"'} (installed copies only take higher builds), or pass --force.`);
  }
  writeFileSync(out, await signBundle(bytes, key, did));

  list.versions = sortEntries([
    // hash: SHA-512 of the inner .wbn, so the appOS cloud can use a copy it holds.
    { version, ...(build !== undefined ? { build } : {}), src: file, hash: crypto.createHash("sha512").update(bytes).digest("hex") },
    ...list.versions.filter((v) => !sameEntry(v, { version, build })),
  ]);
  writeFeed(listFile, list);
  console.log(`Signed ${name} ${label({ version, build })} as ${did} → ${relative(process.cwd(), out) || out}`);
  console.log(`${basename(listFile)} lists ${list.versions.length} version${list.versions.length === 1 ? "" : "s"}: ${list.versions.map(label).join(", ")}`);
  if (keep !== undefined) pruneFeeds([listFile], keep);
  if (typeof feedUrl === "string") {
    console.log(`Upload ${relative(process.cwd(), outDir) || outDir}/ so that ${feedUrl} is its ${basename(listFile)}.`);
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
 * channels). Only bundles in the feed's own folder are deleted; installed
 * copies and the appOS cloud hold their own copies by hash, and clients only
 * ever take a build above the one they run.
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
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), target);
  if (!existsSync(path)) die(`No feed or folder at ${path}.`);
  const files = statSync(path).isDirectory() ? feedsIn(path).map((f) => f.file) : [path];
  if (files.length === 0) die(`${path} has no updates*.json feed.`);
  if (pruneFeeds(files, keep).length === 0) console.log("Nothing to delete.");
}

/**
 * Copies a build's entry from one feed to another, as signed: promoting a
 * beta build to stable. `from`/`to` are channel names (files in <dir>:
 * stable is updates.json, beta is updates-beta.json) or paths to .json
 * feeds. A bundle the target feed's folder lacks is copied next to it.
 */
function promote(dir, opts) {
  if (!opts.from || !opts.to) die("appos promote needs --from <channel|feed.json> and --to <channel|feed.json>.");
  const base = process.env.INIT_CWD ?? process.cwd();
  const root = resolve(base, dir);
  const fromFile = feedFile(root, opts.from, base);
  const toFile = feedFile(root, opts.to, base);
  if (fromFile === toFile) die("--from and --to are the same feed.");
  if (!existsSync(fromFile)) die(`No feed at ${fromFile}.`);
  const from = readFeed(fromFile);
  const builds = from.versions.filter((v) => isBuild(v?.build));
  let entry;
  // opts.build is true/false (--no-build) unless --build <n> was given.
  if (typeof opts.build === "string") {
    const want = Number(opts.build);
    if (!isBuild(want)) die(`--build must be a whole number from 1, got ${opts.build}.`);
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
    const hash = innerHash(bytes);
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
function feedFile(root, value, base) {
  if (/\.json$/i.test(value)) return resolve(base, value);
  if (!CHANNEL_RE.test(value)) die(`"${value}" is not a channel name (like beta) or a .json feed.`);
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

/** SHA-512 of the .wbn inside a .swbn (what feeds list as `hash`). */
function innerHash(swbn) {
  if (!isSigned(swbn)) die("Not a signed bundle (.swbn).");
  return crypto.createHash("sha512").update(swbn.subarray(cborLength(swbn, 0))).digest("hex");
}

/** The end offset of the CBOR item at `at` (enough for integrity blocks). */
function cborLength(b, at) {
  const major = b[at] >> 5;
  const info = b[at] & 31;
  let n;
  let p = at + 1;
  if (info < 24) n = info;
  else if (info === 24) (n = b[p]), (p += 1);
  else if (info === 25) (n = b.readUInt16BE(p)), (p += 2);
  else if (info === 26) (n = b.readUInt32BE(p)), (p += 4);
  else if (info === 27) (n = Number(b.readBigUInt64BE(p))), (p += 8);
  else die("Unsupported CBOR in the integrity block.");
  if (major === 0 || major === 1 || major === 7) return p;
  if (major === 2 || major === 3) return p + n;
  if (major === 4) {
    for (let i = 0; i < n; i++) p = cborLength(b, p);
    return p;
  }
  if (major === 5) {
    for (let i = 0; i < 2 * n; i++) p = cborLength(b, p);
    return p;
  }
  if (major === 6) return cborLength(b, p);
  die("Unsupported CBOR in the integrity block.");
}

function keygen(target, opts) {
  const file = resolve(target ?? "appos-signing.key");
  if (existsSync(file)) die(`${file} exists; not overwriting it.`);
  const did = opts.did ?? "did:web:example.com";
  if (!did.startsWith("did:web:") || !supportedDid(did)) die(`"${did}" is not a did:web like did:web:example.com:apps:todo.`);
  const key = writeKey(file);
  const raw = rawPublicKey(key);
  console.log(`Private key: ${file} (mode 600). Keep it secret.`);
  console.log(`did:key:     ${didKey(raw)}`);
  console.log(`Multikey:    ${multikey(raw)}`);
  console.log(`\nSigned as its did:key (the default), the app needs nothing published.`);
  console.log(`To publish it as ${did}, serve this at ${didWebUrl(did)}`);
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
  console.log(`\nThen: appos sign <dir> --key ${relative(process.cwd(), file) || file} --did ${did}`);
}

function origin(did, opts) {
  if (!supportedDid(did)) die(`"${did}" is not a supported DID (did:key, did:web or did:plc).`);
  const template = opts.sandbox ?? process.env.VITE_APPOS_SANDBOX_ORIGIN ?? "https://{key}.apps.auiusercontent.com";
  console.log(template.replace("{key}", originLabel(did)));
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
  const key = opts.key ? readKey(resolve(opts.key)) : devKey(path, variant);
  const did = resolveDid(opts.did ?? opts.id, key, declared);
  console.error(`Signed as ${did}`);
  return signBundle(bytes, key, did);
}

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
  const base = process.env.INIT_CWD ?? process.cwd();
  const dir = resolve(base, target);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) die("appos dev takes an app folder.");
  const url = appUrl(opts);
  findToken(opts.token);
  const slot = opts.name ?? `${basename(dir)}-dev`;
  const ms = Number(process.env.APPOS_DEV_DEBOUNCE_MS ?? 300);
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
      if (!first) console.error(`\nChange in ${relative(process.cwd(), dir) || "."}: rebuilding…`);
      first = false;
      const { bytes: wbn, declared } = await load(dir, opts);
      const hash = crypto.createHash("sha256").update(wbn).digest("hex");
      if (hash === lastHash) {
        console.error("No change in the built app; not pushed.");
        return;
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
  console.error(`Watching ${relative(process.cwd(), dir) || "."} for changes (Ctrl-C to stop).`);
  const stop = () => {
    runner.cancel();
    watcher.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Server secrets (docs/nextjs.md, "Server secrets"; cloud/secrets.ts)

/** KEY=value lines of a .env file; quotes are stripped, # comments skipped. */
function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    const q = /^(['"])([\s\S]*)\1$/.exec(v);
    if (q) v = q[1] === '"' ? q[2].replace(/\\n/g, "\n") : q[2];
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

const ENV_FILES = [".env", ".env.production", ".env.local", ".env.production.local"];

/** Uploads the app server's env, signed with the app's key; the cloud replaces what it had. */
async function secrets(target, opts) {
  if (!opts.key) die("appos secrets needs --key <keyfile>: the key that signs the app.");
  const dir = resolve(process.env.INIT_CWD ?? process.cwd(), target);
  const files = opts.env ? [resolve(dir, opts.env)] : ENV_FILES.map((f) => join(dir, f));
  const env = {};
  for (const f of files) if (existsSync(f)) Object.assign(env, parseEnvFile(readFileSync(f, "utf8")));
  const values = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith("NEXT_PUBLIC_")));
  const key = readKey(resolve(opts.key));
  const built = [".next/appos", "dist", "build", "out"].map((d) => join(dir, d)).find((d) => existsSync(join(d, "index.html")));
  const did = resolveDid(opts.did ?? opts.id, key, built ? manifestDid(built) : undefined);
  const payload = Buffer.from(JSON.stringify({ type: "appos-secrets", did, iat: Date.now(), secrets: values }));
  const b64 = (b) => Buffer.from(b).toString("base64url");
  const cloud = (opts.cloud ?? process.env.APPOS_CLOUD_URL ?? "https://appos.assistant-ui.workers.dev").replace(/\/+$/, "");
  const res = await fetch(`${cloud}/api/cloud/secrets/${encodeURIComponent(did)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: b64(payload), sig: b64(crypto.sign(null, payload, key)), key: b64(rawPublicKey(key)) }),
  }).catch((e) => die(`Could not reach ${cloud}: ${e.cause?.message ?? e.message}`));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) die(`The cloud refused the secrets: ${res.status} ${body.message ?? body.error ?? ""}`);
  const names = Object.keys(values);
  console.log(`${did}: ${names.length ? names.join(", ") : "no secrets"} set (revision ${body.rev}).`);
}

// --- git's credential helper (docs/oauth.md, "git")
//
// `git clone <appOS>/<handle>/<folders>/<name>.git` for a file shared with you: appOS answers 401, git asks this
// helper, and the helper signs in to that one file through appOS's OAuth server: the person allows it on appOS's own
// page (a browser), PKCE S256, a loopback redirect, `appos_via: "git"`. It keeps each file's tokens in
// ~/.config/appos/git/ (0600), refreshes them before they run out, and hands git the access token as the password
// (git sends Basic; appOS reads a file token there). It never prints a token or puts one in a URL. It is pinned to
// one appOS (--origin) and answers git about nothing else, so a helper entry that git runs for other hosts can't make
// it register or ask for consent anywhere else. `appos git-setup` points git at it for that origin.

const DEFAULT_CLOUD = "https://appos.assistant-ui.workers.dev";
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
 * The helper's client_id: appOS's own git client, built into its OAuth server (cloud/oauth.ts, APPOS_CLIENTS), whose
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
 * segment encoded as the cloud encodes it. Undefined for any origin but the pinned one: the helper never fetches,
 * registers or opens a page anywhere else. git decodes the path before it sends it; it sends one only with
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
  for (const k of ["registration_endpoint", "revocation_endpoint"]) if (meta[k] !== undefined && !on(meta[k])) throw new GitError(`${origin}'s ${k} is not on ${origin}.`);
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
  const raw = (target ?? process.env.APPOS_CLOUD_URL ?? DEFAULT_CLOUD).replace(/\/+$/, "");
  let u;
  try {
    u = new URL(raw);
  } catch {
    die(`${raw} is not a URL. Give appOS's origin, like ${DEFAULT_CLOUD}.`);
  }
  if (u.origin !== raw) die(`Give appOS's origin only, like ${DEFAULT_CLOUD}.`);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname))) die("git signs in to appOS over https (or http to this machine).");
  const helper = `!${shellQuote(nodePath())} ${shellQuote(realpathSync(fileURLToPath(import.meta.url)))} git-credential --origin ${shellQuote(u.origin)}`;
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

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "--version" || cmd === "version") {
  console.log(CLI_VERSION);
  process.exit(0);
}
const opts = parseArgs(rest);
if (cmd === "push" && opts._.length === 1) await push(opts._[0], opts);
else if (cmd === "dev" && opts._.length === 1) await dev(opts._[0], opts);
else if (cmd === "sign" && opts._.length === 1) await sign(opts._[0], opts);
else if (cmd === "resign" && opts._.length === 1) await resign(opts._[0], opts);
else if (cmd === "pack" && opts._.length === 1) await packCmd(opts._[0], opts);
else if (cmd === "publish" && opts._.length === 1) await publish(opts._[0], opts);
else if (cmd === "promote" && opts._.length === 1) promote(opts._[0], opts);
else if (cmd === "prune" && opts._.length === 1) prune(opts._[0], opts);
else if (cmd === "keygen" && opts._.length <= 1) keygen(opts._[0], opts);
else if (cmd === "origin" && opts._.length === 1) origin(opts._[0], opts);
else if (cmd === "secrets" && opts._.length === 1) await secrets(opts._[0], opts);
else if (cmd === "git-credential" && opts._.length === 1) await gitCredential(opts._[0], opts);
else if (cmd === "git-setup" && opts._.length <= 1) gitSetup(opts._[0]);
else usage();
