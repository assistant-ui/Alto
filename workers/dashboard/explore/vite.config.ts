// appOS's next landing page, at /explore for everyone (workers/dashboard/worker.ts shellFile). Its own build, at
// /explore/ in the dashboard's dist, so it shares no chunk with the shell, whose files are for members only.
// The root is the dashboard's, so explore/index.html is the same page under pnpm dev (../vite.config.ts appos-explore).
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { join } from "node:path";
import { storeApps } from "./store-apps.ts";
import { docs } from "./guides.ts";

const root = join(import.meta.dirname, "..");

export default defineConfig({
  root,
  publicDir: false,
  plugins: [react(), storeApps(), docs()],
  build: { outDir: "dist", emptyOutDir: false, assetsDir: "explore/assets", rollupOptions: { input: join(root, "explore/index.html") } },
});
