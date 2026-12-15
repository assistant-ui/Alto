// The tracelake CLI as one file, dist/tracelake.mjs, with the appOS CLI's sign-in and the converters' file roles in
// it, so it runs on its own (`pnpm exec vite build -c apps/tracelake/cli/vite.config.ts`; tracelake.ts says how). Node's own modules stay imports.
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  logLevel: "warn",
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "tracelake.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rolldownOptions: { output: { entryFileNames: "tracelake.mjs", format: "es" } },
  },
});
