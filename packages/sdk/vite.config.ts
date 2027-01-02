// Builds dist/ (`pnpm client:build`) for @alto-os/sdk: the SDK an app imports (and its ./statewire), and the build tools that make it
// a bundle (alto() for Vite, the Next.js adapter, pack()), which import Alto's own packages/app-bundle/src (packing, the manifest), so
// the published package carries a bundle of it. In this repo apps import the source (package.json `exports`); the
// published exports are publishConfig's. dist/ is a build output: npm Publish builds it before it packs, and the Alto
// CLI builds it before a Next.js build.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  logLevel: "warn",
  publicDir: false,
  // For our own apps alone, one by one (the two lists in apps/static-app.vite.ts).
  define: { __ALTO_SOCKETS_ONLY__: '""' },
  build: {
    outDir: here("./dist"),
    emptyOutDir: true,
    minify: false,
    target: "es2022",
    lib: {
      entry: {
        index: here("./src/index.ts"),
        pack: here("./src/pack.ts"),
        // Statewire for Alto apps: statewireFile for the backend, cloudTransport for the page. statewire is a peer.
        statewire: here("./src/statewire.ts"),
        // Its MCP events, which need @modelcontextprotocol/server: apart, so that only an app with agent tools does.
        "statewire-mcp": here("./src/statewire-mcp.ts"),
        // The alto-sdk bin (Node).
        "alto-sdk": here("./src/cli.ts"),
        // The Vite plugin (Node), which packs a `vite build`'s output with pack().
        vite: here("./src/vite.ts"),
        // The Next.js adapter (Node) and the files it bundles into apps (browser).
        next: here("./src/next/adapter.ts"),
        "next-runtime": here("./src/next/runtime.ts"),
        "next-page": here("./src/next/page.ts"),
        "next-server": here("./src/next/server.ts"),
        "next-cache": here("./src/next/cache.ts"),
        "next-headers": here("./src/next/headers.ts"),
      },
      formats: ["es"],
    },
    rolldownOptions: {
      external: [/^node:/, /^vite(\/|$)/, /^statewire(\/|$)/, "wbn", "esbuild-wasm"],
      output: { chunkFileNames: "chunks/[name].js" },
    },
  },
});
