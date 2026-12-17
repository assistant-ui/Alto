import { appos } from "@assistant-ui/appos/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { exampleRoutes } from "./gallery/server.ts";

// `vite build --mode app` (pnpm build:app) builds the gallery as an appOS app instead: one bundle, dist-app/gallery.wbn,
// with every example's bundle inside (public/apps/), which it embeds as apps inside an app, and the examples' /api
// routes as its server (gallery/app-server.ts).
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), exampleRoutes(), mode === "app" && appos({ out: "dist-app/gallery.wbn", server: { main: "gallery/app-server.ts", routes: ["/api/[route]"] } })],
  // The source viewer's grammars: only the examples' languages (gallery/shiki-langs.ts), not all of Shiki's.
  resolve: { alias: [{ find: /^shiki\/langs$/, replacement: fileURLToPath(new URL("gallery/shiki-langs.ts", import.meta.url)) }] },
  // An example's .gitignore, read raw for its Code tab, would otherwise be a chunk named .gitignore_raw-<hash>.js: a
  // dotfile, which static hosts may skip.
  build: {
    outDir: mode === "app" ? "dist-app" : "dist",
    rolldownOptions: { output: { chunkFileNames: (chunk) => `assets/${chunk.name.replace(/^\.+/, "")}-[hash].js` } },
  },
  server: { port: 10195, strictPort: true },
  preview: { port: 10195, strictPort: true },
}));
