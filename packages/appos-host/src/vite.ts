// appos-host/vite: a Vite plugin that packs the app `vite build` writes into an
// unsigned .wbn, for a site to embed (as pack() does; an unsigned bundle's
// identity is its URL, so the site serves it itself). Node only.
//
//   import { appos } from "@assistant-ui/appos/vite";
//   export default defineConfig({ plugins: [react(), appos({ out: "../public/apps/assistant.wbn" })] });
//
// `vite build` then writes its output folder as usual and packs it. `vite`
// (dev) is untouched. Imports carry .ts so Node can run this file with type
// stripping.
import { relative, resolve } from "node:path";
import type { Plugin } from "vite";
import { pack } from "./pack.ts";

export interface AppOSPluginOptions {
  /**
   * Where to write the .wbn, relative to the Vite root (default "app.wbn"). "[hash]" in the name becomes the first
   * 12 hex digits of its SHA-256.
   */
  out?: string;
}

/** Packs `build.outDir` into `out` once `vite build` has written it. */
export function appos({ out = "app.wbn" }: AppOSPluginOptions = {}): Plugin {
  // Set once the build wrote its output. closeBundle also runs after a failed build, without the error (Vite 8), and
  // packing there would hide the build's own error behind a missing folder.
  let written = false;
  return {
    name: "appos",
    apply: "build",
    // The bundle is the app's page and what it loads: a server-side (SSR) build of the same config isn't packed.
    applyToEnvironment: (environment) => environment.config.consumer === "client",
    buildStart() {
      written = false;
    },
    writeBundle() {
      written = true;
    },
    async closeBundle() {
      if (!written) return;
      const { config } = this.environment;
      const outDir = resolve(config.root, config.build.outDir);
      const r = await pack({ dir: outDir, out: resolve(config.root, out) });
      config.logger.info(`appos: packed ${relative(config.root, outDir) || "."} into ${relative(config.root, r.out)} (${r.files} files, ${Math.round(r.size / 1024)} KB)`);
    },
  };
}
