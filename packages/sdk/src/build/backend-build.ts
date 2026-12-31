// Bundles an app's code that runs in the cloud (a LiveWorker, or an alto.server) into one ES module: the one way
// Alto builds a backend, for alto() and Alto's own apps. A LiveWorker can import cloudflare:* and node:*.
// An app's server also runs in the page, so it has no imports. Node only.
import type { AliasOptions, Plugin } from "vite";

/**
 * "react" read as tap's react-shim in the modules `applies` names, so a hook inside a tap resource (a statewire host)
 * runs as tap's. A resolver rather than an alias: the shim itself imports react. Where the app has no tap, react stays.
 */
export function reactShim(applies: (importer: string) => boolean): Plugin {
  return {
    name: "alto-backend-react-shim",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (source !== "react" || !importer || !applies(importer)) return null;
      return (await this.resolve("@assistant-ui/tap/react-shim", importer, { ...options, skipSelf: true })) ?? null;
    },
  };
}

/** `entry` bundled with Vite into `outDir`/`fileName` (a path under it), one module with nothing else to load. */
export async function bundleBackend({
  root,
  entry,
  outDir,
  fileName,
  banner,
  external = [/^cloudflare:/, /^node:/],
  shimIn,
  mode,
  alias,
  define,
  minify = true,
  plugins = [],
}: {
  root: string;
  entry: string;
  outDir: string;
  fileName: string;
  banner?: string;
  external?: RegExp[];
  /** The importers whose "react" is tap's react-shim (reactShim). */
  shimIn?: (importer: string) => boolean;
  mode?: string;
  alias?: AliasOptions;
  define?: Record<string, unknown>;
  minify?: boolean | "oxc" | "terser" | "esbuild";
  plugins?: Plugin[];
}): Promise<void> {
  const { build } = await import("vite");
  await build({
    configFile: false,
    root,
    ...(mode && { mode }),
    logLevel: "warn",
    resolve: { ...(alias && { alias }) },
    plugins: [shimIn && reactShim(shimIn), ...plugins],
    define: { ...define, "process.env.NODE_ENV": JSON.stringify("production") },
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      copyPublicDir: false,
      target: "es2022",
      minify,
      lib: { entry, formats: ["es"], fileName: () => fileName },
      // Library mode leaves an ES module's whitespace in, for a consumer that shakes it again. Nothing does: Alto runs this
      // file as it is, and every install downloads it, so the output's own minify finishes it (a fifth less).
      rolldownOptions: { external, output: { codeSplitting: false, banner, ...((minify === true || minify === "oxc") && { minify: true }) } },
    },
  });
}
