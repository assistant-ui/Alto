import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";

/**
 * The tests import Harvest's and Blueprints' backends from their src/, whose build (aui-build, apps/static-app.vite.ts)
 * reads "react" as tap's react-shim, so a hook inside a tap resource runs as tap's. This does the same for those src/
 * folders alone, as a resolver rather than an alias: the shim itself imports react.
 */
function harvestReactShim(): Plugin {
  const srcs = ["apps/harvest/backend/src", "apps/blueprints/backend/src"].map((p) => resolve(import.meta.dirname, p));
  return {
    name: "harvest-react-shim",
    enforce: "pre",
    resolveId(source, importer, options) {
      if (source !== "react" || !srcs.some((src) => importer?.startsWith(`${src}/`))) return null;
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
