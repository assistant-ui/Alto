// Builds dist/alto.js (`pnpm cli-npm:build`), the whole of @alto-os/cli in one file: src/alto.ts with the CLI's own
// signature check and install steps (packages/cli/src/release.ts, install.ts) in it. npm Publish builds it before it packs.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { cliStamp } from "../cli/scripts/stamp.mjs";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const stamp = cliStamp();
if (stamp === undefined) throw new Error("@alto-os/cli is built from a git checkout: its commit's time goes in.");

export default defineConfig({
  define: { __STAMP__: String(stamp) },
  logLevel: "warn",
  publicDir: false,
  build: { ssr: here("./src/alto.ts"), outDir: here("./dist"), emptyOutDir: true, minify: false, target: "node22", rolldownOptions: { output: { entryFileNames: "alto.js" } } },
});
