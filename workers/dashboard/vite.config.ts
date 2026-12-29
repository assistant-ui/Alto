import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { altoRegistry } from "../../apps/registry/serve.ts";
import { altoAppIcons } from "../../scripts/apps/app-icons.ts";
import { appKit } from "../../scripts/apps/app-kit.ts";
import { altoPwa } from "../../scripts/build/pwa.ts";
import { mini, startsWith } from "../../scripts/build/mini.ts";
import { brotli } from "../../scripts/build/brotli.ts";
import { firstHome } from "../../scripts/build/first-home.ts";
import { reactRuntime, reactTemplate } from "../../scripts/build/react-runtime.ts";
import { altoRelay } from "../../scripts/dev/relay.ts";
import { devBackend, devBackendProxy } from "../../scripts/dev/dev-backend.ts";
import { STARTUP } from "./startup.ts";
import { fileRetry } from "../../scripts/build/file-retry.ts";
import { clientMetadata } from "./client-metadata.ts";
import { BUNDLES_ORIGIN } from "./src/lib/bundle-url.ts";
import { storeApps } from "./explore/store-apps.ts";
import { docs } from "./explore/guides.ts";
import { legal } from "./explore/legal.ts";
import { scopedCss } from "./explore/scoped-css.ts";

/** A component's declaration in a .tsx file: `function Name(`, `const Name =`, exported or not. */
const COMPONENT_DECLARATION = /^(?:export\s+)?(?:default\s+)?(?:function\s+|const\s+)([A-Z]\w*[a-z]\w*)\s*[(=]/gm;

/**
 * The build keeps the shell's components' names (its src/ and the kit's, alto-ui): its slow-spot reports name the
 * component a React update started at (src/platform/telemetry/react-commits.ts), and a minified name says nothing. The minifier
 * leaves those names alone (mangle's `reserved`); every other name is minified as before.
 */
const keepComponentNames: Plugin = {
  name: "alto:component-names",
  apply: "build",
  config: () => {
    const names = new Set<string>();
    for (const dir of [path.join(import.meta.dirname, "src"), path.join(import.meta.dirname, "../../packages/ui/src")])
      for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" }))
        if (file.endsWith(".tsx") && !file.includes("node_modules")) for (const m of readFileSync(path.join(dir, file), "utf8").matchAll(COMPONENT_DECLARATION)) names.add(m[1]!);
    return { build: { rolldownOptions: { output: { minify: { compress: true, codegen: true, mangle: { reserved: [...names].sort() } } } } } };
  },
};

/** What the page of an app by itself starts with (src/mini/main.tsx). */
const inMini = startsWith(path.join(import.meta.dirname, "app/index.html"));

// A function, so each start of the server makes its own plugins. Vite restarts it when a file this config imports changes
// (explore/guides.ts, say), and Node keeps every version of the config it has loaded: plugins in it would keep the old
// server and all its modules with them.
export default defineConfig(() => ({
  // index.html, public/ and dist/ are this folder's; run from the repo root (pnpm dev, pnpm dashboard:build).
  root: import.meta.dirname,
  define: {
    "import.meta.env.ALTO_BUNDLES_ORIGIN": JSON.stringify(BUNDLES_ORIGIN),
    "import.meta.env.ALTO_STARTUP": JSON.stringify(STARTUP),
  },
  plugins: [
    fileRetry(),
    keepComponentNames,
    react(),
    // Before Tailwind, which would put a kit sheet's @imports in it.
    scopedCss,
    // The CSS a piece of the kit imports is for apps. The shell names the kit's sheets it takes (src/tailwind.css), and has
    // classes by the same names (settings), which the dev server, where every piece is loaded, would restyle.
    {
      name: "alto:no-piece-css",
      enforce: "pre",
      resolveId: (id, from) => (/^\.\/[\w-]+\.css$/.test(id) && /\/packages\/ui\/src\/kit\/[\w-]+\.tsx$/.test(from ?? "") ? "\0no-piece-css" : undefined),
      load: (id) => (id === "\0no-piece-css" ? "" : undefined),
    },
    // Tailwind's utilities for the shell (src/tailwind.css).
    tailwindcss(),
    reactRuntime(),
    altoRelay(),
    // Sign-in and the cloud: the dashboard Worker and the cloud under wrangler dev (scripts/dev/dev-backend.ts).
    devBackend(),
    // Before firstHome, which takes a while: the files are compressed meanwhile.
    brotli(),
    firstHome(),
    mini(),
    altoPwa(),
    altoAppIcons(),
    altoRegistry(),
    reactTemplate(),
    appKit(),
    // This shell's client metadata (client-metadata.ts), as the worker serves it, for a local host.
    {
      name: "oauth-client-metadata",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== "/oauth-client.json") return next();
          const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
          const origin = `${proto}://${req.headers.host ?? "localhost:10031"}`;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(clientMetadata(origin)));
        });
      },
    },
    // Explore, the privacy policy and the terms are pages of the shell (src/pages/explore.tsx), drawn by the landing
    // page's own code (explore/), with its styles kept to that page (explore/scoped-css.ts). What it lists are modules:
    // the store's apps, made from the catalog (explore/store-apps.ts), the docs and the two texts. The landing page
    // itself, which the worker serves whoever may not have the shell (worker.ts shellFile), is /explore/index.html here.
    storeApps(),
    docs(false),
    legal(),
    {
      name: "alto-explore",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          // The worker's pages' scripts (members-only.ts SIGN_IN_SCRIPT, handoff.ts HANDOFF_SCRIPT), from their sources.
          if (req.url === "/explore/members-only.js" || req.url === "/explore/handoff.js") req.url = req.url.replace(/\.js$/, ".ts");
          next();
        });
      },
    },
    // The deployed commit, for error reports (src/lib/error-filing.ts): in index.html, so no hashed chunk changes with it.
    {
      name: "alto-build",
      transformIndexHtml: () => [{ tag: "meta", attrs: { name: "alto-build", content: (process.env.ALTO_DEPLOY_SHA ?? "dev").slice(0, 12) }, injectTo: "head" }],
    },
  ],
  // Zod probes for eval (`Function("")`) when a z.object() is made, and the page's CSP (csp.ts) blocks and reports it:
  // every chunk turns the probe off before any of its code runs, as an app's does (apps/static-app.vite.ts).
  // The libraries the shell starts with are files of their own, named by their contents, so a new version of the shell
  // loads without them again: they change when we update one, or start with more of one, not with each change of the shell.
  // The icons apart, as one is added more often. What only a lazy import uses stays in its own chunk ($initial).
  build: {
    rolldownOptions: {
      input: [path.join(import.meta.dirname, "index.html"), path.join(import.meta.dirname, "app/index.html")],
      output: {
        intro: "(globalThis.__zod_globalConfig ??= {}).jitless = true;",
        codeSplitting: {
          groups: [
            // What an app by itself starts with too is a file of its own, which both pages have from the other's visit.
            { name: (id, graph) => (!/dashboard[\\/]src[\\/]mini[\\/](?!apps\.ts)/.test(id) && inMini(id, (of) => graph.getModuleInfo(of)) ? "core" : null), debugName: "core", tags: ["$initial"], priority: 3 },
            { name: "libs", test: /node_modules[\\/](?!.*@hugeicons[\\/]core)/, tags: ["$initial"], priority: 2 },
            { name: "icons", test: /@hugeicons[\\/]core|dashboard[\\/]src[\\/]components[\\/]Icon\.tsx$|ui[\\/]src[\\/]kit[\\/]icons\.tsx$/, tags: ["$initial"], priority: 1 },
            { name: "shell", tags: ["$initial"] },
          ],
        },
      },
    },
  },
  server: {
    // This machine only. ALTO_DEV_HOST=0.0.0.0 opens it to the network it is on.
    host: process.env.ALTO_DEV_HOST ?? "127.0.0.1",
    port: 10031,
    strictPort: true,
    // Names it answers to besides localhost, by commas (a tailnet name, with ALTO_DEV_HOST).
    allowedHosts: process.env.ALTO_DEV_ALLOWED_HOSTS?.split(",") ?? [],
    proxy: devBackendProxy,
    fs: {
      // Vite's defaults, plus the relay token.
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", ".alto-token", "**/.alto-token", ".appos-token", "**/.appos-token"],
    },
  },
}));
