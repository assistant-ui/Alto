// pnpm -C apps/desktop release: build the app with the next build number, ad-hoc
// sign it, zip it, and stage it in the update feed directory:
//   <out>/appOS-Desktop-<version>-b<build>.zip   this build
//   <out>/latest.unsigned.json                   the feed, unsigned (written last): sign-feed.cjs signs it into
//                                                latest.json, the one the updater reads, in a step of its own
// Flags: --out=<dir> (default ~/.appos/desktop-dl, or APPOS_DESKTOP_DL),
// --build=<n> (default: the highest build of latest.json and an unsigned one staged, + 1), --notes=<text>,
// --install=<path.app> (also copy the built app there).
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = path.resolve(arg("out") ?? process.env.APPOS_DESKTOP_DL ?? path.join(os.homedir(), ".appos/desktop-dl"));
const pkg = require("./package.json");
const version = pkg.version;

// An unsigned feed staged and never signed counts too, so a build number is never handed out twice.
function feedBuild() {
  const of = (file) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(out, file), "utf8")).build | 0;
    } catch {
      return 0;
    }
  };
  return Math.max(of("latest.json"), of("latest.unsigned.json"));
}
const build = arg("build") ? Number(arg("build")) : feedBuild() + 1;
if (!Number.isInteger(build) || build < 1) throw new Error(`bad build ${build}`);
const notes = arg("notes") ?? `appOS Desktop ${version} (build ${build})`;
// The build never holds the release key: electron-builder and every command here inherit this environment.
// sign-feed.cjs signs the feed afterwards, alone with the key.
if (process.env.APPOS_DESKTOP_RELEASE_KEY) throw new Error("Build without APPOS_DESKTOP_RELEASE_KEY: only sign-feed.cjs reads the key.");

const sh = (cmd, args) => execFileSync(cmd, args, { cwd: __dirname, stdio: "inherit" });

console.log(`release ${version} (build ${build}) → ${out}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "appos-release-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
// The package.json config plus the build number (CFBundleVersion, and
// `appBuild` in the packaged package.json, which the updater reads).
const config = path.join(tmp, "electron-builder.json");
fs.writeFileSync(config, JSON.stringify({ ...pkg.build, buildVersion: String(build), extraMetadata: { appBuild: build } }));
sh("pnpm", ["exec", "electron-builder", "--mac", "--dir", "--config", config]);
const app = path.join(__dirname, "dist/mac-arm64", `${pkg.productName}.app`);
sh("codesign", ["--force", "--deep", "-s", "-", app]);

const name = `appOS-Desktop-${version}-b${build}.zip`;
const zip = path.join(tmp, name);
sh("ditto", ["-c", "-k", "--keepParent", app, zip]);
const sha256 = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");

fs.mkdirSync(out, { recursive: true });
// Copy then rename, so the server never serves a half-written file.
const put = (src, dest) => {
  fs.copyFileSync(src, `${dest}.tmp`);
  fs.renameSync(`${dest}.tmp`, dest);
};
put(zip, path.join(out, name));
const feed = { version, build, url: name, sha256, notes };
fs.writeFileSync(path.join(tmp, "latest.unsigned.json"), `${JSON.stringify(feed, null, 2)}\n`);
put(path.join(tmp, "latest.unsigned.json"), path.join(out, "latest.unsigned.json"));
// Keep the last three versioned zips.
const old = fs
  .readdirSync(out)
  .map((f) => ({ f, b: Number(/^appOS-Desktop-.+-b(\d+)\.zip$/.exec(f)?.[1]) }))
  .filter((x) => x.b && x.b <= build - 3);
for (const { f } of old) fs.rmSync(path.join(out, f));

const install = arg("install");
if (install) {
  fs.rmSync(install, { recursive: true, force: true });
  sh("ditto", [app, install]);
  console.log(`installed ${install}`);
}
console.log(`built ${name} (sha256 ${sha256}); now sign the feed: nomos secret run APPOS_DESKTOP_RELEASE_KEY -- node apps/desktop/sign-feed.cjs`);
