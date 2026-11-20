// Files: the appOS app that lists every app's files, by host
// (did:web:appos.assistant-ui.workers.dev:apps:files). A static bundle,
// signed and published with `pnpm files:publish` (scripts/files-publish.mjs).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const root = import.meta.dirname;

/** manifest.json with the version, build, feed and DID files-publish sets. */
function readManifest() {
  const m = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
  m.version = process.env.APPOS_FILES_VERSION || "0";
  if (process.env.APPOS_FILES_BUILD) m.appos.build = Number(process.env.APPOS_FILES_BUILD);
  if (process.env.APPOS_FILES_UPDATE) m.appos.update = process.env.APPOS_FILES_UPDATE;
  if (process.env.APPOS_FILES_DID) m.appos.did = process.env.APPOS_FILES_DID;
  return m as { version: string; appos: { did: string } };
}

function manifest(): Plugin {
  const text = () => `${JSON.stringify(readManifest(), null, 2)}\n`;
  return {
    name: "files-manifest",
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

export default defineConfig({
  root,
  base: "/",
  plugins: [manifest()],
  server: { port: 10067, strictPort: true, host: "127.0.0.1" },
  build: { outDir: resolve(root, "dist"), emptyOutDir: true },
});
