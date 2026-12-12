// Riff as an appOS app: a static bundle, signed and published with
// publish.mjs. Everything runs in the app's frame; AI and
// transcription come from the shell (apposModel, appos.voice).
import { readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { startupAssets } from "../../packages/appos-client/src/startup.ts";
import { reactRuntime } from "../../scripts/react-runtime.ts";

const root = import.meta.dirname;

/** manifest.webmanifest from manifest.json, with the version, build and feeds publish.mjs sets. */
function manifest(): Plugin {
  const make = () => {
    const m = JSON.parse(readFileSync(path.resolve(root, "manifest.json"), "utf8"));
    m.version = process.env.RIFF_VERSION || "0";
    if (process.env.RIFF_BUILD) m.appos.build = Number(process.env.RIFF_BUILD);
    if (process.env.RIFF_UPDATE) m.appos.update = process.env.RIFF_UPDATE;
    if (process.env.RIFF_DEV_FEED) m.appos.channels = { ...m.appos.channels, dev: process.env.RIFF_DEV_FEED };
    if (process.env.RIFF_DID) m.appos.did = process.env.RIFF_DID;
    return `${JSON.stringify(m, null, 2)}\n`;
  };
  return {
    name: "riff-manifest",
    configureServer(server) {
      server.middlewares.use("/manifest.webmanifest", (_req, res) => {
        res.setHeader("content-type", "application/manifest+json");
        res.end(make());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: make() });
    },
  };
}

export default defineConfig({
  root,
  base: "/",
  plugins: [react(), reactRuntime(), tailwindcss(), manifest(), startupAssets(["src/App.tsx"])],
  resolve: {
    alias: {
      "@": path.resolve(root, "./src"),
      "@shared": path.resolve(root, "./shared"),
    },
  },
  server: { port: 10065, strictPort: true, host: "127.0.0.1" },
  build: { outDir: path.resolve(root, "dist"), emptyOutDir: true },
});
