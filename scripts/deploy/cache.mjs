import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

// Only the runner has a clean checkout of the commit it names. A shallow checkout has its whole tree.
export function inputs() {
  const { ALTO_DEPLOY_SHA: sha, XDG_CACHE_HOME: home } = process.env;
  if (!sha || !home || !process.env.CI) return;
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 << 20, timeout: 5000 });
  let files;
  try {
    if (git("rev-parse", "HEAD").trim() !== sha || git("status", "--porcelain")) return;
    files = git("ls-tree", "-rz", "HEAD").split("\0").filter(Boolean);
  } catch {
    return;
  }
  const env = Object.entries(process.env).filter(([name]) => name.startsWith("VITE_") || name === "NODE_ENV").sort();
  return (name, reads, metadata) => {
    const used = new Set(reads);
    const hash = createHash("sha256").update(JSON.stringify([process.versions, process.platform, process.arch, env, name, reads, metadata]));
    for (const entry of files) {
      const path = entry.slice(entry.indexOf("\t") + 1);
      // Keep every name and mode: a new file may change resolution before anything has read it.
      const leaf = /^(?:apps\/[^/]+\/(?:src|shared)|packages\/cli\/src|workers\/(?:cloud|dashboard\/src))\//.test(path);
      const include = !leaf || path.startsWith(`workers/${name}/`) || used.has(path) || used.has(dirname(path) + "/") || !entry.startsWith("100644 blob ");
      hash.update(include ? entry : path).update("\0");
    }
    return hash.digest("hex");
  };
}

export function workerSources(bundleDir, manifest) {
  try {
    const map = JSON.parse(readFileSync(join(bundleDir, manifest.mainModule + ".map"), "utf8"));
    return map.sources.map((path) => relative(process.cwd(), resolve(bundleDir, map.sourceRoot ?? "", path))).filter((p) => !p.includes("node_modules/"));
  } catch {
    return [];
  }
}

export function digest(dir) {
  const hash = createHash("sha256");
  const files = readdirSync(dir, { recursive: true, withFileTypes: true });
  for (const file of files) {
    if (!file.isFile() && !file.isDirectory()) throw new Error(`Unexpected entry in ${dir}: ${file.name}`);
  }
  for (const path of files.filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort()) {
    const bytes = readFileSync(path);
    hash.update(relative(dir, path)).update("\0").update(String(bytes.length)).update("\0").update(bytes);
  }
  return hash.digest("hex");
}

/** One verified output per build. A miss runs the original build, including its checks. */
export function cachedBuild(root, name, key, dist) {
  if (!root || !key) return;
  const at = join(root, name);
  const data = join(at, "dist");
  const manifest = join(at, "inputs.json");
  return {
    restore() {
      try {
        const { reads, source, output, metadata } = JSON.parse(readFileSync(manifest, "utf8"));
        if (!Array.isArray(reads) || !reads.length || source !== key(name, reads, metadata) || digest(data) !== output) return;
        rmSync(dist, { recursive: true, force: true });
        cpSync(data, dist, { recursive: true });
        return { reads, metadata };
      } catch {
        return;
      }
    },
    save(reads, metadata) {
      if (reads.length < 2) return;
      try {
        mkdirSync(at, { recursive: true });
        rmSync(manifest, { force: true });
        rmSync(data, { recursive: true, force: true });
        cpSync(dist, data, { recursive: true });
        writeFileSync(manifest + ".tmp", JSON.stringify({ reads, metadata, source: key(name, reads, metadata), output: digest(dist) }));
        renameSync(manifest + ".tmp", manifest);
      } catch (error) {
        console.warn(`Could not keep ${name} build: ${error.message}`);
      }
    },
  };
}
