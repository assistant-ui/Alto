// pnpm host:kit: host/kit.ts as one ES module for Node, every dependency
// inlined (dist-host/appos-host-kit.js); scripts/host-kit.mjs puts its types
// (host/appos-host-kit.d.ts) beside it.
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    ssr: "host/kit.ts",
    outDir: "dist-host",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    sourcemap: false,
    rollupOptions: { output: { entryFileNames: "appos-host-kit.js", format: "es" } },
  },
  ssr: { noExternal: true, target: "node" },
});
