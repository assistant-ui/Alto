// `npm: build` in the browser: the workspace package.json's `build` script, run with esbuild-wasm and Tailwind's
// compile() in place of the esbuild and tailwindcss CLIs. Each command keeps its own flags, except that esbuild bundles
// for the browser (the extension runs in the extension host's worker), and `@ai-sdk/anthropic` and `@ai-sdk/openai`
// become a model over VS Code's language model API (ai-sdk-shim.ts). Everything is read from the workspace, its
// node_modules included (wasm-fs.ts), and the outputs are written back.
//
// The output folders hold a hash of the sources they were built from (`.build-hash`, beside the first output) and the
// files the build wrote, and a build whose sources still match it, with those files all there, is skipped: a seeded
// workspace can ship its built dist/ that way.
import * as esbuild from "esbuild-wasm/esm/browser.js";
import { parse } from "shell-quote";
import { compile } from "tailwindcss";
import tailwindIndex from "tailwindcss/index.css?raw";
import tailwindPreflight from "tailwindcss/preflight.css?raw";
import tailwindTheme from "tailwindcss/theme.css?raw";
import tailwindUtilities from "tailwindcss/utilities.css?raw";
import { seedHash } from "../../src/seed";
import shimSource from "./ai-sdk-shim.ts?raw";
import runnerSource from "./build.ts?raw";
import { type Files, installWasmFs } from "./wasm-fs";

/** The workspace folder the build reads and writes, by paths relative to it ("src/index.ts"). */
export interface Workspace {
  /** The folder as esbuild sees it: an absolute path ("/my-extension"). */
  readonly root: string;
  /** Every file under the folder, skipping what `include` turns down (it sees folders too, as "name/"). */
  list(include: (path: string) => boolean): Promise<string[]>;
  /** The file's content, or undefined if there's none. */
  read(path: string): Promise<Uint8Array | undefined>;
  write(path: string, data: Uint8Array): Promise<void>;
}

/** One command of the script, as esbuild build options. */
interface Step {
  command: string;
  /** Relative to the workspace. */
  output: string;
  options: esbuild.BuildOptions;
  /** For tailwindcss: its input, which Tailwind compiles as esbuild loads it. */
  tailwind?: string;
}

const SHIMMED = /^@ai-sdk\/(anthropic|openai)$/;
const STAMP = ".build-hash";
/** What the Tailwind class scanner reads: source files, as the CLI's scanner does (it skips node_modules too). */
const SCANNED = /\.(html|[cm]?[jt]sx?|mdx?|vue|svelte|astro)$/;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** esbuild's CLI flags whose `--name:value` adds to a list; the other `--name:key=value` flags fill an object. */
const COLON_LISTS = new Set(["external", "inject", "pure"]);
/** `--name=a,b` flags that take lists. */
const COMMA_LISTS = new Set(["mainFields", "conditions", "resolveExtensions", "target", "dropLabels"]);

const camel = (flag: string) => flag.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const scalar = (value: string) => (value === "true" ? true : value === "false" ? false : /^\d+$/.test(value) ? Number(value) : value);

/** esbuild CLI arguments as build options (a generic mapping: esbuild names its options after its flags). */
function esbuildOptions(args: string[]): esbuild.BuildOptions {
  const options: Record<string, unknown> = {};
  const entryPoints: string[] = [];
  for (const arg of args) {
    const flag = /^--([a-z-]+)(?::([^=]*))?(?:=(.*))?$/s.exec(arg);
    if (!flag) {
      entryPoints.push(arg);
      continue;
    }
    const [, name, key, value] = flag;
    const option = camel(name);
    if (key !== undefined && COLON_LISTS.has(option)) options[option] = [...((options[option] as string[]) ?? []), key];
    else if (key !== undefined) options[option] = { ...(options[option] as object), [key]: option === "supported" ? scalar(value ?? "true") : (value ?? "") };
    else if (value !== undefined) options[option] = COMMA_LISTS.has(option) ? value.split(",") : scalar(value);
    else options[option] = true;
  }
  return { ...options, entryPoints };
}

/** The tailwindcss CLI's arguments as a CSS build that runs Tailwind (tailwind() below). */
function tailwindStep(args: string[]): { input: string; output: string; minify: boolean } {
  const value = (...names: string[]) => {
    const at = args.findIndex((arg) => names.includes(arg));
    return at >= 0 ? args[at + 1] : undefined;
  };
  const input = value("-i", "--input");
  const output = value("-o", "--output");
  if (!input || !output) throw new Error("tailwindcss needs -i <input> and -o <output> here.");
  return { input, output, minify: args.includes("-m") || args.includes("--minify") };
}

/** The `build` script's commands. Only esbuild and tailwindcss run here, joined by `&&`. */
function parseBuildScript(script: string): Step[] {
  const commands: string[][] = [[]];
  // shell-quote reads an unset variable as "", which would quietly drop a flag; nothing sets them here. A lone "$"
  // comes as the name "" and stays "$".
  const env = (name: string): string | undefined => {
    if (name) throw new Error(`The build script uses $${name}; environment variables aren't set here.`);
    return undefined;
  };
  for (const token of parse(script, env)) {
    if (typeof token === "string") commands[commands.length - 1].push(token);
    else if ("op" in token && token.op === "&&") commands.push([]);
    else throw new Error(`The build script runs commands joined by "&&" here; it can't run "${"op" in token ? token.op : JSON.stringify(token)}".`);
  }
  return commands.map(([tool, ...args]) => {
    const command = [tool, ...args].join(" ");
    if (tool === "esbuild") {
      const options = esbuildOptions(args);
      const output = options.outfile ?? options.outdir;
      if (!output) throw new Error(`${command}: give esbuild --outfile or --outdir.`);
      // The extension host is a web worker: a browser build, in the script's format, of its `main` file.
      return { command, output, options: { ...options, platform: "browser" } };
    }
    if (tool === "tailwindcss") {
      const { input, output, minify } = tailwindStep(args);
      // CSS packages resolve as Tailwind's CLI resolves them: by their `style` condition and field.
      const options = { entryPoints: [input], outfile: output, bundle: true, minify, conditions: ["style"], mainFields: ["style"] };
      return { command, output, tailwind: input, options };
    }
    throw new Error(`The build script runs ${tool ?? "nothing"}; only esbuild and tailwindcss run in the browser.`);
  });
}

/** Where a step's outputs live, relative to the workspace: their folder ("dist/"), or the file itself at the top. */
function outputPlace(step: Step): string {
  const output = step.output.replace(/^\.\//, "");
  // esbuild's --outdir names the folder itself, with or without a trailing slash.
  if (step.options.outfile === undefined) return `${output.replace(/\/+$/, "")}/`;
  return output.includes("/") ? output.slice(0, output.lastIndexOf("/") + 1) : output;
}

/** Tailwind's own stylesheets, for `@import "tailwindcss"`: the ones that match the compile() this runs. */
const TAILWIND: Record<string, string> = { "index.css": tailwindIndex, "theme.css": tailwindTheme, "preflight.css": tailwindPreflight, "utilities.css": tailwindUtilities };
const TAILWIND_DIR = "/node_modules/tailwindcss";

function tailwindFile(id: string, base: string): string | undefined {
  const name = id === "tailwindcss" ? "index.css" : id.startsWith("tailwindcss/") ? id.slice("tailwindcss/".length) : base === TAILWIND_DIR ? id.replace(/^\.\//, "") : undefined;
  return name === undefined ? undefined : [name, `${name}.css`].find((file) => file in TAILWIND);
}

/** The words in source files that could be class names: Tailwind keeps the ones that are. */
function candidates(files: Iterable<[string, Uint8Array]>): string[] {
  const words = new Set<string>();
  for (const [path, data] of files) {
    if (!SCANNED.test(path)) continue;
    for (const word of decoder.decode(data).split(/[\s"'`]+/)) if (word) words.add(word);
  }
  return [...words];
}

/** Runs Tailwind on `entry` when esbuild loads it, with its imports resolved the way esbuild resolves CSS. */
function tailwind(entry: string, files: Files, classes: string[]): esbuild.Plugin {
  return {
    name: "tailwindcss",
    setup(build) {
      build.onLoad({ filter: /\.css$/ }, async ({ path }) => {
        if (path !== entry) return undefined;
        const read = (file: string) => {
          const data = files.get(file);
          if (!data) throw new Error(`${file} isn't in the workspace.`);
          return decoder.decode(data);
        };
        const compiler = await compile(read(path), {
          base: path.slice(0, path.lastIndexOf("/")),
          async loadStylesheet(id, base) {
            const own = tailwindFile(id, base);
            if (own) return { path: `${TAILWIND_DIR}/${own}`, base: TAILWIND_DIR, content: TAILWIND[own] };
            const resolved = await build.resolve(id, { kind: "import-rule", resolveDir: base });
            if (resolved.errors.length) throw new Error(resolved.errors[0].text);
            return { path: resolved.path, base: resolved.path.slice(0, resolved.path.lastIndexOf("/")), content: read(resolved.path) };
          },
          loadModule: async (id) => {
            throw new Error(`${id}: Tailwind plugins and configs (@plugin, @config) don't load here.`);
          },
        });
        return { contents: compiler.build(classes), loader: "css" };
      });
    },
  };
}

/** `@ai-sdk/anthropic` and `@ai-sdk/openai` as the model over VS Code's language model API. */
function aiSdkShim(root: string): esbuild.Plugin {
  return {
    name: "ai-sdk-shim",
    setup(build) {
      build.onResolve({ filter: SHIMMED }, ({ path }) => ({ path, namespace: "ai-sdk-shim" }));
      build.onLoad({ filter: /.*/, namespace: "ai-sdk-shim" }, () => ({ contents: shimSource, loader: "ts", resolveDir: root }));
    },
  };
}

let started: Promise<{ use(files: Files): void }> | undefined;

/** esbuild, started once (its module is 14 MB, so only for a first build), with the disk it reads. */
function startEsbuild(wasm: () => Promise<WebAssembly.Module>) {
  started ??= (async () => {
    const disk = installWasmFs();
    await esbuild.initialize({ wasmModule: await wasm(), worker: false });
    return disk;
  })().catch((error: unknown) => {
    started = undefined;
    throw error;
  });
  return started;
}

/**
 * Runs the workspace's build script; `wasm` loads esbuild's module if a build runs. Resolves false when a command
 * fails (`log` has why), and throws for a script it can't run.
 */
export async function runBuild(workspace: Workspace, log: (text: string) => void, wasm: () => Promise<WebAssembly.Module>): Promise<boolean> {
  const manifest = await workspace.read("package.json");
  const script = manifest && (JSON.parse(decoder.decode(manifest)) as { scripts?: { build?: unknown } }).scripts?.build;
  if (typeof script !== "string") throw new Error('package.json has no "build" script.');
  const steps = parseBuildScript(script);
  const places = steps.map(outputPlace);
  const stamp = `${places[0].endsWith("/") ? places[0] : ""}${STAMP}`;
  // The stamp: the hash, then the files the last build wrote, a line each.
  const built = await workspace.read(stamp);
  const [stampedHash, ...outputs] = built ? decoder.decode(built).split("\n") : [];

  const listed = await workspace.list(() => true);
  const isDependency = (path: string) => path.startsWith("node_modules/");
  const relative = (path: string) => path.replace(/^\.\//, "");
  /** Whether a step before step `i` writes `path`. */
  const madeBefore = (path: string, i: number) =>
    steps.slice(0, i).some((step, j) => (step.options.outfile === undefined ? path.startsWith(places[j]) : path === relative(step.output)));
  // What a step names to build from is a source, though an earlier build (another script) wrote it, unless a step
  // before it in this script makes it.
  const inputs = new Set(steps.flatMap((step, i) => ((step.options.entryPoints ?? []) as string[]).map(relative).filter((path) => !madeBefore(path, i))));
  // An --outdir's output is what the last build wrote into its folder, less what a step now builds from: the folder may
  // hold the sources too (--outdir=src). An --outfile is that file (and its map), not the folder it's in.
  const isWritten = (path: string) =>
    path === stamp ||
    steps.some((step, i) =>
      step.options.outfile === undefined
        ? path.startsWith(places[i]) && outputs.includes(path) && !inputs.has(path)
        : [step.output.replace(/^\.\//, ""), `${step.output.replace(/^\.\//, "")}.map`].includes(path)));
  const isOutput = (path: string) => isWritten(path) || (outputs.includes(path) && !inputs.has(path));
  // A dependency's own files would mean reading all of node_modules on every build; its manifest changes with its
  // version, and node_modules' top files (npm's .package-lock.json, pnpm's .modules.yaml) with any install.
  const isManifest = (path: string) => path.endsWith("/package.json") || !path.slice("node_modules/".length).includes("/");
  /** The files at `paths`, less any that went away since the listing: they're not the build's to read anymore. */
  const readAll = async (paths: string[], into: Map<string, Uint8Array>) => {
    await Promise.all(
      paths.map(async (path) => {
        const data = await workspace.read(path);
        if (data) into.set(path, data);
      }),
    );
    return into;
  };
  const sources = await readAll(listed.filter((path) => !isDependency(path) && !isOutput(path)), new Map());
  // What the last build wrote and this script doesn't is still on disk for esbuild to find: an old output may be a
  // source now (imported), and hiding it lets esbuild take a sibling in its place (price.ts for ./price.js). It counts
  // as a source for the hash and Tailwind's classes too.
  const earlier = await readAll(listed.filter((path) => !isDependency(path) && isOutput(path) && !isWritten(path)), new Map());
  // Besides the sources and the dependencies' manifests, the output changes with this runner (its flags, the shim),
  // esbuild and Tailwind: an appOS update rebuilds. The key can't be a workspace path.
  const runner = encoder.encode([runnerSource, shimSource, esbuild.version, ...Object.values(TAILWIND)].join("\0"));
  const hashed = await readAll(listed.filter((path) => isDependency(path) && isManifest(path)), new Map([...sources, ...earlier, ["\0runner", runner]]));
  const hash = await seedHash(hashed);
  const present = new Set(listed);
  if (stampedHash === hash && outputs.length && outputs.every((path) => present.has(path))) {
    log(`The outputs are up to date with the sources (${stamp}); nothing to build.`);
    return true;
  }

  // Outputs are about to change: a build that fails partway mustn't leave the old stamp on them.
  if (built) await workspace.write(stamp, new Uint8Array());
  const disk = await startEsbuild(wasm);
  const files = new Map<string, Uint8Array>();
  for (const [path, data] of [...earlier, ...sources, ...(await readAll(listed.filter(isDependency), new Map()))]) files.set(`${workspace.root}/${path}`, data);
  const classes = candidates([...earlier, ...sources]);
  const written: string[] = [];

  for (const step of steps) {
    log(`> ${step.command}`);
    // The disk lists what earlier steps wrote too, so this step finds it.
    disk.use(files);
    const plugins = [aiSdkShim(workspace.root), ...(step.tailwind ? [tailwind(`${workspace.root}/${step.tailwind.replace(/^\.\//, "")}`, files, classes)] : [])];
    let result: esbuild.BuildResult<{ write: false }>;
    try {
      result = await esbuild.build({ ...step.options, absWorkingDir: workspace.root, write: false, logLevel: "silent", plugins });
    } catch (error) {
      const failure = error as esbuild.BuildFailure;
      if (!failure.errors) throw error;
      for (const text of await esbuild.formatMessages(failure.errors, { kind: "error", color: true })) log(text);
      return false;
    }
    for (const text of await esbuild.formatMessages(result.warnings, { kind: "warning", color: true })) log(text);
    for (const file of result.outputFiles) {
      const path = file.path.slice(workspace.root.length + 1);
      await workspace.write(path, file.contents);
      // A later step may read it.
      files.set(file.path, file.contents);
      written.push(path);
      log(`  ${path}  ${(file.contents.byteLength / 1024).toFixed(1)} KB`);
    }
  }
  await workspace.write(stamp, encoder.encode([hash, ...written].join("\n")));
  return true;
}
