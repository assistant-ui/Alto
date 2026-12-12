import { resolve } from "node:path";
import { build, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { startupAssets } from "../../packages/appos-client/src/startup.ts";
import { reactRuntime } from "../../scripts/react-runtime.ts";

const root = import.meta.dirname;
// APPOS_DRAW_OUT: another folder than dist/, for a test's own build.
const outDir = process.env.APPOS_DRAW_OUT || resolve(root, "dist");

/**
 * Builds the backend (backend/index.ts) into dist/backend.js after the UI:
 * one ES module with its dependencies inside, which is what an appOS cloud
 * backend must be. Only cloudflare:* and node:* imports stay external.
 */
function backend(): Plugin {
  return {
    name: "appos-draw-backend",
    apply: "build",
    async closeBundle() {
      await build({
        configFile: false,
        logLevel: "warn",
        root,
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        build: {
          outDir,
          emptyOutDir: false,
          target: "es2022",
          minify: true,
          copyPublicDir: false,
          lib: { entry: resolve(root, "backend/index.ts"), formats: ["es"], fileName: () => "backend.js" },
          rollupOptions: { external: [/^cloudflare:/, /^node:/] },
        },
      });
    },
  };
}

export default defineConfig({
  root,
  base: "/",
  plugins: [react(), reactRuntime(), backend(), startupAssets()],
  build: { outDir, emptyOutDir: true },
});
