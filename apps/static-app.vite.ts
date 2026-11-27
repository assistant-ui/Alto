// The Vite config the store apps share (apps/codestorage, apps/files,
// apps/harvest, apps/lightbox, apps/markdown): a static bundle whose manifest.webmanifest
// is the app's manifest.json with the version, build, feed and DID that
// scripts/app-publish.mjs (or a test) sets in APPOS_<APP>_VERSION, _BUILD,
// _UPDATE and _DID (and _OUT, another folder than dist/ for a test's own
// build). `backend`: an entry built after the UI into dist/backend.js,
// one ES module with its dependencies inside, as an appOS LiveWorker module must
// be (only cloudflare:* and node:* imports stay out).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build, defineConfig, type Plugin } from "vite";

export function staticApp(root: string, name: string, port: number, { backend }: { backend?: string } = {}) {
  const env = (key: string) => process.env[`APPOS_${name.toUpperCase()}_${key}`];
  const outDir = env("OUT") || resolve(root, "dist");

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

  function backendModule(entry: string): Plugin {
    return {
      name: `${name}-backend`,
      apply: "build",
      async closeBundle() {
        await build({
          configFile: false,
          logLevel: "warn",
          root,
          define: { "process.env.NODE_ENV": JSON.stringify("production") },
          build: {
            outDir,
            emptyOutDir: false,
            target: "es2022",
            minify: true,
            copyPublicDir: false,
            lib: { entry: resolve(root, entry), formats: ["es"], fileName: () => "backend.js" },
            rollupOptions: { external: [/^cloudflare:/, /^node:/] },
          },
        });
      },
    };
  }

  return defineConfig({
    root,
    base: "/",
    plugins: [manifest(), ...(backend ? [backendModule(backend)] : [])],
    server: { port, strictPort: true, host: "127.0.0.1" },
    build: { outDir, emptyOutDir: true },
  });
}
