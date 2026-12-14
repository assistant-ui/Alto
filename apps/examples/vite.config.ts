import { appos } from "@assistant-ui/appos/vite";
import react from "@vitejs/plugin-react";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { exampleRoutes } from "./gallery/server.ts";

// `vite build --mode app` (pnpm build:app) builds the gallery as an appOS app instead: one bundle, dist-app/gallery.wbn,
// with every example's bundle inside (public/apps/), which it embeds as apps inside an app, and the examples' /api
// routes as its server (gallery/app-server.ts).
// The Docs pages' sources, served as they are at /docs/<path> (gallery/docs/01-spec/02-signing.md is
// /docs/01-spec/02-signing.md), with /docs/index.json listing them: what Bakeoff's runner copies into its agents' kit.
function docsFiles(): Plugin {
  const dir = fileURLToPath(new URL("gallery/docs/", import.meta.url));
  return {
    name: "docs-files",
    apply: "build",
    generateBundle() {
      const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(md|svg)$/.test(f)).sort();
      for (const f of files) this.emitFile({ type: "asset", fileName: `docs/${f}`, source: readFileSync(dir + f) });
      this.emitFile({ type: "asset", fileName: "docs/index.json", source: JSON.stringify({ files }) });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), exampleRoutes(), mode !== "app" && docsFiles(), mode === "app" && appos({ out: "dist-app/gallery.wbn", server: { main: "gallery/app-server.ts", routes: ["/api/[route]"] } })],
  // The source viewer's grammars: only the examples' languages (gallery/shiki-langs.ts), not all of Shiki's.
  resolve: { alias: [{ find: /^shiki\/langs$/, replacement: fileURLToPath(new URL("gallery/shiki-langs.ts", import.meta.url)) }] },
  // An example's .gitignore, read raw for its Source tab, would otherwise be a chunk named .gitignore_raw-<hash>.js: a
  // dotfile, which static hosts may skip.
  build: {
    outDir: mode === "app" ? "dist-app" : "dist",
    rolldownOptions: { output: { chunkFileNames: (chunk) => `assets/${chunk.name.replace(/^\.+/, "")}-[hash].js` } },
  },
  server: { port: 10195, strictPort: true },
  preview: { port: 10195, strictPort: true },
}));
