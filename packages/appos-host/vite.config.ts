// Builds dist/ (`pnpm host:build`): appos-host imports appOS's own src/lib
// (bundle verification, identity, packing), so the published package carries
// a bundle of it. dist/ is a build output: npm Publish builds it before it
// packs, and the appOS CLI builds it before a Next.js build.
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
        // <AppOSApp>: React stays out of index's modules, so a site without React can use embedApp.
        react: here("./src/react.ts"),
        server: here("./src/server.ts"),
        pack: here("./src/pack.ts"),
        // The Vite plugin (Node), which packs a `vite build`'s output with pack().
        vite: here("./src/vite.ts"),
        // The Next.js adapter (Node) and the files it bundles into apps (browser).
        next: here("./src/next/adapter.ts"),
        "next-runtime": here("./src/next/runtime.ts"),
        "next-page": here("./src/next/page.ts"),
        "next-server": here("./src/next/server.ts"),
      },
      formats: ["es"],
    },
    rolldownOptions: {
      external: [/^node:/, /^react(\/|$)/, /^vite(\/|$)/, "wbn", "esbuild"],
      output: { chunkFileNames: "chunks/[name].js" },
    },
  },
});
