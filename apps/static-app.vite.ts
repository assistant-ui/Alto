// The Vite config every app whose vite.config.ts calls staticApp() shares: a static bundle whose
// manifest.webmanifest is the app's manifest.json with the version and build that scripts/app-publish.mjs sets in
// APPOS_<APP>_VERSION and _BUILD, and the DID in _DID when one is set (apps/code/README.md sets it by hand). <APP> is
// the app's folder name. `server`: the app's appos.server module (`export default { fetch }`), built after the UI into
// dist/_appos/server.js, as manifest.json's appos.server names it. `backend`: the app's LiveWorker, built after the UI into
// dist/backend.js, one ES module with its dependencies inside, as an appOS
// LiveWorker module must be (only cloudflare:* and node:* imports stay out). `startup`: modules the page imports
// lazily on every open (Riff's App.tsx), whose files go into the startup list with the entry's.
// Every app builds with React and Tailwind v4, so one that imports appos-ui (its
// components, and appos-ui/styles.css from its own CSS) looks like nomOS and the
// Board; an app that uses neither builds as it would without them.
// Either an entry file, or a package folder (its own package.json, tsconfig.json and src/, as apps/harvest/backend),
// whose src/index.ts is bundled with "react" read as tap's react-shim (backendReactShim), the rule tap's own packages
// are built with.
import { readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { ApiUses } from "../packages/appos/src/apis.ts";
import { bundleBackend, reactShim } from "../packages/appos/src/backend-build.ts";
import { startupAssets } from "../packages/appos/src/startup.ts";
import { reactRuntime } from "../scripts/react-runtime.ts";

/**
 * For a package backend's src/ (its build here, and scripts/app-stub.mjs): "react" there reads as tap's react-shim, so
 * a hook inside a tap resource runs as tap's. A resolver rather than an alias: the shim itself imports react.
 */
const BACKEND_SRC = /\/apps\/[^/]+\/backend\/src\//;
export function backendReactShim(): Plugin {
  return reactShim((importer) => BACKEND_SRC.test(importer));
}

/** CSP directives: an app's `csp` goes over PAGE_CSP, and undefined drops one. */
type Csp = Record<string, string | undefined>;
/**
 * Every app page's Content-Security-Policy, a <meta> at the top of the built page: scripts only from the bundle, so
 * whatever slips past a page's sanitizing (an email, a scene source, a shared doc) can't run. The sandbox's agent comes
 * before it (workers/sandbox/src/frame-policy.md). Not on Vite's dev server, whose React refresh is an inline script.
 */
const PAGE_CSP: Csp = { "script-src": "'self'", "object-src": "'none'", "base-uri": "'none'" };

export function staticApp(root: string, port: number, { backend, server, startup = [], csp = {} }: { backend?: string; server?: string; startup?: string[]; csp?: Csp } = {}) {
  const name = basename(root);
  const env = (key: string) => process.env[`APPOS_${name.toUpperCase()}_${key}`];
  const outDir = resolve(root, "dist");

  function readManifest() {
    const m = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
    m.version = env("VERSION") || "0";
    if (env("BUILD")) m.appos.build = Number(env("BUILD"));
    if (env("DID")) m.appos.did = env("DID");
    return m as { version: string; appos: { did: string } };
  }

  // manifest.json lists every appOS API the app calls (appos.apis): a build whose code calls one it doesn't list fails.
  function manifest(): Plugin {
    const text = () => `${JSON.stringify(readManifest(), null, 2)}\n`;
    let uses = new ApiUses(root);
    return {
      name: `${name}-manifest`,
      buildStart() {
        uses = new ApiUses(root);
      },
      transform: {
        order: "pre",
        handler(code, id) {
          uses.scan(code, id);
          return undefined;
        },
      },
      configureServer(server) {
        server.middlewares.use("/manifest.webmanifest", (_req, res) => {
          res.setHeader("content-type", "application/manifest+json");
          res.end(text());
        });
      },
      generateBundle() {
        const missing = uses.missing((readManifest() as { appos: { apis?: string[] } }).appos.apis ?? []);
        if (missing.length) this.error(`${name}/manifest.json: add ${missing.map((a) => `"${a}"`).join(", ")} to appos.apis (${uses.why(missing)}).`);
        this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: text() });
      },
    };
  }

  /** One module of the app's code that runs in the cloud: its LiveWorker (backend.js) or its server (_appos/server.js). */
  function backendModule(backend: string, fileName = "backend.js"): Plugin {
    return {
      name: `${name}-${fileName}`,
      apply: "build",
      async closeBundle() {
        // The one way appOS builds a backend (backend-build.ts), as appos() builds an app's LiveWorkers.
        const path = resolve(root, backend);
        await bundleBackend({ root, entry: statSync(path).isDirectory() ? join(path, "src/index.ts") : path, outDir, fileName, shimIn: (importer) => BACKEND_SRC.test(importer) });
      },
    };
  }

  const directives = { ...PAGE_CSP, ...csp };
  const policy = Object.entries(directives)
    .flatMap(([directive, value]) => (value === undefined ? [] : [`${directive} ${value}`]))
    .join("; ");
  const pageCsp: Plugin = {
    name: `${name}-csp`,
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" }],
  };
  // Zod (statewire's MCP client has it) tries `new Function("")` once to see whether it may compile its parsers, and
  // the CSP blocks and reports it. Under a policy with no eval, the entry tells it up front that it may not.
  const scripts = directives["script-src"];
  const noEval = scripts !== undefined && !scripts.includes("'unsafe-eval'");
  const intro = (chunk: { isEntry: boolean }) => (noEval && chunk.isEntry ? "(globalThis.__zod_globalConfig ??= {}).jitless = true;" : "");

  return defineConfig({
    root,
    base: "/",
    plugins: [react(), reactRuntime(), tailwindcss(), manifest(), pageCsp, startupAssets(startup), ...(backend ? [backendModule(backend)] : []), ...(server ? [backendModule(server, "_appos/server.js")] : [])],
    server: { port, strictPort: true, host: "127.0.0.1" },
    build: { outDir, emptyOutDir: true, rolldownOptions: { output: { intro } } },
  });
}
