// The Vite config the static store apps share (apps/codestorage, apps/files,
// apps/lightbox, apps/markdown): a static bundle whose manifest.webmanifest
// is the app's manifest.json with the version, build, feed and DID that
// scripts/app-publish.mjs (or a test) sets in APPOS_<APP>_VERSION, _BUILD,
// _UPDATE and _DID.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

export function staticApp(root: string, name: string, port: number) {
  const env = (key: string) => process.env[`APPOS_${name.toUpperCase()}_${key}`];

  function readManifest() {
    const m = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
    m.version = env("VERSION") || "0";
    if (env("BUILD")) m.appos.build = Number(env("BUILD"));
    if (env("UPDATE")) m.appos.update = env("UPDATE");
    if (env("DID")) m.appos.did = env("DID");
    return m as { version: string; appos: { did: string } };
  }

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

  return defineConfig({
    root,
    base: "/",
    plugins: [manifest()],
    server: { port, strictPort: true, host: "127.0.0.1" },
    build: { outDir: resolve(root, "dist"), emptyOutDir: true },
  });
}
