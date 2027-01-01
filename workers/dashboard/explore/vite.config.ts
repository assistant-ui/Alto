// Alto's landing page: Explore, the privacy policy and the terms for whoever may not have the shell, where they are
// pages of its own (the Worker's shellFile). Its own build, at /explore/ in
// the dashboard's dist, so it shares no chunk with the shell, whose files are for members and guests only.
// The root is the dashboard's, so /explore/index.html is the same page under pnpm dev.
import { reads } from "../../../scripts/build/reads.ts";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { join } from "node:path";
import { storeApps } from "./store-apps.ts";
import { docs } from "./guides.ts";
import { legal } from "./legal.ts";
import { mac } from "./mac.ts";
import { scopedCss } from "./scoped-css.ts";
import { fileRetry } from "../../../scripts/build/file-retry.ts";

const root = join(import.meta.dirname, "..");

export default defineConfig({
  root,
  publicDir: false,
  // The landing page reads manifests but never runs a screen.
  define: { __ALTO_APP_SCREENS__: "false" },
  plugins: [reads(), fileRetry(), scopedCss, react(), storeApps(true), docs(), legal(), mac()],
  build: {
    outDir: "dist",
    emptyOutDir: false,
    assetsDir: "explore/assets",
    rollupOptions: {
      // members-only: the refusal page's script (SIGN_IN_SCRIPT); handoff: an installed app's
      // sign-in hand-off pages' (HANDOFF_SCRIPT). Each at a name the worker knows.
      input: { index: join(root, "explore/index.html"), "members-only": join(root, "explore/members-only.ts"), handoff: join(root, "explore/handoff.ts") },
      output: { entryFileNames: (chunk) => (chunk.name === "members-only" || chunk.name === "handoff" ? `explore/${chunk.name}.js` : "explore/assets/[name]-[hash].js") },
    },
  },
});
