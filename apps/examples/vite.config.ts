import { alto } from "@alto-os/sdk/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { docs } from "../../workers/dashboard/explore/guides.ts";
import { docTitle } from "./gallery/doc-names.ts";
import { exampleRoutes } from "./gallery/server.ts";

/** Keep the titles in the sidebar. The text travels in the same offline bundle, loaded when a reader opens it. */
function articles(): Plugin {
  const suffix = ".md?article";
  return {
    name: "examples-articles",
    enforce: "pre",
    load(id) {
      if (!id.endsWith(suffix)) return;
      const file = id.slice(0, -"?article".length);
      const title = docTitle(readFileSync(file, "utf8"), file);
      const text = `./${basename(file)}?raw`;
      return `export default {title: ${JSON.stringify(title)}, read: () => import(${JSON.stringify(text)}).then(m => m.default)}`;
    },
  };
}

/** manifest.json as the page's manifest, with the version, build and DID a release sets (scripts/app-publish.mjs), as our other apps' (apps/static-app.vite.ts). */
function manifest(): Plugin {
  const text = () => {
    const m = JSON.parse(readFileSync(new URL("manifest.json", import.meta.url), "utf8"));
    const { ALTO_EXAMPLES_VERSION: version, ALTO_EXAMPLES_BUILD: build, ALTO_EXAMPLES_DID: did } = process.env;
    return `${JSON.stringify({ ...m, ...(version && { version }), alto: { ...m.alto, ...(build && { build: Number(build) }), ...(did && { did }) } }, null, 2)}\n`;
  };
  return {
    name: "examples-manifest",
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

// `vite build --mode app` (pnpm build:app) builds the gallery as an Alto app instead: one bundle, dist-app/gallery.wbn,
// with every example's bundle inside (public/apps/), which it embeds as apps inside an app, and the examples' /api
// routes as its server (gallery/app-server.ts).
export default defineConfig(({ mode }) => ({
  // app:stub loads this config from the repository root and prints the IPv4 loopback address.
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), docs("downloads"), articles(), exampleRoutes(), manifest(), mode === "app" && alto({ out: "dist-app/gallery.wbn", server: { main: "gallery/app-server.ts", routes: ["/api/[route]"] } })],
  // The source viewer's grammars: only the examples' languages (gallery/shiki-langs.ts), not all of Shiki's.
  resolve: { alias: [{ find: /^shiki\/langs$/, replacement: fileURLToPath(new URL("gallery/shiki-langs.ts", import.meta.url)) }] },
  // An example's .gitignore, read raw for its Code tab, would otherwise be a chunk named .gitignore_raw-<hash>.js: a
  // dotfile, which static hosts may skip.
  build: {
    outDir: mode === "app" ? "dist-app" : "dist",
    rolldownOptions: { output: { chunkFileNames: (chunk) => `assets/${chunk.name.replace(/^\.+/, "")}-[hash].js` } },
  },
  server: { host: "127.0.0.1", port: 10195, strictPort: true },
  preview: { port: 10195, strictPort: true },
}));
