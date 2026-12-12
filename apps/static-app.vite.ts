// The Vite config the store apps share (apps/blueprints, apps/codestorage, apps/files,
// apps/harvest, apps/lightbox, apps/markdown): a static bundle whose manifest.webmanifest
// is the app's manifest.json with the version, build, feed and DID that
// scripts/app-publish.mjs (or a test) sets in APPOS_<APP>_VERSION, _BUILD,
// _UPDATE and _DID (and _OUT, another folder than dist/ for a test's own
// build). `backend`: the app's LiveWorker, built after the UI into
// dist/backend.js, one ES module with its dependencies inside, as an appOS
// LiveWorker module must be (only cloudflare:* and node:* imports stay out).
// Every app builds with React and Tailwind v4, so one that imports appos-ui (its
// components, and appos-ui/styles.css from its own CSS) looks like nomOS and the
// Board; an app that uses neither builds as it would without them.
// Either an entry file, bundled as it is, or a package folder (its own
// package.json, tsconfig.json and src/, as apps/harvest/backend), which
// aui-build from @assistant-ui/x-buildutils (its devDependency) builds first,
// so a backend on @assistant-ui/tap gets the rules tap's own packages are
// built with ("react" read as tap's react-shim). Its dist/index.js is then
// bundled; the declarations aui-build writes beside it never reach the app.
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, defineConfig, type Plugin } from "vite";
import { startupAssets } from "../packages/appos-client/src/startup.ts";
import { reactRuntime } from "../scripts/react-runtime.ts";

/**
 * Builds the backend package at `dir` with aui-build and returns the folder it built in; the caller removes it.
 * aui-build writes dist/ in the folder it runs in and empties it first, so it runs in a fresh copy of the package
 * inside `dir` (where its imports and tsconfig's `extends` resolve as they do for the package): two builds at once
 * never share one dist/.
 */
function auiBuild(dir: string) {
  const work = mkdtempSync(join(dir, ".aui-build-"));
  try {
    cpSync(join(dir, "src"), join(work, "src"), { recursive: true });
    copyFileSync(join(dir, "package.json"), join(work, "package.json"));
    writeFileSync(join(work, "tsconfig.json"), JSON.stringify({ extends: "../tsconfig.json", include: ["src"] }));
    const run = spawnSync(join(dir, "node_modules/.bin/aui-build"), { cwd: work, encoding: "utf8" });
    if (run.status !== 0) throw new Error(`aui-build failed for ${dir}:\n${run.error ?? ""}${run.stdout}${run.stderr}`);
    return work;
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Reads the modules aui-build wrote in `work` as the package's own dist/ (`dir`/dist), so backend.js is the same in
 * every build: its comments name each module's path. Their packages resolve from where the modules really are.
 */
function builtAt(dir: string, work: string): Plugin {
  const dist = join(dir, "dist");
  const real = (id: string) => join(work, relative(dir, id));
  return {
    name: "aui-build-dist",
    enforce: "pre",
    resolveId(source, importer, options) {
      if (source.startsWith(`${dist}/`)) return source;
      if (!importer?.startsWith(`${dist}/`)) return null;
      if (source.startsWith(".")) return join(dirname(importer), source);
      return this.resolve(source, real(importer), { ...options, skipSelf: true });
    },
    load(id) {
      return id.startsWith(`${dist}/`) ? readFileSync(real(id), "utf8") : null;
    },
  };
}

/**
 * For code that runs a package backend from its src/ (scripts/app-stub.mjs): "react" there reads as
 * tap's react-shim, as aui-build builds it, so a hook inside a tap resource runs as tap's. A resolver rather than an
 * alias: the shim itself imports react.
 */
export function backendReactShim(): Plugin {
  const src = /\/apps\/[^/]+\/backend\/src\//;
  return {
    name: "backend-react-shim",
    enforce: "pre",
    resolveId(source, importer, options) {
      if (source !== "react" || !importer || !src.test(importer)) return null;
      return this.resolve("@assistant-ui/tap/react-shim", importer, { ...options, skipSelf: true });
    },
  };
}

export function staticApp(root: string, name: string, port: number, { backend }: { backend?: string } = {}) {
  const env = (key: string) => process.env[`APPOS_${name.toUpperCase()}_${key}`];
  const outDir = env("OUT") || resolve(root, "dist");

  function readManifest() {
    const m = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
    m.version = env("VERSION") || "0";
    if (env("BUILD")) m.appos.build = Number(env("BUILD"));
    if (env("UPDATE")) m.appos.update = env("UPDATE");
    if (env("DID")) m.appos.did = env("DID");
    return m as { version: string; appos: { did: string } };
  }

  function manifest(): Plugin {
    const text = () => `${JSON.stringify(readManifest(), null, 2)}\n`;
    return {
      name: `${name}-manifest`,
      configureServer(server) {
        server.middlewares.use("/manifest.webmanifest", (_req, res) => {
          res.setHeader("content-type", "application/manifest+json");
          res.end(text());
        });
      },
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: text() });
      },
    };
  }

  function backendModule(backend: string): Plugin {
    return {
      name: `${name}-backend`,
      apply: "build",
      async closeBundle() {
        const path = resolve(root, backend);
        const work = statSync(path).isDirectory() ? auiBuild(path) : undefined;
        try {
          await build({
            configFile: false,
            logLevel: "warn",
            root,
            plugins: work ? [builtAt(path, work)] : [],
            define: { "process.env.NODE_ENV": JSON.stringify("production") },
            build: {
              outDir,
              emptyOutDir: false,
              target: "es2022",
              minify: true,
              copyPublicDir: false,
              lib: { entry: work ? join(path, "dist/index.js") : path, formats: ["es"], fileName: () => "backend.js" },
              rollupOptions: { external: [/^cloudflare:/, /^node:/] },
            },
          });
        } finally {
          if (work) rmSync(work, { recursive: true, force: true });
        }
      },
    };
  }

  return defineConfig({
    root,
    base: "/",
    plugins: [react(), reactRuntime(), tailwindcss(), manifest(), startupAssets(), ...(backend ? [backendModule(backend)] : [])],
    server: { port, strictPort: true, host: "127.0.0.1" },
    build: { outDir, emptyOutDir: true },
  });
}
