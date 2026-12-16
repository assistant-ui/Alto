// A convert or craft run's app, packed and signed inside a container of its own (runner.ts starts it as `node`, with no
// network and no token, the run's folder at /work and appOS's kit at /appos, both read-only). A convert run's agent
// left the built app in /work/dist. A craft run's is Craft Anything's app/ folder, whose site is where Craft Anything
// looks for it (dist/, build/ or out/, or app/ itself); argv[1] is JSON then, { craft: <the app's name>, work: <the
// app/ folder> }, and a site without a web app manifest gets one by that name. appOS Cloud's runner signs in its own
// container, where argv[1] also says where the kit is ({ kit }; /appos unless given). A copy of it gets the manifest's
// identity cleared (no appos.did, update, channels, build or minimumBuild: the app is signed as build 1 of the did:key
// of a key made here, for this run alone) and must list no appos.network. Then appOS's own CLI makes the key and signs
// the bundle, and the key goes with the container (or, in appOS Cloud's, with its temporary folder). It prints one
// JSON line, { name, did, bundle } (the bundle base64), or exits 1 with why on stderr: also for a bundle past
// argv[1]'s `max` bytes, which the runner keeps no larger (LIMITS.app).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Where the copy, the key and the bundle are made: gone when it ends, however it ends (appOS Cloud's container stays).
const tmp = mkdtempSync(join(tmpdir(), "bakeoff-sign-"));
const fail = (why) => {
  rmSync(tmp, { recursive: true, force: true });
  process.stderr.write(`${why}\n`);
  process.exit(1);
};
const { craft, work = "/work", kit = "/appos", max } = JSON.parse(process.argv[1] ?? "{}");
// A convert run's app is in dist/, or, built with @assistant-ui/appos/vite's appos() (which leaves only app.wbn in dist/),
// in the unpacked build appos() keeps beside it.
const dist = (craft === undefined ? ["dist", "node_modules/.appos/dist"] : ["dist", "build", "out", "."]).map((d) => join(work, d)).find((d) => existsSync(join(d, "index.html")));
if (!dist) fail(`There's no built app: ${craft === undefined ? "dist/index.html is missing" : "app/ has no index.html, in dist/, build/, out/ or itself"}.`);
const app = join(tmp, "app");
// Links are followed: what they point at in this container is copied, nothing outside it.
cpSync(dist, app, { recursive: true, dereference: true });

let html = readFileSync(join(app, "index.html"), "utf8");
let tag = (html.match(/<link\b[^>]*>/gi) ?? []).find((t) => /\brel\s*=\s*["']?manifest\b/i.test(t));
if (!tag && craft !== undefined && !existsSync(join(app, "manifest.json"))) {
  // Craft Anything builds a website, not an app: it gets the manifest an appOS app needs, linked from its page.
  writeFileSync(join(app, "manifest.json"), JSON.stringify({ name: String(craft).slice(0, 100) || "App", start_url: "/", display: "standalone" }, null, 2));
  tag = '<link rel="manifest" href="/manifest.json">';
  html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${tag}</head>`) : `${tag}\n${html}`;
  writeFileSync(join(app, "index.html"), html);
}
const href = tag && /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
const manifestPath = href && !/^[a-z]+:/i.test(href) ? resolve(app, `.${href.startsWith("/") ? "" : "/"}${href.replace(/[?#].*$/, "")}`) : undefined;
if (!manifestPath?.startsWith(`${app}/`) || !existsSync(manifestPath)) fail("The built app has no web app manifest (a <link rel=\"manifest\"> in index.html).");
let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch (e) {
  fail(`The manifest isn't JSON: ${e.message}`);
}
const appos = { ...(manifest.appos ?? {}) };
// An older manifest's "none" lists no host, as no appos.network does.
if (appos.network !== undefined && appos.network !== "none") fail(`The manifest asks for appos.network ${JSON.stringify(appos.network)}; Bakeoff signs only apps whose backend lists no host (no appos.network).`);
delete appos.did;
delete appos.update;
delete appos.channels;
delete appos.build;
delete appos.minimumBuild;
delete appos.network;
manifest.appos = appos;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

const cli = (args) => execFileSync(process.execPath, [join(kit, "scripts/appos.mjs"), ...args], { cwd: tmp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const key = join(tmp, "key.pem");
let did;
try {
  did = /did:key:z[1-9A-HJ-NP-Za-km-z]+/.exec(cli(["keygen", key]))?.[0];
  if (!did) fail("appos keygen made no did:key.");
  cli(["sign", app, "--key", key, "--out", join(tmp, "app.swbn"), "--no-build", "--build", "1"]);
} catch (e) {
  fail(`appos couldn't sign the app: ${(e.stderr || e.message || String(e)).toString().trim().split("\n").slice(-5).join(" ")}`);
} finally {
  rmSync(key, { force: true });
}
const name = String(manifest.name || manifest.short_name || "App").slice(0, 100);
// Before it's base64, past what the runner reads: uploadApp's own sentence.
const size = statSync(join(tmp, "app.swbn")).size;
if (size > max) fail(`The app is ${Math.round(size / 1e6)} MB; Bakeoff keeps apps up to ${max / 1024 / 1024} MB.`);
const bundle = readFileSync(join(tmp, "app.swbn")).toString("base64");
rmSync(tmp, { recursive: true, force: true });
process.stdout.write(`${JSON.stringify({ name, did, bundle })}\n`);
