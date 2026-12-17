import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { apposAppIcons } from "../../scripts/app-icons.ts";
import { apposPwa } from "../../scripts/pwa.ts";
import { reactRuntime, reactTemplate } from "../../scripts/react-runtime.ts";
import { apposRelay } from "../../scripts/relay.ts";
import { devBackend, devBackendProxy } from "../../scripts/dev-backend.ts";
import { STARTUP } from "./startup.ts";
import { clientMetadata } from "./client-metadata.ts";
import { BUNDLES_ORIGIN } from "./src/lib/bundle-url.ts";
import { storeApps } from "./explore/store-apps.ts";
import { docs } from "./explore/guides.ts";

export default defineConfig({
  // index.html, public/ and dist/ are this folder's; run from the repo root (pnpm dev, pnpm dashboard:build).
  root: import.meta.dirname,
  define: {
    "import.meta.env.APPOS_BUNDLES_ORIGIN": JSON.stringify(BUNDLES_ORIGIN),
    "import.meta.env.APPOS_STARTUP": JSON.stringify(STARTUP),
  },
  plugins: [
    react(),
    reactRuntime(),
    apposRelay(),
    // Sign-in and the cloud: the dashboard Worker and the cloud under wrangler dev (scripts/dev-backend.ts).
    devBackend(),
    apposPwa(),
    apposAppIcons(),
    reactTemplate(),
    // This shell's client metadata (client-metadata.ts), as the worker serves it, for a local host.
    {
      name: "oauth-client-metadata",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== "/oauth-client.json") return next();
          const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
          const origin = `${proto}://${req.headers.host ?? "localhost:10031"}`;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(clientMetadata(origin)));
        });
      },
    },
    // The landing page at /explore, as the worker serves it (worker.ts shellFile): explore/index.html, not the shell.
    // Its list of the store's apps is a module made from the catalog (explore/store-apps.ts).
    storeApps(),
    docs(),
    {
      name: "appos-explore",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url?.split("?")[0] === "/explore") req.url = "/explore/index.html";
          next();
        });
      },
    },
    // The deployed commit, for error reports (src/lib/error-filing.ts): in index.html, so no hashed chunk changes with it.
    {
      name: "appos-build",
      transformIndexHtml: () => [{ tag: "meta", attrs: { name: "appos-build", content: (process.env.APPOS_DEPLOY_SHA ?? "dev").slice(0, 12) }, injectTo: "head" }],
    },
  ],
  server: {
    host: "0.0.0.0",
    port: 10031,
    strictPort: true,
    allowedHosts: ["mac-mini.taile68139.ts.net"],
    proxy: devBackendProxy,
    fs: {
      // Vite's defaults, plus the relay token.
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", ".appos-token", "**/.appos-token"],
    },
  },
});
