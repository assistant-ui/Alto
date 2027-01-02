// First: it sees what the other plugins read.
import { reads } from "../../scripts/build/reads.ts";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath, type Plugin } from "vite";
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
import { noHtmlComments } from "../../scripts/build/html-comments.ts";
import { clientMetadata } from "./client-metadata.ts";
import { BUNDLES_ORIGIN } from "../../packages/protocol/src/bundle-url.ts";
import { storeApps } from "./explore/store-apps.ts";
import { docs } from "./explore/guides.ts";
import { legal } from "./explore/legal.ts";
import { scopedCss } from "./explore/scoped-css.ts";

/** A component's declaration in a .tsx file: `function Name(`, `const Name =`, exported or not. */
const COMPONENT_DECLARATION = /^(?:export\s+)?(?:default\s+)?(?:function\s+|const\s+)([A-Z]\w*[a-z]\w*)\s*[(=]/gm;

/**
 * The build keeps the shell's components' names (its src/ and the kit's, alto-ui): its slow-spot reports name the
 * component a React update started at, and a minified name says nothing. The minifier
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

/** What Home and a file link add to the window. The standalone app uses its own finder. */
const home = ["pages/dashboard.tsx"];
const file = ["pages/path-open.tsx", "pages/share-open.tsx", "pages/file-open.tsx", "pages/live-worker-open.tsx"];
const fromRoute = (sources: string[]) => startsWith(...sources.map((name) => path.join(import.meta.dirname, "src", name)));
const inHome = fromRoute(home);
const inFile = fromRoute(file);
const inFinder = fromRoute(["mini/find.ts"]);
const inWindow = startsWith(path.join(import.meta.dirname, "index.html"));
const inMini = startsWith(path.join(import.meta.dirname, "app/index.html"));
/**
 * What it loads on demand, soon after its start or at a first ask: files of their own too, each with what it needs besides. In the window's
 * (`shell`), or on what is there, asking for one would load all of the window.
 */
const askedInMini = Object.entries({ blanks: "files/livefile/drop-blank", lists: "files/app-scope", chats: "lib/old-chats", installs: "apps/install/app-install", uploads: "runtime/sandbox/upload-files" }).map(([name, part]) => ({ name, has: startsWith(path.join(import.meta.dirname, `src/${part}.ts`)) }));

// A function, so each start of the server makes its own plugins. Vite restarts it when a file this config imports changes
// (the explore page's guides, say), and Node keeps every version of the config it has loaded: plugins in it would keep the old
// server and all its modules with them.
export default defineConfig(({ command }) => ({
  // index.html, public/ and dist/ are this folder's; run from the repo root (pnpm dev, pnpm dashboard:build).
  root: import.meta.dirname,
  // The package's per-icon entry lets glyphs used only by a lazy page stay with that page.
  resolve: command === "build" ? {
    alias: [{ find: /^@hugeicons\/core-free-icons$/, replacement: fileURLToPath(new URL("index.barrel.js", import.meta.resolve("@hugeicons/core-free-icons"))) }],
  } : undefined,
  define: {
    // Shared with the packer and the standalone embeds script, which have no import.meta.env.
    __ALTO_APP_SCREENS__: JSON.stringify(process.env.VITE_APP_SCREENS === "1"),
    "import.meta.env.ALTO_BUNDLES_ORIGIN": JSON.stringify(BUNDLES_ORIGIN),
    "import.meta.env.ALTO_STARTUP": JSON.stringify(STARTUP),
  },
  plugins: [
    reads(),
    fileRetry(),
    keepComponentNames,
    react(),
    // Before Tailwind, which would put a kit sheet's @imports in it.
    scopedCss,
    // The CSS a piece of the kit imports is for apps. The shell names the kit's sheets it takes, and has
    // classes by the same names (settings), which the dev server, where every piece is loaded, would restyle.
    {
      name: "alto:no-piece-css",
      enforce: "pre",
      resolveId: (id, from) => (/^\.\/[\w-]+\.css$/.test(id) && /\/packages\/ui\/src\/kit\/[\w-]+\.tsx$/.test(from ?? "") ? "\0no-piece-css" : undefined),
      load: (id) => (id === "\0no-piece-css" ? "" : undefined),
    },
    // Tailwind's utilities for the shell.
    tailwindcss(),
    reactRuntime(),
    altoRelay(),
    // Sign-in and the cloud: the dashboard Worker and the cloud under cf dev.
    devBackend(),
    // Before firstHome, which takes a while: the files are compressed meanwhile.
    brotli(),
    // Home waits for these pictures on a return visit. Fetch them alongside the shell, before icon-set runs.
    {
      name: "alto:preload-shell",
      apply: "build",
      transformIndexHtml(html, { path: page, bundle }) {
        if (page !== "/index.html" || !bundle) return;
        const chunk = (source: string) => {
          const id = normalizePath(path.join(import.meta.dirname, "src", source));
          const part = Object.values(bundle).find((file) => file.type === "chunk" && file.moduleIds.includes(id));
          if (!part) throw new Error(`Missing ${source} in the shell build`);
          return part.fileName;
        };
        // Keep both lists for warming the other route and for the service worker's offline cache.
        const scripts = (...sources: string[]) => {
          const files = new Set(sources.map(chunk));
          for (const name of files) {
            const file = bundle[name];
            if (file?.type === "chunk") for (const dep of file.imports) if (bundle[dep]) files.add(dep);
          }
          return [...files].filter((name) => !html.includes(`"/${name}"`)).map((name) => `/${name}`);
        };
        const routes = { home: scripts(...home), file: scripts(...file, "files/app-scope.ts", "runtime/live-workers/saved-client.ts") };
        return [
          { tag: "link", attrs: { rel: "modulepreload", crossorigin: "", href: `/${chunk("components/color-icons.ts")}` }, injectTo: "head" },
          // The Worker keeps these tags and their Link headers only on Home.
          ...routes.home.map((href) => ({ tag: "link", attrs: { "data-home": "", rel: "modulepreload", crossorigin: "", fetchpriority: "high", href }, injectTo: "head-prepend" as const })),
          ...Object.entries(routes).map(([key, paths]) => ({ tag: "meta", attrs: { name: `alto-${key}-scripts`, content: paths.join(" ") }, injectTo: "head-prepend" as const })),
        ];
      },
    },
    firstHome(),
    mini(),
    altoPwa(),
    altoAppIcons(),
    altoRegistry(),
    reactTemplate(),
    appKit(),
    // This shell's client metadata, as the worker serves it, for a local host.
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
    // Explore, the privacy policy and the terms are pages of the shell, drawn by the landing
    // page's own code, with its styles kept to that page. What it lists are modules:
    // the store's apps, made from the catalog, the docs and the two texts. The landing page
    // itself, which the worker serves whoever may not have the shell (the Worker's shellFile), is /explore/index.html here.
    storeApps(),
    docs(false),
    legal(),
    {
      name: "alto-explore",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          // The worker's pages' scripts (SIGN_IN_SCRIPT, HANDOFF_SCRIPT), from their sources.
          if (req.url === "/explore/members-only.js" || req.url === "/explore/handoff.js") req.url = req.url.replace(/\.js$/, ".ts");
          next();
        });
      },
    },
    // The deployed commit, for error reports: in index.html, so no hashed chunk changes with it.
    {
      name: "alto-build",
      transformIndexHtml: () => [{ tag: "meta", attrs: { name: "alto-build", content: (process.env.ALTO_DEPLOY_SHA ?? "dev").slice(0, 12) }, injectTo: "head" }],
    },
    noHtmlComments,
  ],
  // Zod probes for eval (`Function("")`) when a z.object() is made, and the page's CSP blocks and reports it:
  // every chunk turns the probe off before any of its code runs, as an app's does.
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
            // Both entries include the code that launches a frame, so even an immediate press can start one.
            { name: (id, graph) => inMini(id, (of) => graph.getModuleInfo(of)) && inWindow(id, (of) => graph.getModuleInfo(of)) ? "core" : null, debugName: "core", tags: ["$initial"], priority: 5 },
            { name: (id, graph) => inMini(id, (of) => graph.getModuleInfo(of)) ? "mini" : null, debugName: "mini", tags: ["$initial"], priority: 4 },
            { name: (id, graph) => askedInMini.find((part) => part.has(id, (of) => graph.getModuleInfo(of)))?.name ?? null, debugName: "asked", tags: ["$initial"], priority: 3 },
            { name: "libs", test: /node_modules[\\/](?!.*@hugeicons[\\/]core)/, tags: ["$initial"], priority: 2 },
            { name: "icons", test: /@hugeicons[\\/]core|dashboard[\\/]src[\\/]components[\\/]icon\.tsx$|ui[\\/]src[\\/]kit[\\/]icons\.tsx$/, tags: ["$initial"], priority: 1 },
            { name: "shell", tags: ["$initial"] },
            {
              // Bundle each route without pulling its shared dependencies out of the initial groups.
              debugName: "route",
              includeDependenciesRecursively: false,
              name(id, graph) {
                const info = (source: string) => graph.getModuleInfo(source);
                if (inWindow(id, info) || inMini(id, info) || inFinder(id, info) || askedInMini.some((part) => part.has(id, info))) return null;
                if (inFile(id, info)) return inHome(id, info) ? "route-shared" : "file-open";
                return inHome(id, info) ? "home" : null;
              },
            },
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
