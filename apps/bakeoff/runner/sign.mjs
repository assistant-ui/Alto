// A convert run's app, packed and signed inside a container of its own (runner.ts starts it as `node`, with no network
// and no token, the run's folder at /work and appOS's kit at /appos, both read-only). The agent left the built app in
// /work/dist. A copy of it gets the manifest's identity cleared (no appos.did, update or channels: the app is signed
// as the did:key of a key made here, for this run alone) and must say appos.network "none". Then appOS's own CLI
// makes the key and signs the bundle, and the key goes with the container. It prints one JSON line,
// { name, did, bundle } (the bundle base64), or exits 1 with why on stderr.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const fail = (why) => {
  process.stderr.write(`${why}\n`);
  process.exit(1);
};
const dist = "/work/dist";
if (!existsSync(join(dist, "index.html"))) fail("There's no built app: /work/dist/index.html is missing.");
const app = "/tmp/app";
// Links are followed: what they point at in this container is copied, nothing outside it.
cpSync(dist, app, { recursive: true, dereference: true });

const html = readFileSync(join(app, "index.html"), "utf8");
const tag = (html.match(/<link\b[^>]*>/gi) ?? []).find((t) => /\brel\s*=\s*["']?manifest\b/i.test(t));
const href = tag && /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
// appOS reads only the manifest the page links, as the web does.
if (!href) fail('The built app\'s index.html links no web app manifest (<link rel="manifest">).');
const manifestPath = !/^[a-z]+:/i.test(href) ? resolve(app, `.${href.startsWith("/") ? "" : "/"}${href.replace(/[?#].*$/, "")}`) : "";
if (!manifestPath.startsWith(`${app}/`) || !existsSync(manifestPath)) fail(`index.html links its web app manifest at ${href}, which the built app has no file for.`);
let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch (e) {
  fail(`The manifest isn't JSON: ${e.message}`);
}
const appos = { ...(manifest.appos ?? {}) };
if (appos.network !== undefined && appos.network !== "none") fail(`The manifest asks for appos.network ${JSON.stringify(appos.network)}; Bakeoff signs only apps with "network": "none".`);
delete appos.did;
delete appos.update;
delete appos.channels;
appos.network = "none";
manifest.appos = appos;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

const cli = (args) => execFileSync(process.execPath, ["/appos/scripts/appos.mjs", ...args], { cwd: "/tmp", encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const key = "/tmp/key.pem";
let did;
try {
  did = /did:key:z[1-9A-HJ-NP-Za-km-z]+/.exec(cli(["keygen", key]))?.[0];
  if (!did) fail("appos keygen made no did:key.");
  cli(["sign", app, "--key", key, "--out", "/tmp/app.swbn", "--no-build"]);
} catch (e) {
  fail(`appos couldn't sign the app: ${(e.stderr || e.message || String(e)).toString().trim().split("\n").slice(-5).join(" ")}`);
} finally {
  rmSync(key, { force: true });
}
const name = String(manifest.name || manifest.short_name || "App").slice(0, 100);
process.stdout.write(`${JSON.stringify({ name, did, bundle: readFileSync("/tmp/app.swbn").toString("base64") })}\n`);
