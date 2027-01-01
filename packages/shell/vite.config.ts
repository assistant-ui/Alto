// Builds dist/ (`pnpm shell:build`): @alto-os/shell imports Alto's
// own packages/app-bundle/src (bundle verification, identity), so the published package
// carries a bundle of it. dist/ is a build output: npm Publish builds it
// before it packs.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  logLevel: "warn",
  publicDir: false,
  // Production JSX whatever NODE_ENV is.
  oxc: { jsx: { runtime: "automatic", development: false } },
  build: {
    outDir: here("./dist"),
    emptyOutDir: true,
    minify: false,
    target: "es2022",
    lib: {
      entry: {
        index: here("./src/index.ts"),
        // loadApp: the loader alone, for a page that is an app's whole shell (it answers the app itself).
        loader: here("./src/loader.ts"),
        // <AltoApp>: React stays out of index's modules, so a site without React can use embedApp.
        react: here("./src/react.ts"),
        // A shell of its own that shows one app's page, or its screen for an entry, inside another app. Apart, so only a page with screens loads them.
        embeds: here("./src/embeds.ts"),
        screens: here("./src/screens.ts"),
        server: here("./src/server.ts"),
      },
      formats: ["es"],
    },
    rolldownOptions: {
      external: [/^react(\/|$)/],
      output: { chunkFileNames: "chunks/[name].js" },
    },
  },
});
