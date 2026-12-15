// Riff as an appOS app: the store apps' static bundle (apps/static-app.vite.ts), published with
// scripts/app-publish.mjs. Everything runs in the app's frame; AI and transcription come from the shell
// (appos.LanguageModel, appos.voice).
import path from "node:path";
import { mergeConfig } from "vite";
import { staticApp } from "../static-app.vite.ts";

const root = import.meta.dirname;

export default mergeConfig(staticApp(root, 10065, { startup: ["src/App.tsx"], backend: "backend/index.ts" }), {
  resolve: {
    alias: {
      "@": path.resolve(root, "./src"),
      "@shared": path.resolve(root, "./shared"),
    },
  },
});
