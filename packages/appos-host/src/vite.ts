// appos-host/vite: a Vite plugin that packs the app `vite build` writes into an
// unsigned .wbn, for a site to embed (as pack() does; an unsigned bundle's
// identity is its URL, so the site serves it itself). Node only.
//
//   import { appos } from "@assistant-ui/appos/vite";
//   export default defineConfig({ plugins: [react(), appos({ out: "../public/apps/assistant.wbn" })] });
//
// `vite build` then writes its output folder as usual and packs it. An app
// whose source has no web app manifest (no <link rel="manifest"> in
// index.html, no manifest.webmanifest or manifest.json in public/) gets one:
// the build writes manifest.webmanifest, `vite` (dev) serves it, and
// index.html links it (default-manifest.ts says what it holds). Imports carry
// .ts so Node can run this file with type stripping.
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";
import { defaultManifest, linksManifest } from "./default-manifest.ts";
import { pack } from "./pack.ts";

export interface AppOSPluginOptions {
  /**
   * Where to write the .wbn, relative to the Vite root (default "app.wbn"). "[hash]" in the name becomes the first
   * 12 hex digits of its SHA-256.
   */
  out?: string;
  /**
   * Whether to write a web app manifest for an app whose source has none (default true): when index.html links no
   * manifest and public/ holds no manifest.webmanifest or manifest.json, `vite build` writes manifest.webmanifest
   * (named for the page's <title>, else package.json's name; start_url "/"), `vite` serves it, and index.html links
   * it. An app's own manifest, or its own <link rel="manifest">, always wins. false writes, serves and links nothing:
   * appOS requires a manifest, so the app then brings its own.
   */
  manifest?: boolean;
}

/**
 * Packs `build.outDir` into `out` once `vite build` has written it, and writes a manifest.webmanifest for an app whose
 * source has none.
 */
export function appos({ out = "app.wbn", manifest: writeManifest = true }: AppOSPluginOptions = {}): Plugin {
  let config: ResolvedConfig;
  // Set once the build wrote its output. closeBundle also runs after a failed build, without the error (Vite 8), and
  // packing there would hide the build's own error behind a missing folder.
  let written = false;
  // The manifest this build writes, when index.html (as the build read it) and public/ have none.
  let generated: string | undefined;
  const manifestPath = () => `${config.base}manifest.webmanifest`;
  /** The manifest for an app whose index.html is `html`, or undefined when its source has its own. */
  const manifestFor = (html: string) => {
    const pub = config.publicDir;
    if (!writeManifest || linksManifest(html) || (pub && ["manifest.webmanifest", "manifest.json"].some((f) => existsSync(join(pub, f))))) return undefined;
    return `${JSON.stringify(defaultManifest(config.root, html, "App"), null, 2)}\n`;
  };
  return {
    name: "appos",
    // The bundle is the app's page and what it loads: a server-side (SSR) build of the same config isn't packed.
    applyToEnvironment: (environment) => environment.config.consumer === "client",
    configResolved(resolved) {
      config = resolved;
    },
    configureServer(server) {
      // Read from index.html at each request: the page may not have loaded yet, and its source may have changed.
      server.middlewares.use((req, res, next) => {
        if (new URL(req.url ?? "/", "http://localhost").pathname !== manifestPath()) return next();
        const index = join(config.root, "index.html");
        const manifest = existsSync(index) ? manifestFor(readFileSync(index, "utf8")) : undefined;
        if (!manifest) return next();
        res.setHeader("Content-Type", "application/manifest+json");
        res.end(manifest);
      });
    },
    transformIndexHtml: {
      // "pre" runs as the build reads the page, before generateBundle; later orders run in Vite's own generateBundle.
      order: "pre",
      handler(html, ctx) {
        if (ctx.path !== "/index.html") return;
        generated = manifestFor(html);
        if (!generated) return;
        return [{ tag: "link", attrs: { rel: "manifest", href: manifestPath() }, injectTo: "head" }];
      },
    },
    buildStart() {
      written = false;
      generated = undefined;
    },
    generateBundle(_options, bundle) {
      if (generated && !("manifest.webmanifest" in bundle)) this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: generated });
    },
    writeBundle() {
      written = true;
    },
    async closeBundle() {
      if (!written || config.command !== "build") return;
      const outDir = resolve(config.root, config.build.outDir);
      const r = await pack({ dir: outDir, out: resolve(config.root, out) });
      config.logger.info(`appos: packed ${relative(config.root, outDir) || "."} into ${relative(config.root, r.out)} (${r.files} files, ${Math.round(r.size / 1024)} KB)`);
    },
  };
}
