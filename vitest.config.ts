import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { tapReactShim } from "./apps/static-app.vite.ts";

export default defineConfig({
  // Harvest's backend reads "react" as tap's react-shim, as its build does.
  plugins: [tapReactShim(resolve(import.meta.dirname, "apps/harvest"))],
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
});
