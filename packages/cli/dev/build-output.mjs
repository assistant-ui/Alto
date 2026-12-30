import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, relative, resolve } from "node:path";
import { packFiles } from "../../app-bundle/src/pack.ts";
import { packedFolder, packNotes, readPage } from "../../app-bundle/src/pack-walk.ts";
import { die, typedIn } from "./arguments.mjs";

/** A Next.js app: its build runs with Alto's adapter, which writes <distDir>/cache/alto/. */
function isNext(dir, pkg) {
  return ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs"].some((f) => existsSync(join(dir, f))) || !!(pkg?.dependencies?.next ?? pkg?.devDependencies?.next);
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

/**
 * Runs one of a build's commands. What it prints is progress, so all of it goes to stderr: stdout is for results, which
 * programs read (alto dev --json's lines).
 */
function run(cmd, args, cwd, env) {
  console.error(`$ ${[cmd, ...args].join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: ["ignore", 2, 2], env: env ? { ...process.env, ...env } : undefined });
}

let adapterPath;
/**
 * @alto-os/sdk's Next.js adapter for the app in `dir`: in an Alto checkout, built from its source first (once a
 * run), so it is never out of date; else (the CLI as installed) the app's own install of it.
 */
function nextAdapter(dir, repo) {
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

/** Builds the app in `dir`; a Next app's build returns the folder its adapter wrote. */
export function build(dir, repo) {
  const pkgPath = join(dir, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    if (isNext(dir, pkg)) {
      const bin = join(dir, "node_modules/.bin/next");
      const [cmd, ...args] = existsSync(bin) ? [bin, "build"] : ["npx", "next", "build"];
      // The adapter also packs the build; this CLI packs the folder it wrote itself, so that copy goes beside its note.
      run(cmd, args, dir, { NEXT_ADAPTER_PATH: nextAdapter(dir, repo), ALTO_OUT: join(dir, "node_modules/.alto/next.wbn") });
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

const STANDARD_DIRS = ["dist", "build", "out"];
/** Where a build writes the app but Next's (whose distDir varies, so its build names its folder): the alto() Vite plugin's stage, and the usual folders. */
const BUILT = ["node_modules/.alto/dist", ...STANDARD_DIRS];

/** Folders and files a change in which is not a source change. */
const OUTPUT = new Set(["node_modules", ...STANDARD_DIRS, ".git"]);

/** Whether a changed path (relative to the app folder) should trigger a rebuild. */
export function isSourceChange(rel) {
  if (!rel) return true;
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => OUTPUT.has(p) || (p.startsWith(".") && p.length > 1))) return false;
  return !/\.(s?wbn|tsbuildinfo|swp|tmp)$/i.test(rel) && !rel.endsWith("~");
}

/**
 * The built app in `dir`, or undefined: for a Next app, only the folder its last build for Alto named
 * (node_modules/.alto/next.json); else, of BUILT's folders with an index.html, the one with the file written last, the
 * last build's (an app that dropped the alto() plugin, or took it up, leaves the other behind). The one place a command
 * finds a build (appRoot, secrets).
 */
export function findBuilt(dir) {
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
export function appRoot(dir) {
  const root = findBuilt(dir) ?? (existsSync(join(dir, "index.html")) ? dir : undefined);
  if (root && isSource(root)) die(`${join(root, "index.html")} loads unbuilt source (a .ts, .tsx or .jsx script): build the app first, or name its build's folder.`);
  if (root) return root;
  die(`No index.html in ${dir} (or its ${BUILT.map((d) => `${d}/`).join(", ")}; a Next app's build for Alto names its folder in node_modules/.alto/next.json).`);
}

export function slotFor(dir, manifest) {
  const m = manifest?.json;
  return m?.short_name || m?.name ? String(m.short_name || m.name) : basename(dir);
}

// --- Packing folders into .wbn

/**
 * Packs a folder into a .wbn with the app's own packer (packages/app-bundle/src/pack.ts). `built`: `root` is a build's
 * output (appRoot). `named`: somebody named `root` itself, not a folder its build was found in. `notes`: what it left out and whether it may go on (packNotes), for whoever ships the bundle to say
 * (load, in commands.mjs); `alto secrets` packs only to read the app's DID, and says none of it.
 */
export function pack(root, built, named = false) {
  const packed = packedFolder(root, built, undefined, named);
  console.error(`Packing ${packed.files.length} files from ${relative(typedIn, root) || "."}`);
  // packFiles returns its own fresh array. Nobody writes to it afterward, so the Buffer can share it.
  const bytes = packFiles(packed.files);
  return { bytes: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), notes: packNotes(packed) };
}
