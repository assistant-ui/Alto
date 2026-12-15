// The Bakeoff runner as one file, dist/bakeoff-runner.mjs, with the appOS CLI's sign-in and MCP client in it and the
// sandbox (Dockerfile, firewall.sh, sandbox.sh, craft.sh and the scripts it runs in containers) as text, so it runs on
// its own (`pnpm exec vite build -c apps/bakeoff/runner/vite.config.ts`; bin.ts and runner.ts say how). Node's own modules stay imports.
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  logLevel: "warn",
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "bin.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rolldownOptions: { output: { entryFileNames: "bakeoff-runner.mjs", format: "es" } },
  },
});
