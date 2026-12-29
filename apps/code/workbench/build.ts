// Builds the workbench the Code app runs (apps/code): Code-OSS's web build (gulp vscode-web-min) from source at
// the pinned tag, with our patches (patches/), trimmed (trim.ts) and copied into public/vscode/, which `vite build`
// puts in the bundle. Code-OSS is MIT; Microsoft's own web build is licensed for development devices only.
//
//   node apps/code/workbench/build.ts                     clones the tag into ~/.cache/alto/vscode-<version> (or reuses it)
//   VSCODE_SRC=<dir> node apps/code/workbench/build.ts    an existing checkout of the tag
//
// The checkout is this build's own: each run puts its tracked files back as the tag has them and applies the patches
// again, so a patch removed or edited since the last run builds as it now is.
// Code-OSS installs and builds with the Node in its .nvmrc, run through fnm, and its pinned pnpm. The output of the
// gulp step lands next to the checkout (<dir>/../vscode-web), as Code-OSS's build puts it.
import { execFileSync, type ExecFileSyncOptions } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { DROPPED, EXCLUDED_EXTENSIONS, keep } from "./trim.ts";

/** The Code-OSS release this app runs: its tag and that tag's commit. */
const VERSION = "1.151.1";
const COMMIT = "5333c1dd678257d8b3d71cbd683e0923ad2d3d0d";

/**
 * What `alto push` takes (scripts/dev/relay.ts, 128 MiB), less the 43 MiB the app adds (its page, extensions, Linux kernel
 * and distro image); the build warns past it.
 */
const RELAY_CAP = 85 * 2 ** 20;

const app = dirname(import.meta.dirname);
const out = join(app, "public/vscode");
const src = process.env.VSCODE_SRC ?? join(homedir(), ".cache/alto", `vscode-${VERSION}`);

const run = (cmd: string, args: string[], options: ExecFileSyncOptions = {}) =>
  execFileSync(cmd, args, { cwd: src, stdio: "inherit", ...options });
const git = (...args: string[]) => execFileSync("git", args, { cwd: src, encoding: "utf8" }).trim();

if (!existsSync(src)) {
  run("git", ["clone", "--depth", "1", "--branch", VERSION, "https://github.com/microsoft/vscode.git", src], { cwd: homedir() });
}
const head = git("rev-parse", "HEAD");
if (head !== COMMIT) throw new Error(`${src} is at ${head}, not ${VERSION} (${COMMIT}).`);

// Untracked files a patch added go too; ignored ones (node_modules, the build's output) stay.
run("git", ["checkout", "--", "."]);
run("git", ["clean", "-fdq"]);
for (const patch of readdirSync(join(import.meta.dirname, "patches")).filter((f) => f.endsWith(".patch")).sort()) {
  run("git", ["apply", join(import.meta.dirname, "patches", patch)]);
  console.log(`${patch}: applied`);
}

// Code-OSS's own Node (its preinstall refuses another major) and pnpm (packageManager in its package.json).
const node = readFileSync(join(src, ".nvmrc"), "utf8").trim();
run("fnm", ["install", node]);
const pnpm = (...args: string[]) => run("fnm", ["exec", `--using=${node}`, "--", "pnpm", ...args], { env: { ...process.env, VSCODE_EXCLUDE_EXTENSIONS: EXCLUDED_EXTENSIONS.join(",") } });
if (!existsSync(join(src, "node_modules"))) pnpm("install", "--frozen-lockfile");
pnpm("run", "gulp", "vscode-web-min");

const built = join(src, "../vscode-web");
for (const path of DROPPED) if (!existsSync(join(built, path))) console.warn(`${path} isn't in this build any more: take it off DROPPED (workbench/trim.ts).`);
rmSync(out, { recursive: true, force: true });
cpSync(built, out, { recursive: true, filter: (path) => statSync(path).isDirectory() || keep(relative(built, path).split("\\").join("/")) });
cpSync(join(src, "LICENSE.txt"), join(out, "LICENSE.txt"));

let bytes = 0;
const size = (dir: string) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) size(path);
    else bytes += statSync(path).size;
  }
};
size(out);
const mib = (n: number) => `${(n / 2 ** 20).toFixed(1)} MiB`;
console.log(`\nCode-OSS ${VERSION} → ${relative(process.cwd(), out)}: ${mib(bytes)}`);
if (bytes > RELAY_CAP) console.warn(`That's past the ${mib(RELAY_CAP)} \`alto push\` takes; trim more (workbench/trim.ts).`);
