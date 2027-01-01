// pnpm host:kit: packages/host-kit/kit.ts as one ES module for Node, every dependency
// inlined (dist-host/alto-host-kit.js); packages/host-kit/build.mjs puts its types
// (packages/host-kit/alto-host-kit.d.ts) beside it.
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    ssr: "packages/host-kit/kit.ts",
    outDir: "dist-host",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    // For who bundles the kit: what of it is in theirs (scripts/build/third-party-notices.ts).
    sourcemap: "hidden",
    // One file a host vendors: the MCP SDK the custom connections' sign-in imports when it runs goes in it too.
    rolldownOptions: { output: { entryFileNames: "alto-host-kit.js", format: "es", codeSplitting: false } },
  },
  ssr: { noExternal: true, target: "node" },
});
