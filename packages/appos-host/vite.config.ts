// Builds dist/: appos-host imports appOS's own src/lib (bundle verification,
// identity, packing), so the published package carries a bundle of it and
// installs from git on its own (`pnpm add "github:…#<sha>&path:packages/appos-host"`).
// `pnpm host:build` rebuilds it; dist/ is committed, and a test checks it is current.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  logLevel: "warn",
  publicDir: false,
  // Production JSX even under NODE_ENV=test (the dist test builds it too).
  oxc: { jsx: { runtime: "automatic", development: false } },
  build: {
    outDir: here("./dist"),
    emptyOutDir: true,
    minify: false,
    target: "es2022",
    lib: {
      entry: {
        index: here("./src/index.ts"),
        server: here("./src/server.ts"),
        pack: here("./src/pack.ts"),
        // The Next.js adapter (Node) and the files it bundles into apps (browser).
        next: here("./src/next/adapter.ts"),
        "next-runtime": here("./src/next/runtime.ts"),
        "next-page": here("./src/next/page.ts"),
        "next-server": here("./src/next/server.ts"),
      },
      formats: ["es"],
    },
    rolldownOptions: {
      external: [/^node:/, /^react(\/|$)/, "wbn", "esbuild"],
      output: { chunkFileNames: "chunks/[name].js" },
    },
  },
});
