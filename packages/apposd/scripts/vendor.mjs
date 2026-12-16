// Checks, or builds again, vendor/'s @assistant-ui/pinboard with its sandbox (harness-sdk#1086). It isn't released
// (npm's 0.20.4 has no /sandbox), so vendor/ holds that branch's build and vendor.json pins the commit it came from and
// what it hashes to. Check the committed tarball:
//
//   node scripts/vendor.mjs --check
//
// Or build it again from your own harness-sdk checkout, which only needs the commit (fetch #1086's branch there):
//
//   node scripts/vendor.mjs --harness ~/harness-sdk
//
// The commit is exported clean (git archive) into a temporary folder, installed and built there, so your checkout's
// branch and changes don't matter. A build whose bytes differ from vendor.json writes nothing. The bytes are the same
// on macOS and Linux, x64 and arm64. After vendor/ changes, run `pnpm install --force`: the tarball keeps its name, so
// pnpm would keep the Pinboard it installed before.
//
// Exits 0 when vendor/ is written (or, with --check, matches), 1 when a build fails or a file differs, 2 on bad usage.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pins = JSON.parse(readFileSync(join(root, "vendor.json"), "utf8"));

let args;
try {
  args = parseArgs({ options: { harness: { type: "string" }, check: { type: "boolean" } } }).values;
} catch (e) {
  args = {};
  console.error(e.message);
}
if (args.check ? args.harness : !args.harness) {
  console.error("Usage: node scripts/vendor.mjs --check");
  console.error("       node scripts/vendor.mjs --harness <harness-sdk checkout>     (builds it again)");
  process.exit(2);
}

const run = (cmd, argv, cwd) => execFileSync(cmd, argv, { cwd, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
/** Every file vendor/ holds, by its path there, and the SHA-256 vendor.json pins for it. */
const files = pins.pinboard.sha256;

if (args.check) {
  const differs = Object.entries(files).filter(([f, want]) => !existsSync(join(root, "vendor", f)) || sha256(join(root, "vendor", f)) !== want);
  for (const [f] of differs) console.error(existsSync(join(root, "vendor", f)) ? `vendor/${f} differs from vendor.json.` : `vendor/${f} is missing.`);
  if (differs.length > 0) {
    console.error("Check out vendor/ again (git checkout -- vendor), or build it with `node scripts/vendor.mjs --harness …`.");
    process.exit(1);
  }
  console.log("vendor/ matches vendor.json.");
  process.exit(0);
}

/** The pinned commit, exported clean into `into`. */
function exportCommit(pin, checkout, into) {
  try {
    run("git", ["-C", checkout, "cat-file", "-e", `${pin.commit}^{commit}`]);
  } catch {
    throw new Error(`${checkout} doesn't have ${pin.commit} (${pin.from}). Fetch that branch there, then run this again.`);
  }
  mkdirSync(into, { recursive: true });
  const tar = `${into}.tar`;
  run("git", ["-C", checkout, "archive", "--output", tar, pin.commit]);
  run("tar", ["-xf", tar, "-C", into]);
}

/**
 * `pnpm pack` writes each `workspace:` dependency's version, but in an order that changes from run to run, so the
 * tarball's bytes would too. Write them here first, as pnpm would, and the package.json keeps its own order.
 */
function pinWorkspaceVersions(repo, manifest) {
  const versions = new Map();
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && e.name !== "node_modules" && !e.name.startsWith(".")) walk(join(dir, e.name));
      else if (e.isFile() && e.name === "package.json") {
        const { name, version } = JSON.parse(readFileSync(join(dir, e.name), "utf8"));
        if (name && version) versions.set(name, version);
      }
    }
  };
  walk(repo);
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"]) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (!spec.startsWith("workspace:")) continue;
      const version = versions.get(name);
      if (!version) throw new Error(`Pinboard depends on ${name} from its workspace, which the export doesn't have.`);
      const range = spec.slice("workspace:".length);
      pkg[field][name] = range === "*" ? version : range === "^" || range === "~" ? `${range}${version}` : range;
    }
  }
  writeFileSync(manifest, `${JSON.stringify(pkg, null, 2)}\n`);
}

const work = mkdtempSync(join(tmpdir(), "apposd-vendor-"));
const out = join(work, "out");
try {
  const pinboard = pins.pinboard;
  console.log(`@assistant-ui/pinboard from ${pinboard.commit.slice(0, 10)} (${pinboard.from})`);
  exportCommit(pinboard, resolve(args.harness), join(work, "harness"));
  run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline", "--ignore-scripts", "--filter", "@assistant-ui/pinboard..."], join(work, "harness"));
  const pkg = join(work, "harness", "packages/pinboard/pinboard-js");
  run("pnpm", ["run", "build"], pkg);
  pinWorkspaceVersions(join(work, "harness"), join(pkg, "package.json"));
  mkdirSync(out, { recursive: true });
  run("pnpm", ["pack", "--pack-destination", out], pkg);
  // A gzip header names the system that wrote it (byte 9: 3 for Unix, 19 for macOS), the one byte a Mac's pack and a
  // Linux machine's differ in. Write Unix's on both, so both build the bytes vendor.json pins.
  for (const f of Object.keys(files)) {
    const tgz = readFileSync(join(out, f));
    if (tgz[0] !== 0x1f || tgz[1] !== 0x8b) throw new Error(`pnpm pack wrote ${f}, but not as gzip, which this script expects.`);
    tgz[9] = 3;
    writeFileSync(join(out, f), tgz);
  }

  const differs = Object.entries(files).filter(([f, want]) => sha256(join(out, f)) !== want);
  if (differs.length > 0) {
    for (const [f, want] of differs) console.error(`${f} built as ${sha256(join(out, f))}, but vendor.json says ${want}.`);
    throw new Error("The build differs from vendor.json, so vendor/ is unchanged. Check the toolchain (Node, pnpm) against the one that made it.");
  }
  for (const f of Object.keys(files)) {
    mkdirSync(dirname(join(root, "vendor", f)), { recursive: true });
    copyFileSync(join(out, f), join(root, "vendor", f));
  }
  console.log("vendor/ is built and matches vendor.json. Next: pnpm install --force (the tarball keeps its name, so pnpm would keep its old copy)");
} catch (e) {
  const detail = e.stderr?.toString().trim().split("\n").slice(-5).join("\n");
  console.error(`${e.message.split("\n")[0]}${detail ? `\n${detail}` : ""}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
