import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { build, defineConfig, type Connect, type Plugin } from "vite";
import { apposUiFonts } from "appos-ui/vite";
import { handleApi } from "./api.ts";

// The sandbox origin. In dev it is served by `vite preview` on port 10032,
// a stand-in for `<app-key>.<sandbox-domain>`. `<key>.localhost:10032`
// gives each app its own origin locally.
const root = import.meta.dirname;

/** Serves the worker's /__appos/ API (workers/sandbox/api.ts) locally too. */
function sandboxApi(): Plugin {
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
    const answer = handleApi(request);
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
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}

/**
 * Builds `__appos/boot.html` as its own single-entry bundle with its module script
 * inlined so a cold sandbox origin takes one round trip instead of two, and writes
 * the script's CSP `'sha256-...'` hash to `__appos/boot-hash.txt` for `worker.ts`.
 */
function inlineBootPage(): Plugin {
  let outDir = "";
  return {
    name: "appos-sandbox-inline-boot",
    apply: "build",
    configResolved: (config) => void (outDir = config.build.outDir),
    async closeBundle() {
      await build({
        configFile: false,
        root,
        logLevel: "warn",
        plugins: [
          {
            name: "appos-sandbox-inline-boot-script",
            enforce: "post",
            generateBundle(_, bundle) {
              const page = bundle["__appos/boot.html"];
              if (!page || page.type !== "asset" || typeof page.source !== "string") {
                throw new Error("Expected __appos/boot.html in boot build.");
              }
              let hash: string | undefined;
              page.source = page.source.replace(
                /<script\b([^>]*\btype="module"[^>]*)\bsrc="\/([^"]+)"([^>]*)><\/script>/g,
                (tag, _before, assetPath: string) => {
                  const chunk = bundle[assetPath];
                  if (!chunk || chunk.type !== "chunk") return tag;
                  if (chunk.imports.length > 0 || chunk.dynamicImports.length > 0) {
                    throw new Error(`Cannot inline ${assetPath} into __appos/boot.html: it imports other chunks (${[...chunk.imports, ...chunk.dynamicImports].join(", ")}).`);
                  }
                  const code = chunk.code.replace(/<\/(script)/gi, "<\\/$1");
                  hash = `'sha256-${createHash("sha256").update(code, "utf8").digest("base64")}'`;
                  delete bundle[assetPath];
                  return `<script type="module">${code}</script>`;
                },
              );
              if (!hash) throw new Error("Could not find module script to inline in __appos/boot.html.");
              this.emitFile({ type: "asset", fileName: "__appos/boot-hash.txt", source: hash });
            },
          },
        ],
        build: {
          outDir,
          emptyOutDir: false,
          modulePreload: false,
          rolldownOptions: {
            input: { boot: resolve(root, "__appos/boot.html") },
            output: {
              entryFileNames: "__appos/assets/[name]-[hash].js",
              chunkFileNames: "__appos/assets/[name]-[hash].js",
              assetFileNames: "__appos/assets/[name]-[hash][extname]",
            },
          },
        },
      });
    },
  };
}

export default defineConfig({
  root,
  // appos-ui's fonts at /__appos/fonts/ on every app's origin (packages/appos-ui/vite.js).
  plugins: [sandboxApi(), apposUiFonts(), inlineBootPage()],
  // Unknown paths get index.html, the "no app here" page, which tells
  // appOS to boot the app when the service worker has nothing to serve.
  appType: "spa",
  build: {
    outDir: resolve(root, "dist"),
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        index: resolve(root, "index.html"),
        // appOS's auth proxy, served on its own origin only (worker.ts, src/config.ts AUTH_LABEL).
        auth: resolve(root, "__appos/auth.html"),
        // A copy's old origin handing its data to the new one (src/move.ts, src/config.ts MOVE_PATH).
        move: resolve(root, "__appos/move.html"),
        // Erasing a copy without its boot page (src/erase-page.ts, src/config.ts ERASE_PATH).
        erase: resolve(root, "__appos/erase.html"),
      },
      output: {
        entryFileNames: "__appos/assets/[name]-[hash].js",
        chunkFileNames: "__appos/assets/[name]-[hash].js",
        assetFileNames: "__appos/assets/[name]-[hash][extname]",
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 10032,
    strictPort: true,
    allowedHosts: [".localhost"],
    // sw.js lives under /__appos/ but controls the whole origin.
    headers: { "Service-Worker-Allowed": "/" },
  },
});
