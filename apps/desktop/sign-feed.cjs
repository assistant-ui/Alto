// The Desktop release's second step, after release.cjs built it with no key in its environment: signs
// <out>/latest.unsigned.json into <out>/latest.json, the feed the updater reads, with APPOS_DESKTOP_RELEASE_KEY (the
// release key's PEM), and only then publishes the build as appOS-Desktop.zip, the first-install download. Run it alone with the key, so nothing else sees it:
//   nomos secret run APPOS_DESKTOP_RELEASE_KEY -- node apps/desktop/sign-feed.cjs [--out=<dir>]
// It runs no other program. It checks the key is pinned (release-key.cjs) and that the zip the feed names is the one
// on disk (its sha256) before it signs.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { RELEASE_KEYS, signFeed } = require("./release-key.cjs");

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = path.resolve(arg("out") ?? process.env.APPOS_DESKTOP_DL ?? path.join(os.homedir(), ".appos/desktop-dl"));

const pem = process.env.APPOS_DESKTOP_RELEASE_KEY;
if (!pem) throw new Error("Run under nomos secret run APPOS_DESKTOP_RELEASE_KEY: the feed is signed with the release key.");
const key = crypto.createPrivateKey(pem);
const publicKey = crypto.createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64");
if (!RELEASE_KEYS.includes(publicKey)) throw new Error(`APPOS_DESKTOP_RELEASE_KEY isn't pinned in release-key.cjs's RELEASE_KEYS (${RELEASE_KEYS.length} pinned).`);

const unsigned = path.join(out, "latest.unsigned.json");
const { version, build, url, sha256, notes } = JSON.parse(fs.readFileSync(unsigned, "utf8"));
const zip = path.join(out, path.basename(url));
const onDisk = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
if (onDisk !== sha256) throw new Error(`${zip} isn't the build latest.unsigned.json names (sha256 ${onDisk}, not ${sha256}).`);
const feed = { version, build, url, sha256, notes };
const tmp = path.join(out, "latest.json.tmp");
fs.writeFileSync(tmp, `${JSON.stringify({ ...feed, signature: signFeed(feed, key) }, null, 2)}\n`);
fs.renameSync(tmp, path.join(out, "latest.json"));
// The first-install download: the zip whose sha256 was just checked, copied then renamed so it's never half-written.
fs.copyFileSync(zip, path.join(out, "appOS-Desktop.zip.tmp"));
fs.renameSync(path.join(out, "appOS-Desktop.zip.tmp"), path.join(out, "appOS-Desktop.zip"));
fs.rmSync(unsigned);
console.log(`signed latest.json: ${version} (build ${build}), ${url}`);
