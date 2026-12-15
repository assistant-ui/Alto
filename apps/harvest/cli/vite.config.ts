// The harvest CLI as one file, dist/harvest.mjs, with the appOS CLI's sign-in and MCP client in it, so it installs
// on its own (`pnpm exec vite build -c apps/harvest/cli/vite.config.ts`, harvest.ts says how). Node's own modules stay imports.
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  logLevel: "warn",
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "harvest.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rolldownOptions: { output: { entryFileNames: "harvest.mjs", format: "es" } },
  },
});
