// Alto's kit for a convert run's agent, mounted read-only at /alto (kit/README.md says what is in it): Alto's docs,
// its SDK built, two example apps, and its CLI with the packer it uses, from this runner's own build of the repo.
// Files only: the agent gets no access to Alto's repositories.
import kitCliFiles from "virtual:bakeoff-kit-cli";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, resolve, sep } from "node:path";
import { portableMarkdown } from "../../examples/gallery/portable.ts";

/**
 * The runner's folder on this machine: kits, runs/ and secrets/ (runner.ts). Alto Cloud's image sets BAKEOFF_HOME to
 * a folder its run user can reach, which root's home isn't (Dockerfile, cloud stage).
 */
export const HOME = process.env.BAKEOFF_HOME || join(homedir(), ".bakeoff");

/** The kit's sources, keyed by their paths in the repository ("./packages/sdk/README.md"). */
const KIT_FILES = import.meta.glob(
  [
    "./packages/sdk/README.md",
    "./packages/sdk/package.json",
    // The SDK as npm has it, built (vite.config.ts builds it first): its source imports Alto's workers/dashboard/src/lib
    // by paths out of the package, which break once an agent copies it into its repository. The page's entry, its
    // Statewire and the chunk they share (src.js), and their types only: the build tools stay out, and the kit's CLI
    // packs and signs instead.
    "./packages/sdk/dist/{index,statewire}.js",
    "./packages/sdk/dist/chunks/src.js",
    "./packages/sdk/dist/types/packages/sdk/src/*.d.ts",
    "!./packages/sdk/dist/types/packages/sdk/src/{vite,pack}.d.ts",
    "./apps/baseline/**/*",
    "./apps/draw/**/*",
    "!**/node_modules/**",
    "!./apps/**/dist/**",
    "./apps/static-app.vite.ts",
    "./apps/bakeoff/runner/kit/README.md",
    // App authors get the developer guides and reference. Keep the user manual and screenshots out of this CLI.
    "./apps/examples/gallery/docs/*.md",
    "./apps/examples/gallery/docs/{05-building-apps,06-developer-tools,07-app-development,08-embedding}/*.md",
    "./apps/examples/gallery/api/**/*.md",
  ],
  { base: "../../../", query: "?raw", import: "default", eager: true },
) as Record<string, string>;
/**
 * Alto's CLI's developer commands (the kit's CLI: KIT_CLI runs them) and every file they import from source, found by
 * walking their imports at build time (vite.config.ts, kitCli), so the list can't fall behind the code.
 */
const CLI_FILES: Record<string, string> = kitCliFiles;
/**
 * The kit's CLI, scripts/alto.mjs: the Alto CLI's developer commands alone (its whole CLI needs its packages
 * installed, which the kit has none of), as Alto's scripts/alto.mjs ran them before they moved into the CLI.
 */
const KIT_CLI = `#!/usr/bin/env node
// Alto's CLI in this kit: its developer commands (pack, sign, keygen and the rest; --help lists them).
import { devCommand } from "../packages/cli/dev/commands.mjs";
await devCommand(process.argv.slice(2));
`;
/** Each kit file at its path in the kit. */
function kitFiles(): Record<string, string> {
  const moves: [RegExp, string][] = [
    [/^\.\/apps\/bakeoff\/runner\/kit\//, ""],
    [/^\.\/apps\/baseline\//, "examples/baseline/"],
    [/^\.\/apps\/draw\//, "examples/draw/"],
    [/^\.\/apps\/examples\/gallery\/docs\//, "docs/"],
    [/^\.\/apps\/examples\/gallery\/api\//, "docs/api/"],
    [/^\.\//, ""],
  ];
  const rewrites: Record<string, (text: string) => string> = {
    // The built SDK's page entry and its Statewire, as npm exports them (publishConfig), without the build tools'
    // dependencies.
    "packages/sdk/package.json": (text) => {
      const { name, version, type, publishConfig } = JSON.parse(text) as { name: string; version: string; type: string; publishConfig: { exports: Record<string, unknown> } };
      const exports = { ".": publishConfig.exports["."], "./statewire": publishConfig.exports["./statewire"] };
      return `${JSON.stringify({ name, version, type, exports }, null, 2)}\n`;
    },
  };
  const files = Object.fromEntries(
    Object.entries({ ...KIT_FILES, ...CLI_FILES }).map(([path, text]) => {
      const [re, to] = moves.find(([re]) => re.test(path))!;
      const at = path.replace(re, to);
      return [at, rewrites[at]?.(text) ?? text];
    }),
  );
  const pages = new Map<string, string>();
  for (const path of Object.keys(files)) {
    if (!path.startsWith("docs/")) continue;
    const slug = posix.basename(path, ".md").replace(/^\d+-/, "");
    pages.set(slug === "web-sandbox" ? "spec" : slug, path);
  }
  for (const path of pages.values()) {
    files[path] = portableMarkdown(files[path]!, (slug) => {
      const target = pages.get(slug);
      return target ? posix.relative(posix.dirname(path), target) : `https://alto-os.com/docs/${slug}`;
    });
  }
  return { ...files, "scripts/alto.mjs": KIT_CLI };
}
/**
 * The kit's folder on this machine, written the first time this version of it is needed. `docs: false` leaves out
 * Alto's docs: packing and signing need only the CLI.
 */
export async function ensureKit({ docs = true }: { docs?: boolean } = {}): Promise<string> {
  const files = Object.fromEntries(Object.entries(kitFiles()).filter(([path]) => docs || !path.startsWith("docs/")));
  const hash = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);
  const kit = join(HOME, `kit-${hash}`);
  if (existsSync(kit)) {
    // Its age counts from its last use, which the cleanup below goes by.
    const now = new Date();
    utimesSync(kit, now, now);
    return kit;
  }
  const making = `${kit}.${process.pid}`;
  rmSync(making, { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    // Every file stays inside the kit, whatever named it.
    const at = resolve(making, path);
    if (!at.startsWith(resolve(making) + sep)) throw new Error(`The kit refused ${JSON.stringify(path)}: it is outside the kit`);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  // The packer the image installs (Dockerfile), where Alto's CLI looks for it.
  symlinkSync("/usr/local/lib/node_modules", join(making, "node_modules"));
  renameSync(making, kit);
  // A kit is a new folder each time the docs or the kit's files change. One last used a day ago is no run's: a run
  // makes or finds (and so touches) its kit as it starts, and runs a day at most.
  for (const name of readdirSync(HOME)) {
    const old = join(HOME, name);
    if (/^kit-[0-9a-f]{12}$/.test(name) && old !== kit && Date.now() - statSync(old).mtimeMs > 86_400_000) rmSync(old, { recursive: true, force: true });
  }
  return kit;
}
