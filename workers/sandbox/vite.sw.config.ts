import { reads } from "../../scripts/build/reads.ts";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { BOOT_HASH_PATH, RESERVED_PREFIX, SW_PATH } from "./src/config.ts";

// The service worker ships as one classic (non-module) script so it works in
// every browser that supports service workers.
const root = import.meta.dirname;

/**
 * Bakes the SHA-256 of each file the boot cache may serve (boot.html and /__alto/fonts/) and of the "no app here" page
 * (index.html and its scripts under /__alto/assets/, which a companion origin keeps), as the main sandbox build left
 * them in the output folder, into the worker as __ALTO_BOOT_DIGESTS__: it serves a cached copy
 * only if it still matches (serveBootFile). Run after `vite build -c workers/sandbox/vite.config.ts`.
 */
function bootDigests(): Plugin {
  let outDir = "";
  const digests = () => {
    const out: Record<string, string> = {};
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else out[`/${relative(outDir, path).split("\\").join("/")}`] = createHash("sha256").update(readFileSync(path)).digest("hex");
      }
    };
    walk(join(outDir, RESERVED_PREFIX.slice(1, -1)));
    // The "no app here" page: a companion origin's service worker keeps it for offline opens (companionPage).
    out["/index.html"] = createHash("sha256").update(readFileSync(join(outDir, "index.html"))).digest("hex");
    delete out[SW_PATH];
    delete out[BOOT_HASH_PATH];
    return out;
  };
  return {
    name: "alto-boot-digests",
    configResolved: (config) => void (outDir = config.build.outDir),
    transform(code, id) {
      if (!id.endsWith("/sandbox/src/sw/boot-cache.ts")) return undefined;
      const fallback = 'typeof __ALTO_BOOT_DIGESTS__ === "undefined" ? {} : __ALTO_BOOT_DIGESTS__';
      if (!code.includes(fallback)) throw new Error(`workers/sandbox/src/sw/boot-cache.ts no longer reads ${fallback}`);
      return code.replace(fallback, JSON.stringify(digests()));
    },
  };
}

export default defineConfig({
  root,
  plugins: [reads(), bootDigests()],
  build: {
    outDir: resolve(root, "dist"),
    emptyOutDir: false,
    lib: {
      entry: resolve(root, "src/sw.ts"),
      formats: ["iife"],
      name: "altoSandboxSw",
      fileName: () => SW_PATH.slice(1),
    },
  },
});
