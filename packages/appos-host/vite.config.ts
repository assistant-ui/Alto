// Builds dist/ (`pnpm host:build`): @assistant-ui/appos-host imports appOS's
// own src/lib (bundle verification, identity), so the published package
// carries a bundle of it. dist/ is a build output: npm Publish builds it
// before it packs.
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
      },
      formats: ["es"],
    },
    rolldownOptions: {
      external: [/^node:/, /^react(\/|$)/, "wbn"],
      output: { chunkFileNames: "chunks/[name].js" },
    },
  },
});
