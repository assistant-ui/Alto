// The Vite config every app whose vite.config.ts calls staticApp() shares: a static bundle whose
// manifest.webmanifest is the app's manifest.json with the version and build that scripts/app-publish.mjs sets in
// ALTO_<APP>_VERSION and _BUILD, and the DID in _DID when one is set (apps/code/README.md sets it by hand). <APP> is
// the app's folder name. `backend`: the app's LiveWorker, built after the UI into
// dist/backend.js, one ES module with its dependencies inside, as an Alto
// LiveWorker module must be (only cloudflare:* and node:* imports stay out). `startup`: modules the page imports
// lazily on every open (Riff's app.tsx), whose files go into the startup list with the entry's.
// Every app builds with React and Tailwind v4, so one that imports alto-ui (its
// components, and alto-ui/styles.css from its own CSS) looks like nomOS and the
// Board; an app that uses neither builds as it would without them.
// Either an entry file, or a package folder (its own package.json, tsconfig.json and src/, as apps/harvest/backend),
// whose src/index.ts is bundled with "react" read as tap's react-shim (backendReactShim), the rule tap's own packages
// are built with.
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, parseAst, type Plugin } from "vite";
import { ApiUses } from "../packages/sdk/src/apis.ts";
import { apisGate, uncommented } from "../packages/sdk/src/apis-gate.ts";
import { bundleBackend, reactShim } from "../packages/sdk/src/backend-build.ts";
import { startupAssets } from "../packages/sdk/src/startup.ts";
import { afterBuild } from "../scripts/build/after-build.ts";
import { dependencyList } from "../scripts/apps/dependency-list.ts";
import { reactRuntime } from "../scripts/build/react-runtime.ts";
import { mcpListingPath } from "../packages/app-bundle/src/swbn/mcp-listing.ts";

/**
 * For a package backend's src/ (its build here, and scripts/app-stub.mjs): "react" there reads as tap's react-shim, so
 * a hook inside a tap resource runs as tap's. A resolver rather than an alias: the shim itself imports react.
 */
const BACKEND_SRC = /\/apps\/[^/]+\/backend\/src\//;
export function backendReactShim(): Plugin {
  return reactShim((importer) => BACKEND_SRC.test(importer));
}

/**
 * react-markdown's reader takes the page's own table of names (&amp;) in a browser: a worker has no page, and dies as it
 * starts. Its other version has a table in it. In a build only the workers get it, on the dev server the page, too.
 */
const ENTITIES = "decode-named-character-reference";
const withoutPage = (apply?: "serve"): Plugin => ({
  name: "alto-without-page",
  enforce: "pre",
  apply,
  config: () => (apply ? { optimizeDeps: { rolldownOptions: { plugins: [withoutPage()] } } } : undefined),
  resolveId: (id, importer) => (id === ENTITIES && importer ? createRequire(importer).resolve(id) : undefined),
});

/** CSP directives: an app's `csp` goes over PAGE_CSP, and undefined drops one. */
type Csp = Record<string, string | undefined>;
/**
 * Every app page's Content-Security-Policy, a <meta> at the top of the built page: scripts only from the bundle, so
 * whatever slips past a page's sanitizing (an email, a scene source, a shared doc) can't run. The sandbox's agent comes
 * before it (workers/sandbox/src/frame-policy.md). Not on Vite's dev server, whose React refresh is an inline script.
 */
const PAGE_CSP: Csp = { "script-src": "'self'", "object-src": "'none'", "base-uri": "'none'" };

export function staticApp(root: string, port: number, { backend, startup = [], csp = {} }: { backend?: string; startup?: string[]; csp?: Csp } = {}) {
  const name = basename(root);
  const env = (key: string) => process.env[`ALTO_${name.toUpperCase()}_${key}`];
  const outDir = resolve(root, "dist");

  function readManifest() {
    const m = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
    m.version = env("VERSION") || "0";
    if (env("BUILD")) m.alto.build = Number(env("BUILD"));
    if (env("DID")) m.alto.did = env("DID");
    return m as { version: string; alto: { did: string; apis?: string[] } };
  }

  // manifest.json lists every Alto API the app calls (alto.apis): a build whose code calls one it doesn't list fails.
  const check = { root, manifest: `${name}/manifest.json`, listed: () => readManifest().alto.apis ?? [] };
  const apis = apisGate(name, check);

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

  const dependencies = dependencyList(root, outDir);

  /** The app's LiveWorker, which runs in the cloud: backend.js. */
  function backendModule(backend: string): Plugin {
    const fileName = "backend.js";
    return afterBuild(`${name}-${fileName}`, async () => {
      // The one way Alto builds a backend (backend-build.ts), as alto() builds an app's LiveWorkers.
      const path = resolve(root, backend);
      await bundleBackend({ root, entry: statSync(path).isDirectory() ? join(path, "src/index.ts") : path, outDir, fileName, shimIn: (importer) => BACKEND_SRC.test(importer), plugins: [dependencies.plugin()] });
      const uses = new ApiUses(root, uncommented);
      await uses.scanBuilt(outDir, fileName, "actor");
      uses.check(check.manifest, check.listed());
    });
  }

  /**
   * The file alto.mcpListing names, written from the app's own MCP server (scripts/mcp-listing.mjs), never by hand: the
   * listing App info shows for an app with no file is what the server answers. A malformed path is left to the pack,
   * which refuses it.
   */
  const listing = afterBuild(`${name}-mcp-listing`, async () => {
    const path = mcpListingPath((readManifest().alto as { mcpListing?: unknown }).mcpListing);
    if (!path) return;
    const { writeMcpListing } = await import("../scripts/mcp-listing.mjs");
    await writeMcpListing(name, resolve(outDir, path));
  });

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
  // the CSP blocks and reports it. Under a policy with no eval, every chunk tells it up front that it may not: zod
  // probes when a z.object() is made, often at the top of a chunk the entry imports, which runs before the entry does.
  const scripts = directives["script-src"];
  const noEval = scripts !== undefined && !scripts.includes("'unsafe-eval'");
  const intro = noEval ? "(globalThis.__zod_globalConfig ??= {}).jitless = true;" : "";
  // Under that policy a chunk that calls eval or Function fails the build: the browser reports each call as a violation,
  // even one the code catches. Zod's probe, `Function("")`, is let through: the intro keeps it from running.
  const evalCheck: Plugin = {
    name: `${name}-no-eval`,
    apply: "build",
    generateBundle(_, bundle) {
      if (!noEval) return;
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const found = evalCall(parseAst(chunk.code));
        if (found) this.error(`${name}: ${chunk.fileName} calls ${found.name}() (…${chunk.code.slice(Math.max(0, found.start - 80), found.end + 40)}…), which the page's CSP (script-src without 'unsafe-eval') blocks and reports.`);
      }
    },
  };

  return defineConfig({
    root,
    // Its own, or a second dev server (pnpm dev's, another app's) replaces the dependencies this one serves, and both go blank.
    cacheDir: resolve(import.meta.dirname, "../node_modules/.vite", `app-${name}`),
    base: "/",
    plugins: [withoutPage("serve"), react(), reactRuntime(), tailwindcss(), manifest(), apis, pageCsp, evalCheck, startupAssets(startup), dependencies.plugin(), ...(backend ? [backendModule(backend)] : []), listing],
    worker: { format: "es", plugins: () => [withoutPage(), evalCheck] },
    server: { port, strictPort: true, host: "127.0.0.1" },
    build: { outDir, emptyOutDir: true, rolldownOptions: { output: { intro } } },
  });
}

type Node = { type?: string; start: number; end: number; callee?: { type: string; name?: string }; arguments?: Node[]; value?: unknown; expressions?: unknown[]; quasis?: { value: { cooked?: string } }[] };

/** The first call of eval or Function (with or without new) in a chunk's AST, other than zod's `Function("")`. */
function evalCall(node: unknown): (Node & { name: string }) | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = evalCall(child);
      if (found) return found;
    }
    return undefined;
  }
  if (!node || typeof node !== "object") return undefined;
  const n = node as Node;
  const name = n.callee?.type === "Identifier" ? n.callee.name : undefined;
  if ((n.type === "CallExpression" || n.type === "NewExpression") && (name === "eval" || name === "Function") && !(name === "Function" && isEmptyString(n.arguments))) return { ...n, name };
  for (const child of Object.values(n)) {
    const found = typeof child === "object" ? evalCall(child) : undefined;
    if (found) return found;
  }
  return undefined;
}

function isEmptyString(args: Node[] = []) {
  const [a] = args;
  return args.length === 1 && ((a.type === "Literal" && a.value === "") || (a.type === "TemplateLiteral" && !a.expressions?.length && a.quasis?.[0]?.value.cooked === ""));
}
