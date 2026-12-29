// The viewer, built to viewer/dist, which the host serves at / (pnpm -C packages/trajectory-tail viewer:build;
// trajectory-tail watch builds it when dist is missing).
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  logLevel: "warn",
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
});
