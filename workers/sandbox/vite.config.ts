import { reads } from "../../scripts/build/reads.ts";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { build, defineConfig, type Connect, type Plugin } from "vite";
import { altoUiFonts } from "alto-ui/vite";
import { handleApi } from "./api.ts";
import { ASSETS_PREFIX, BOOT_HASH_PATH, BOOT_PATH, CARRY_PATH, ERASE_PATH, sealedHost } from "./src/config.ts";
import { fromFirefoxWorker } from "./src/downloads.ts";
import { seal } from "./src/sealed.ts";

// The sandbox origin. In dev it is served by `vite preview` on port 10032,
// a stand-in for `<app-key>.<sandbox-domain>`. `<key>.localhost:10032`
// gives each app its own origin locally.
const root = import.meta.dirname;
const bootFile = BOOT_PATH.slice(1);
const asset = `${ASSETS_PREFIX.slice(1)}[name]-[hash]`;
const assetNames = () => ({
  entryFileNames: `${asset}.js`,
  chunkFileNames: `${asset}.js`,
  assetFileNames: `${asset}[extname]`,
});

/** Serves the worker's /__alto/ API (workers/sandbox/api.ts) locally too. */
function sandboxApi(): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const request = new Request(new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`), {
      method: req.method,
      headers: Object.fromEntries(
        (["origin", "sec-fetch-site", "sec-fetch-mode", "accept", "service-worker"] as const).flatMap((h) => {
          const v = req.headers[h];
          return typeof v === "string" ? [[h, v]] : [];
        }),
      ),
    });
    const answer = handleApi(request);
    if (!answer) {
      // As worker.ts does: Vite sends the page with a 200, or a 304.
      if (fromFirefoxWorker(request, new URL(request.url).pathname)) {
        delete req.headers["if-none-match"];
        const writeHead = res.writeHead.bind(res) as (status: number, ...rest: unknown[]) => typeof res;
        res.writeHead = (status: number, ...rest: unknown[]) => writeHead(status === 200 ? 404 : status, ...rest);
      }
      return next();
    }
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
    name: "alto-sandbox-api",
    configurePreviewServer: (server) => {
      // As worker.ts does for a sealed copy's address, on every answer.
      server.middlewares.use((req, res, next) => {
        if (sealedHost((req.headers.host ?? "").split(":")[0])) for (const [name, value] of seal(new Headers(), true)) res.setHeader(name, value);
        next();
      });
      server.middlewares.use(middleware);
    },
  };
}

/**
 * Builds `__alto/boot.html` as its own single-entry bundle with its module script
 * inlined so a cold sandbox origin takes one round trip instead of two, and writes
 * the script's CSP `'sha256-...'` hash to `__alto/boot-hash.txt` for `worker.ts`.
 */
function inlineBootPage(): Plugin {
  let outDir = "";
  return {
    name: "alto-sandbox-inline-boot",
    apply: "build",
    configResolved: (config) => void (outDir = config.build.outDir),
    async closeBundle() {
      await build({
        configFile: false,
        root,
        logLevel: "warn",
        plugins: [
          reads(),
          {
            name: "alto-sandbox-inline-boot-script",
            enforce: "post",
            generateBundle(_, bundle) {
              const page = bundle[bootFile];
              if (!page || page.type !== "asset" || typeof page.source !== "string") {
                throw new Error(`Expected ${bootFile} in boot build.`);
              }
              let hash: string | undefined;
              page.source = page.source.replace(
                /<script\b([^>]*\btype="module"[^>]*)\bsrc="\/([^"]+)"([^>]*)><\/script>/g,
                (tag, _before, assetPath: string) => {
                  const chunk = bundle[assetPath];
                  if (!chunk || chunk.type !== "chunk") return tag;
                  if (chunk.imports.length > 0 || chunk.dynamicImports.length > 0) {
                    throw new Error(`Cannot inline ${assetPath} into ${bootFile}: it imports other chunks (${[...chunk.imports, ...chunk.dynamicImports].join(", ")}).`);
                  }
                  const code = chunk.code.replace(/<\/(script)/gi, "<\\/$1");
                  hash = `'sha256-${createHash("sha256").update(code, "utf8").digest("base64")}'`;
                  delete bundle[assetPath];
                  return `<script type="module">${code}</script>`;
                },
              );
              if (!hash) throw new Error(`Could not find module script to inline in ${bootFile}.`);
              this.emitFile({ type: "asset", fileName: BOOT_HASH_PATH.slice(1), source: hash });
            },
          },
        ],
        build: {
          outDir,
          emptyOutDir: false,
          modulePreload: false,
          rolldownOptions: {
            input: { boot: resolve(root, bootFile) },
            output: assetNames(),
          },
        },
      });
    },
  };
}

export default defineConfig({
  root,
  // alto-ui's fonts at /__alto/fonts/ on every app's origin (packages/ui/vite.js).
  plugins: [reads(), sandboxApi(), altoUiFonts(), inlineBootPage()],
  // Unknown paths get index.html, the "no app here" page, which tells
  // Alto to boot the app when the service worker has nothing to serve.
  appType: "spa",
  build: {
    outDir: resolve(root, "dist"),
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        index: resolve(root, "index.html"),
        // A copy on an app's old DID's origin handing its data to the new DID's copy (src/carry.ts, src/config.ts CARRY_PATH).
        carry: resolve(root, CARRY_PATH.slice(1)),
        // Erasing a copy without its boot page (src/erase-page.ts, src/config.ts ERASE_PATH).
        erase: resolve(root, ERASE_PATH.slice(1)),
      },
      output: assetNames(),
    },
  },
  preview: {
    // This machine only. ALTO_DEV_HOST=0.0.0.0 opens it to the network it is on.
    host: process.env.ALTO_DEV_HOST ?? "127.0.0.1",
    port: 10032,
    strictPort: true,
    allowedHosts: [".localhost"],
    // sw.js lives under /__alto/ but controls the whole origin.
    headers: { "Service-Worker-Allowed": "/" },
  },
});
