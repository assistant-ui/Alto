// Alto's kit for a convert run's agent, mounted read-only at /alto (kit/README.md says what is in it): Alto's docs,
// its SDK built, two example apps, and its CLI as one file (scripts/alto.mjs), from this runner's own build of the repo.
// Files only: the agent gets no access to Alto's repositories.
import kitCli from "virtual:bakeoff-kit-cli";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, resolve, sep } from "node:path";
import { portableMarkdown } from "../../examples/gallery/portable.ts";

/**
 * The runner's folder on this machine: kits, runs/ and secrets/ (RUNS). Alto Cloud's image sets BAKEOFF_HOME to
 * a folder its run user can reach, which root's home isn't (Dockerfile, cloud stage).
 */
export const HOME = process.env.BAKEOFF_HOME || join(homedir(), ".bakeoff");

/** The kit's sources, keyed by their paths in the repository ("./packages/sdk/README.md"). */
const KIT_FILES = import.meta.glob(
  [
    "./packages/sdk/README.md",
    "./packages/sdk/package.json",
    // The SDK as npm has it, built (vite.config.ts builds it first): its source imports Alto's workers/dashboard/src/lib
    // by paths out of the package, which break once an agent copies it into its repository. Of these, the kit gets what
    // the entries an app imports reach (sdkEntries, reached).
    "./packages/sdk/dist/**/*.{js,d.ts}",
    // Baseline imports these two helpers directly from the SDK source.
    "./packages/sdk/src/statewire/{keep-unsent,statewire-socket}.ts",
    "./apps/shared/{statewire-app,open-file,use-keep-unsent}.ts",
    "./apps/baseline/**/*",
    "./apps/draw/**/*",
    "!**/node_modules/**",
    "!./apps/**/dist/**",
    "./apps/static-app.vite.ts",
    "./scripts/apps/page-policy.ts",
    "./apps/bakeoff/runner/kit/README.md",
    // App authors get the developer guides and reference. Keep the user manual and screenshots out of this CLI.
    "./apps/examples/gallery/docs/*.md",
    "./apps/examples/gallery/docs/{05-building-apps,06-developer-tools,07-app-development,08-embedding}/*.md",
    "./apps/examples/gallery/api/**/*.md",
  ],
  { base: "../../../", query: "?raw", import: "default", eager: true },
) as Record<string, string>;
const SDK = "./packages/sdk/";
type Exports = Record<string, { types: string; default: string }>;
/** The SDK's entries an app imports, as npm exports them (publishConfig), without its build tools: the kit's CLI packs and signs instead. */
function sdkEntries(packageJson: string): Exports {
  const { publishConfig } = JSON.parse(packageJson) as { publishConfig: { exports: Exports } };
  return Object.fromEntries(Object.entries(publishConfig.exports).filter(([entry]) => !["./vite", "./next", "./pack"].includes(entry)));
}
/** The built files these entries are, and every file those import. One that isn't built throws: the kit would lack it. */
function reached(entries: Exports): Set<string> {
  const files = new Set(Object.values(entries).flatMap((entry) => [entry.types, entry.default]).map((file) => `./${posix.join(SDK, file)}`));
  for (const file of files) {
    const text = KIT_FILES[file];
    if (text === undefined) throw new Error(`The kit lacks ${file}, which the SDK's entries need`);
    for (const [, path] of text.matchAll(/\b(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)) {
      files.add(`./${posix.join(posix.dirname(file), path!).replace(/(?<!\.d)\.ts$/, ".d.ts")}`);
    }
  }
  return files;
}
/** Each kit file at its path in the kit. */
function kitFiles(): Record<string, string> {
  const moves: [RegExp, string][] = [
    [/^\.\/apps\/bakeoff\/runner\/kit\//, ""],
    [/^\.\/apps\/examples\/gallery\/docs\//, "docs/"],
    [/^\.\/apps\/examples\/gallery\/api\//, "docs/api/"],
    [/^\.\/apps\//, "examples/"],
    [/^\.\//, ""],
  ];
  const rewrites: Record<string, (text: string) => string> = {
    // Without the build tools' dependencies.
    "packages/sdk/package.json": (text) => {
      const { name, version, type } = JSON.parse(text) as { name: string; version: string; type: string };
      return `${JSON.stringify({ name, version, type, exports: sdkEntries(text) }, null, 2)}\n`;
    },
  };
  const sdk = reached(sdkEntries(KIT_FILES[`${SDK}package.json`]!));
  const files = Object.fromEntries(
    Object.entries(KIT_FILES).filter(([path]) => !path.startsWith(`${SDK}dist/`) || sdk.has(path)).map(([path, text]) => {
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
  return { ...files, "scripts/alto.mjs": kitCli };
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
  renameSync(making, kit);
  // A kit is a new folder each time the docs or the kit's files change. One last used a day ago is no run's: a run
  // makes or finds (and so touches) its kit as it starts, and runs a day at most.
  for (const name of readdirSync(HOME)) {
    const old = join(HOME, name);
    if (/^kit-[0-9a-f]{12}$/.test(name) && old !== kit && Date.now() - statSync(old).mtimeMs > 86_400_000) rmSync(old, { recursive: true, force: true });
  }
  return kit;
}
