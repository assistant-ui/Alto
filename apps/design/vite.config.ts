import { resolve } from "node:path";
import { build, mergeConfig, type Plugin } from "vite";
import { staticApp } from "../static-app.vite.ts";

const root = import.meta.dirname;
const runtime: Plugin = {
  name: "design-kit",
  resolveId: (id) => id === "virtual:design-kit" ? "\0" + id : undefined,
  async load(id) {
    if (id !== "\0virtual:design-kit") return;
    const result = await build({
      root, configFile: false, publicDir: false, logLevel: "error",
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": '"production"' },
      build: { write: false, lib: { entry: resolve(root, "src/runtime.ts"), formats: ["es"], fileName: () => "kit.js", cssFileName: "kit" } },
    });
    const files: Record<string, string> = {};
    for (const bundle of Array.isArray(result) ? result : [result]) {
      if (!("output" in bundle)) throw new Error("The design runtime did not build.");
      for (const item of bundle.output) {
        files[item.fileName] = item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : new TextDecoder().decode(item.source);
      }
    }
    if (!files["kit.js"] || !files["kit.css"]) throw new Error("The design runtime is missing its kit.");
    return "export default " + JSON.stringify(files);
  },
};

// Every picture in a design is in its file.
const csp = { "img-src": "'self' data: blob:" };

export default mergeConfig(staticApp(root, 10040, { backend: "backend", csp }), { plugins: [runtime] });
