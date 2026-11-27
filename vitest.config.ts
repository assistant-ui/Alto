import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";

/**
 * The tests import Harvest's backend from its src/, whose build (aui-build, apps/static-app.vite.ts) reads "react"
 * as tap's react-shim, so a hook inside a tap resource runs as tap's. This does the same for that src/ alone, as a
 * resolver rather than an alias: the shim itself imports react.
 */
function harvestReactShim(): Plugin {
  const src = resolve(import.meta.dirname, "apps/harvest/backend/src");
  return {
    name: "harvest-react-shim",
    enforce: "pre",
    resolveId(source, importer, options) {
      if (source !== "react" || !importer?.startsWith(`${src}/`)) return null;
      return this.resolve("@assistant-ui/tap/react-shim", importer, { ...options, skipSelf: true });
    },
  };
}

export default defineConfig({
  plugins: [harvestReactShim()],
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
});
