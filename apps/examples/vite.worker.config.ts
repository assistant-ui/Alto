import { defineConfig } from "vite";

// gallery/worker.ts as one module for Cloudflare Workers, its dependencies bundled in.
export default defineConfig({
  ssr: { target: "webworker", noExternal: true },
  // The Worker serves public/ (the examples' bundles) from dist/, as static assets: none of it goes in its own folder.
  publicDir: false,
  build: { ssr: "gallery/worker.ts", outDir: "dist-worker", emptyOutDir: true },
});
