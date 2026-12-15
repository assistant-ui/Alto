// appOS's kit for a convert run's agent, mounted read-only at /appos (kit/README.md says what is in it): appOS's docs,
// its SDK built with its guide, two example apps, and its CLI with the packer it uses, from this runner's own build of the repo.
// Files only: the agent gets no access to appOS's repositories.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

/**
 * The runner's folder on this machine: kits, runs/ and secrets/ (runner.ts). appOS Cloud's image sets BAKEOFF_HOME to
 * a folder its run user can reach, which root's home isn't (Dockerfile, cloud stage).
 */
export const HOME = process.env.BAKEOFF_HOME || join(homedir(), ".bakeoff");

/** The kit's sources, keyed by their paths in the repository ("./packages/appos-client/README.md"). */
const KIT_FILES = import.meta.glob(
  [
    "./packages/appos-client/README.md",
    "./packages/appos-client/package.json",
    // The SDK as npm has it, built (vite.config.ts builds it first): its source imports appOS's workers/dashboard/src/lib
    // by paths out of the package, which break once an agent copies it into its repository. The page's entry and its
    // types only: the build tools stay out, and the kit's CLI packs and signs instead.
    "./packages/appos-client/dist/index.js",
    "./packages/appos-client/dist/types/packages/appos-client/src/*.d.ts",
    "!./packages/appos-client/dist/types/packages/appos-client/src/{vite,pack}.d.ts",
    "./packages/appos-statewire/package.json",
    "./packages/appos-statewire/src/**/*",
    "./apps/baseline/**/*",
    "./apps/draw/**/*",
    "!**/node_modules/**",
    "!./apps/**/dist/**",
    "./apps/static-app.vite.ts",
    // appOS's CLI's developer commands, the kit's CLI (KIT_CLI runs them).
    "./packages/appos-cli/dev/commands.mjs",
    "./workers/dashboard/src/lib/pack.ts",
    // The signing code the commands and pack.ts import from source, and the OS roles its manifest.ts reads.
    "./workers/dashboard/src/lib/swbn/*.ts",
    "./workers/dashboard/src/lib/roles.ts",
    "./apps/bakeoff/runner/kit/README.md",
    // appOS's docs for app authors (the examples gallery's Docs): the spec, the essays and the guides, under docs/.
    "./apps/examples/gallery/docs/**/*.{md,svg}",
  ],
  { base: "../../../", query: "?raw", import: "default", eager: true },
) as Record<string, string>;
/**
 * The kit's CLI, scripts/appos.mjs: the appOS CLI's developer commands alone (its whole CLI needs its packages
 * installed, which the kit has none of), as appOS's scripts/appos.mjs ran them before they moved into the CLI.
 */
const KIT_CLI = `#!/usr/bin/env node
// appOS's CLI in this kit: its developer commands (pack, sign, keygen and the rest; --help lists them).
import { devCommand } from "../packages/appos-cli/dev/commands.mjs";
await devCommand(process.argv.slice(2));
`;
/** Each kit file at its path in the kit. */
function kitFiles(): Record<string, string> {
  const moves: [RegExp, string][] = [
    [/^\.\/apps\/bakeoff\/runner\/kit\//, ""],
    [/^\.\/apps\/baseline\//, "examples/baseline/"],
    [/^\.\/apps\/draw\//, "examples/draw/"],
    [/^\.\/apps\/examples\/gallery\/docs\//, "docs/"],
    [/^\.\//, ""],
  ];
  const rewrites: Record<string, (text: string) => string> = {
    // The built SDK's page entry alone, as npm exports it (publishConfig), without the build tools' dependencies.
    "packages/appos-client/package.json": (text) => {
      const { name, version, type, publishConfig } = JSON.parse(text) as { name: string; version: string; type: string; publishConfig: { exports: Record<string, unknown> } };
      return `${JSON.stringify({ name, version, type, exports: { ".": publishConfig.exports["."] } }, null, 2)}\n`;
    },
    // The SDK's packages name each other as workspace packages; in the kit, as the folders beside them.
    "packages/appos-statewire/package.json": (text) => text.replace('"@assistant-ui/appos": "workspace:*"', '"@assistant-ui/appos": "file:../appos-client"'),
  };
  const files = Object.fromEntries(
    Object.entries(KIT_FILES).map(([path, text]) => {
      const [re, to] = moves.find(([re]) => re.test(path))!;
      const at = path.replace(re, to);
      return [at, rewrites[at]?.(text) ?? text];
    }),
  );
  return { ...files, "scripts/appos.mjs": KIT_CLI };
}
/**
 * The kit's folder on this machine, written the first time this version of it is needed. `docs: false` leaves out
 * appOS's docs: packing and signing need only the CLI.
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
  // The packer the image installs (Dockerfile), where appOS's CLI looks for it.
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
