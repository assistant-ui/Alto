// The tracehub CLI as one file, dist/tracehub.mjs, for the app to serve (manifest appos.cli; scripts/app-publish.mjs
// publishes it beside the DID document). It is TraceHub's own CLI, assistant-ui/tracehub src/, at the commit
// apps/tracehub/upstream is copied from (pnpm tracehub:sync; TRACEHUB_REPO is a TraceHub checkout, default
// ~/code/tracehub), with TRACEHUB_BUNDLE (its src/bundle.ts) naming its version and where the app serves it: its Git
// hooks run this file, and `tracehub upgrade` downloads it again from there.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig } from "vite";
import { cliUrl } from "../../../packages/appos-client/src/cli-line.ts";

const app = resolve(import.meta.dirname, "..");
const pinned = /^\/\/ A copy of assistant-ui\/tracehub \S+ at ([0-9a-f]{40}):/.exec(readFileSync(join(app, "upstream/src/protocol/trace.ts"), "utf8"));
if (!pinned) throw new Error("apps/tracehub/upstream names no TraceHub commit: run pnpm tracehub:sync.");
const commit = pinned[1]!;

/**
 * TraceHub's src/ and package.json at that commit, extracted once into this checkout (gitignored): the bundle's comments
 * name each module by its path from dist/, so a source outside the checkout would make the build differ by where the
 * checkout is, and `pnpm app publish --changed` would release it again from any other checkout.
 */
const source = join(import.meta.dirname, "node_modules", `.tracehub-${commit}`);
if (!existsSync(join(source, "src/cli.ts"))) {
  const repo = process.env.TRACEHUB_REPO ?? join(homedir(), "code/tracehub");
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20 });
  try {
    git("cat-file", "-e", `${commit}^{commit}`);
  } catch {
    git("fetch", "-q", "origin", "main");
  }
  const partial = `${source}.${process.pid}`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  execFileSync("tar", ["-x", "-C", partial], { input: git("archive", commit, "src", "package.json") });
  rmSync(source, { recursive: true, force: true });
  renameSync(partial, source);
}
const { version } = JSON.parse(readFileSync(join(source, "package.json"), "utf8")) as { version: string };
const { did } = (JSON.parse(readFileSync(join(app, "manifest.json"), "utf8")) as { appos: { did: string } }).appos;

export default defineConfig({
  root: source,
  logLevel: "warn",
  define: { TRACEHUB_BUNDLE: JSON.stringify({ version, url: cliUrl(did, "tracehub") }) },
  // Its one dependency, from the appOS CLI's (the same @clack/prompts 1.x).
  resolve: { alias: { "@clack/prompts": resolve(app, "../../packages/appos-cli/node_modules/@clack/prompts") } },
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "src/cli.ts",
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rolldownOptions: { output: { entryFileNames: "tracehub.mjs", format: "es" } },
  },
});
