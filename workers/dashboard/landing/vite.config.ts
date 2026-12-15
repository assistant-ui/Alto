// appOS's landing page: what someone signed out sees at / (workers/dashboard/worker.ts shellFile). Its own build, at
// /about/ in the dashboard's dist ("about" is a reserved handle, so no file's address is there), so it shares no chunk
// with the shell, whose files are for members only. pnpm dashboard:build runs it after the shell's build.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: import.meta.dirname,
  base: "/about/",
  plugins: [react()],
  build: { outDir: "../dist/about", emptyOutDir: true },
});
