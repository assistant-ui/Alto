// The Vite config every app whose vite.config.ts calls staticApp() shares: a static bundle whose
// manifest.webmanifest is the app's manifest.json with the version and build that `pnpm app publish` sets in
// ALTO_<APP>_VERSION and _BUILD, and the DID in _DID when one is set (Code's README sets it by hand). <APP> is
// the app's folder name. An app with alto.actors builds its LiveWorker after the UI into
// dist/backend.js, one ES module with its dependencies inside, as an Alto
// LiveWorker module must be (only cloudflare:* and node:* imports stay out). `startup`: modules the page imports
// lazily on every open (Riff's app.tsx), whose files go into the startup list with the entry's.
// Every app builds with React and Tailwind v4, so one that imports alto-ui (its
// components, and alto-ui/styles.css from its own CSS) looks like nomOS and the
// Board; an app that uses neither builds as it would without them.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { ApiUses } from "../packages/sdk/src/build/apis.ts";
import { apisGate, uncommented } from "../packages/sdk/src/build/apis-gate.ts";
import { bundleBackend } from "../packages/sdk/src/build/backend-build.ts";
import { checkScreenMethods } from "../packages/sdk/src/build/screens.ts";
import { serveScreens, viteScreens, type ViteScreen } from "../packages/sdk/src/build/vite-screens.ts";
import { startupAssets } from "../packages/sdk/src/build/startup.ts";
import { afterBuild } from "../scripts/build/after-build.ts";
import { backendEntry, inBackendPackage } from "../scripts/apps/backend.ts";
import { dependencyList } from "../scripts/apps/dependency-list.ts";
import { pagePolicy, type Csp } from "../scripts/apps/page-policy.ts";
import { reactRuntime } from "../scripts/build/react-runtime.ts";
import { mcpListingPath } from "../packages/app-bundle/src/swbn/mcp-listing.ts";

/**
 * react-markdown's reader takes the page's own table of names (&amp;) in a browser: a worker has no page, and dies as it
 * starts. Its other version has a table in it. In a build workers and backends get it, on the dev server the page, too.
 */
const ENTITIES = "decode-named-character-reference";
const withoutPage = (apply?: "serve"): Plugin => ({
  name: "alto-without-page",
  enforce: "pre",
  apply,
  config: () => (apply ? { optimizeDeps: { rolldownOptions: { plugins: [withoutPage()] } } } : undefined),
  resolveId: (id, importer) => (id === ENTITIES && importer ? createRequire(importer).resolve(id) : undefined),
});

/**
 * The apps whose pages talk to their files over a WebSocket alone (packages/sdk/src/statewire/socket-transport.ts); the others
 * also go over HTTP, and follow a few at a time. A host sends a file's whole state as one message and says its size first, so a
 * page waits as long as 200 kbit/s take for it, 8 minutes at most: about 12 MB. A host that doesn't say it (altod before
 * 0.0.12) gets 30 s, so an app joins only once its largest file arrives in time.
 */
const SOCKETS_ONLY = ["artifacts", "bakeoff", "blueprints", "docs", "frame", "harvest", "markdown", "pages", "preview", "shortcuts", "slides", "stickies", "tictactoe"];

/**
 * These do so only for files in the Alto cloud. On a host of somebody's own, many pages with a large file each can still
 * fill what it holds for sockets; once it gives them turns, these join the list above, and this one goes.
 */
const SOCKETS_ONLY_IN_CLOUD = ["baseline", "braindump", "canvas", "chat", "community", "design", "draw", "ide", "images", "registry", "sheets", "tracelake"];

/** Our own apps say for each screen what it calls while viewing or locked: [] for nothing. */
type OurScreen = ViteScreen & { calls: readonly string[] };

export function staticApp(root: string, port: number, { startup = [], csp = {}, screens }: { startup?: string[]; csp?: Csp; screens?: readonly OurScreen[] } = {}) {
  const name = basename(root);
  const env = (key: string) => process.env[`ALTO_${name.toUpperCase()}_${key}`];
  const outDir = resolve(root, "dist");

  function readManifest() {
    const m = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
    m.version = env("VERSION") || "0";
    if (env("BUILD")) m.alto.build = Number(env("BUILD"));
    if (env("DID")) m.alto.did = env("DID");
    return m as { version: string; alto: { did: string; apis?: string[]; actors?: Record<string, unknown> } };
  }

  // manifest.json lists every Alto API the app calls (alto.apis): a build whose code calls one it doesn't list fails.
  const check = { root, manifest: `${name}/manifest.json`, listed: () => readManifest().alto.apis ?? [] };
  const apis = apisGate(name, check);

  function manifest(): Plugin {
    let pages: ReturnType<typeof viteScreens>;
    const text = () => `${JSON.stringify(readManifest(), null, 2)}\n`;
    return {
      name: `${name}-manifest`,
      configResolved(config) {
        pages = viteScreens(config, screens);
      },
      configureServer(server) {
        serveScreens(server, pages, (path) => path === "manifest.webmanifest" ? text() : undefined);
      },
      writeBundle() {
        const file = resolve(outDir, "manifest.webmanifest");
        pages?.write(outDir, file);
        if (!entry && pages) return checkScreenMethods(outDir, file);
      },
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: text() });
      },
    };
  }

  const dependencies = dependencyList(root, outDir);

  /** The app's LiveWorker, which runs in the cloud: backend.js. */
  const entry = Object.keys(readManifest().alto.actors ?? {}).length ? backendEntry(root) : undefined;
  function backendModule(entry: string): Plugin {
    const fileName = "backend.js";
    return afterBuild(`${name}-${fileName}`, async () => {
      await bundleBackend({ root, entry, outDir, fileName, shimIn: inBackendPackage, plugins: [withoutPage(), dependencies.plugin()] });
      await checkScreenMethods(outDir, resolve(outDir, "manifest.webmanifest"));
      const uses = new ApiUses(root, uncommented);
      await uses.scanBuilt(outDir, fileName, "actor");
      uses.check(check.manifest, check.listed());
    });
  }

  /**
   * The file alto.mcpListing names, written from the app's own MCP server, never by hand: the
   * listing App info shows for an app with no file is what the server answers. A malformed path is left to the pack,
   * which refuses it.
   */
  const listing = afterBuild(`${name}-mcp-listing`, async () => {
    const path = mcpListingPath((readManifest().alto as { mcpListing?: unknown }).mcpListing);
    if (!path) return;
    const { writeMcpListing } = await import("../scripts/mcp-listing.mjs");
    await writeMcpListing(name, resolve(outDir, path));
  });

  const { pageCsp, evalCheck, intro } = pagePolicy(name, csp);

  return defineConfig({
    root,
    // Its own, or a second dev server (pnpm dev's, another app's) replaces the dependencies this one serves, and both go blank.
    cacheDir: resolve(import.meta.dirname, "../node_modules/.vite", `app-${name}`),
    base: "/",
    define: { __ALTO_SOCKETS_ONLY__: JSON.stringify(SOCKETS_ONLY.includes(name) ? "everywhere" : SOCKETS_ONLY_IN_CLOUD.includes(name) ? "cloud" : "") },
    plugins: [withoutPage("serve"), react(), reactRuntime(), tailwindcss(), manifest(), apis, pageCsp, evalCheck, startupAssets(startup), dependencies.plugin(), ...(entry ? [backendModule(entry)] : []), listing],
    worker: { format: "es", plugins: () => [withoutPage(), evalCheck] },
    server: { port, strictPort: true, host: "127.0.0.1" },
    build: { outDir, emptyOutDir: true, rolldownOptions: { output: { intro } } },
  });
}
