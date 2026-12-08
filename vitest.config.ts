import { defineConfig } from "vitest/config";
import { backendReactShim } from "./apps/static-app.vite.ts";
import { GIT_CONFIG_ENV } from "./tests/git.ts";

// The tests import Harvest's and Blueprints' backends from their src/: "react" there is tap's react-shim, as in
// their build.
export default defineConfig({
  plugins: [backendReactShim()],
  test: {
    include: ["tests/unit/**/*.test.{ts,tsx}"],
    environment: "node",
    // The VS Code app's runner imports Tailwind's stylesheets with ?raw, which reads as "" for CSS vitest doesn't process.
    css: { include: [/\/tailwindcss\/[^/]+\.css/] },
    env: GIT_CONFIG_ENV,
  },
});
