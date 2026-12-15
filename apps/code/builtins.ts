// The Code app's built-in extensions, collected from extensions/ (README, "Code"), so adding one adds a folder there
// and no line in a shared list. Each is a folder extensions/<name>/ the app builds (vite.config.ts): its package.json,
// with `name` the folder's and `browser` "./extension.js", built from extension.ts; the folder's other files that aren't
// TypeScript (package.nls.json, media) ship as they are; an optional assets.mts names files the build writes beside
// them (BuiltinAssets), .mts so Node loads it as a module whatever the package.json says.
//
// The page gets the list as virtual:code-builtins (WorkbenchBuiltins) for the workbench's options (src/options/).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

/** One the app builds, from extensions/<name>/, served next to the page at /<name>/. */
export interface LocalBuiltin {
  readonly name: string;
  /** publisher.name, as the workbench names the extension. */
  readonly id: string;
  readonly dir: string;
  readonly entry: string;
  /** What ships as it is, relative to `dir`. */
  readonly files: readonly string[];
  /** assets.mts, if the extension has one. */
  readonly assets: string | undefined;
  /** Whether its package.json names `enabledApiProposals`, which the workbench then enables for it. */
  readonly proposedApi: boolean;
}

/** What an assets.mts exports as its default: each file's name in the extension's folder, and how to make it. */
export type BuiltinAssets = Record<string, () => Uint8Array | string>;

/** What the page needs (virtual:code-builtins): where each one is served, and who gets proposed API. */
export interface WorkbenchBuiltins {
  readonly paths: readonly string[];
  readonly proposedApi: readonly string[];
}

function readJson(path: string, label: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function local(root: string, name: string): LocalBuiltin {
  const dir = join(root, name);
  const label = `extensions/${name}`;
  if (!existsSync(join(dir, "package.json"))) throw new Error(`${label} has no package.json.`);
  const manifest = readJson(join(dir, "package.json"), `${label}/package.json`);
  if (!isObject(manifest)) throw new Error(`${label}/package.json isn't an object.`);
  if (manifest.name !== name) throw new Error(`${label}/package.json names "${String(manifest.name)}", not its folder's "${name}".`);
  if (typeof manifest.publisher !== "string" || !manifest.publisher) throw new Error(`${label}/package.json has no publisher.`);
  if (manifest.browser !== "./extension.js") throw new Error(`${label}/package.json's browser is ${JSON.stringify(manifest.browser)}, not "./extension.js", which the build writes.`);
  if (!existsSync(join(dir, "extension.ts"))) throw new Error(`${label} has no extension.ts, which the build makes extension.js from.`);
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => !/\.m?ts$/.test(path) && statSync(join(dir, path)).isFile())
    .sort();
  const assets = join(dir, "assets.mts");
  return {
    name,
    id: `${manifest.publisher}.${name}`,
    dir,
    entry: join(dir, "extension.ts"),
    files: files.map((path) => path.split(sep).join("/")),
    assets: existsSync(assets) ? assets : undefined,
    proposedApi: Array.isArray(manifest.enabledApiProposals) && manifest.enabledApiProposals.length > 0,
  };
}

/** Every built-in in `root` (extensions/), in name order. Anything there that isn't one fails the build, naming it. */
export function collectBuiltins(root: string): LocalBuiltin[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((entry) => {
      if (!entry.isDirectory()) throw new Error(`extensions/${entry.name} isn't an extension's folder.`);
      return local(root, entry.name);
    });
}

export function workbenchBuiltins(local: readonly LocalBuiltin[]): WorkbenchBuiltins {
  return {
    paths: local.map((b) => `/${b.name}`),
    proposedApi: local.filter((b) => b.proposedApi).map((b) => b.id),
  };
}
