// appos-host/vite: a Vite plugin that packs the app `vite build` writes into an
// unsigned .wbn, for a site to embed (as pack() does; an unsigned bundle's
// identity is its URL, so the site serves it itself). Node only.
//
//   import { appos } from "@assistant-ui/appos/vite";
//   export default defineConfig({ plugins: [react(), appos({ out: "../public/apps/assistant.wbn" })] });
//
// `vite build` then writes its output folder as usual and packs it. appOS
// reads an app's manifest only where its index.html links it (<link
// rel="manifest">). A page that links none gets a link: to public/'s
// manifest.webmanifest or manifest.json, else to a manifest.webmanifest the
// build writes and `vite` (dev) serves (default-manifest.ts says what it
// holds). Imports carry .ts so Node can run this file with type stripping.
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
   * Whether to give index.html a web app manifest when it links none (default true). appOS reads only the manifest
   * the page links (<link rel="manifest">). The plugin links public/'s manifest.webmanifest or manifest.json; with
   * neither, `vite build` writes manifest.webmanifest (named for the page's <title>, else package.json's name;
   * start_url "/"), `vite` serves it, and index.html links it. The page's own link always wins. false adds, writes and
   * serves nothing: appOS requires a linked manifest, so the app then links its own.
   */
  manifest?: boolean;
}

/**
 * Packs `build.outDir` into `out` once `vite build` has written it, and links (and, for an app without one, writes) a
 * web app manifest when index.html links none.
 */
export function appos({ out = "app.wbn", manifest: writeManifest = true }: AppOSPluginOptions = {}): Plugin {
  let config: ResolvedConfig;
  // Set once the build wrote its output. closeBundle also runs after a failed build, without the error (Vite 8), and
  // packing there would hide the build's own error behind a missing folder.
  let written = false;
  // The manifest this build writes, when index.html (as the build read it) and public/ have none.
  let generated: string | undefined;
  /**
   * What index.html (`html`) is missing: undefined when it links a manifest (the author's link wins) or with
   * manifest: false; else the link to add, to public/'s manifest.webmanifest or manifest.json, or to `source`, the
   * manifest written for an app without one.
   */
  const manifestFor = (html: string): { href: string; source?: string } | undefined => {
    if (!writeManifest || linksManifest(html)) return undefined;
    const pub = config.publicDir;
    const own = pub ? ["manifest.webmanifest", "manifest.json"].find((f) => existsSync(join(pub, f))) : undefined;
    if (own) return { href: `${config.base}${own}` };
    return { href: `${config.base}manifest.webmanifest`, source: `${JSON.stringify(defaultManifest(config.root, html, "App"), null, 2)}\n` };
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
        if (new URL(req.url ?? "/", "http://localhost").pathname !== `${config.base}manifest.webmanifest`) return next();
        const index = join(config.root, "index.html");
        const source = existsSync(index) ? manifestFor(readFileSync(index, "utf8"))?.source : undefined;
        if (!source) return next();
        res.setHeader("Content-Type", "application/manifest+json");
        res.end(source);
      });
    },
    transformIndexHtml: {
      // "pre" runs as the build reads the page, before generateBundle; later orders run in Vite's own generateBundle.
      order: "pre",
      handler(html, ctx) {
        if (ctx.path !== "/index.html") return;
        const missing = manifestFor(html);
        generated = missing?.source;
        if (!missing) return;
        return [{ tag: "link", attrs: { rel: "manifest", href: missing.href }, injectTo: "head" }];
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
