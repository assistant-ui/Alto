import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Connect, type Plugin } from "vite";
import { handleApi } from "./api.ts";
import { devUpdateOrigins } from "../src/lib/swbn/updates.ts";

// The sandbox origin. In dev it is served by `vite preview` on port 10032,
// a stand-in for `<app-key>.<sandbox-domain>`. `<key>.localhost:10032`
// gives each app its own origin locally.
const root = import.meta.dirname;

export const sandboxServer = {
  host: "0.0.0.0",
  port: 10032,
  strictPort: true,
  allowedHosts: ["mac-mini.taile68139.ts.net", ".localhost"],
  // sw.js lives under /__appos/ but controls the whole origin.
  headers: { "Service-Worker-Allowed": "/" },
};

/**
 * Serves the worker's /__appos/dns, /__appos/did and /__appos/fetch-update
 * locally too. Locally, fetch-update also reaches the dev feeds in
 * VITE_APPOS_DEV_UPDATE_ORIGINS (the deployed worker never does).
 */
function sandboxApi(): Plugin {
  const devOrigins = devUpdateOrigins(process.env.VITE_APPOS_DEV_UPDATE_ORIGINS);
  // Local test servers apps from a URL may come from (tests/e2e/remote.spec.ts).
  const devRemoteOrigins = devUpdateOrigins(process.env.VITE_APPOS_DEV_REMOTE_ORIGINS ?? "");
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const request = new Request(new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`), {
      method: req.method,
      headers: Object.fromEntries(
        (["origin", "sec-fetch-site", "accept"] as const).flatMap((h) => {
          const v = req.headers[h];
          return typeof v === "string" ? [[h, v]] : [];
        }),
      ),
    });
    const answer = handleApi(request, undefined, { devUpdateOrigins: devOrigins, devRemoteOrigins });
    if (!answer) return next();
    answer.then(
      async (r) => {
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(Buffer.from(await r.arrayBuffer()));
      },
      (e) => {
        res.writeHead(500);
        res.end(String(e));
      },
    );
  };
  return {
    name: "appos-sandbox-api",
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}

/**
 * appos-ui's fonts at /__appos/fonts/ on every app's origin. appos-ui bundles Geist's Latin files into each app and
 * loads the other scripts from here only when a page shows them (packages/appos-ui/src/fonts.css), so no app carries
 * them.
 */
function apposUiFonts(): Plugin {
  const dir = resolve(root, "../packages/appos-ui/fonts");
  return {
    name: "appos-ui-fonts",
    generateBundle() {
      for (const name of readdirSync(dir).filter((f) => f.endsWith(".woff2"))) {
        this.emitFile({ type: "asset", fileName: `__appos/fonts/${name}`, source: readFileSync(resolve(dir, name)) });
      }
    },
  };
}

export default defineConfig({
  root,
  plugins: [sandboxApi(), apposUiFonts()],
  // Unknown paths get index.html, the "no app here" page, which tells
  // appOS to boot the app when the service worker has nothing to serve.
  appType: "spa",
  build: {
    outDir: resolve(root, "dist"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(root, "index.html"),
        boot: resolve(root, "__appos/boot.html"),
      },
      output: {
        entryFileNames: "__appos/assets/[name]-[hash].js",
        chunkFileNames: "__appos/assets/[name]-[hash].js",
        assetFileNames: "__appos/assets/[name]-[hash][extname]",
      },
    },
  },
  server: sandboxServer,
  preview: sandboxServer,
});
