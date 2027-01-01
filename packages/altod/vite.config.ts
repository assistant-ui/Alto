// Builds dist/ (`pnpm altod:build`) for the altod package: the command and createAltod, with the host kit and the shared
// code they import from this repository inside. In the checkout altod runs from src/ as it is.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  logLevel: "warn",
  publicDir: false,
  build: {
    ssr: true,
    outDir: here("./dist"),
    emptyOutDir: true,
    minify: false,
    target: "node24",
    rolldownOptions: {
      input: { index: here("./src/index.ts"), cli: here("./src/cli.ts") },
      external: [/^@assistant-ui\/pinboard(\/|$)/, /^hono(\/|$)/],
      // All in one folder: commands.ts names cli.js by where it runs itself.
      output: { format: "es", entryFileNames: "[name].js", chunkFileNames: "[name].js" },
    },
  },
  ssr: { noExternal: true, target: "node" },
});
