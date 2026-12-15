// The mint CLI as one file, dist/mint.mjs, with the appOS CLI's sign-in and appOS's packer in it, so it runs on its
// own (`pnpm exec vite build -c apps/mint/cli/vite.config.ts`; mint.ts says how). Node's own modules stay imports.
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  logLevel: "warn",
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "mint.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rolldownOptions: { output: { entryFileNames: "mint.mjs", format: "es" } },
  },
});
