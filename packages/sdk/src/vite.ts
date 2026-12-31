// @alto-os/sdk/vite: a Vite plugin that packs the app `vite build` writes into an
// unsigned .wbn, for a site to embed (as pack() does; an unsigned bundle's
// identity is its URL, so the site serves it itself). Node only.
//
//   import { alto } from "@alto-os/sdk/vite";
//   export default defineConfig({ plugins: [react(), alto({ out: "../public/apps/assistant.wbn" })] });
//
// `vite build` then writes the app into node_modules/.alto/dist/ and packs
// it into build.outDir/app.wbn (dist/app.wbn), so dist/ holds only the
// bundle. Alto finds an app's manifest by its index.html's <link
// rel="manifest">. A page that links none gets a link: to public/'s
// manifest.webmanifest or manifest.json, else to a manifest.webmanifest the
// build writes and `vite` (dev) serves (defaultManifest says what it
// holds). An app with a server names it (`server`), as withAlto finds a
// Next app's route handlers: the build bundles it into _alto/server.js and
// declares it in the manifest. A LiveWorker whose manifest names its source
// (`"alto": { "actors": { "Game": { "main": "backend/index.ts" } } }`) is
// bundled into the app as one module (backend/Game.js), and the manifest names that. The build also lists the Alto APIs the app's
// code calls in the manifest's alto.apis. Imports carry .ts so Node can run this file
// with type stripping.
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";
import { manifestPath } from "../../app-bundle/src/swbn/manifest.ts";
import { isViewRecord, type ViewSchema } from "../../protocol/src/views.ts";
import { ApiUses } from "./build/apis.ts";
import { uncommented } from "./build/apis-gate.ts";
import { bundleBackend } from "./build/backend-build.ts";
import { SERVER_BANNER, SERVER_MAIN, declareServer, defaultManifest, refuseOldKey } from "./build/default-manifest.ts";
import { packApp } from "./build/pack-app.ts";
import { writePageScript } from "./build/page-script.ts";
import { startupInput } from "./build/startup.ts";

/** The page side that runs the server where Alto has no cloud for it: next/page.ts, or the published next-page.js. */
const PAGE_RUNTIME = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./next/page.ts" : "./next-page.js", import.meta.url));

/** Where `vite build` writes the app before it is packed, relative to the Vite root. */
const STAGE = "node_modules/.alto/dist";

/** Whether `path` is strictly inside `dir`. */
const inside = (dir: string, path: string) => {
  const r = relative(dir, path);
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
};

export interface AltoPluginOptions {
  /**
   * Where to write the .wbn, relative to the Vite root (default "app.wbn" in `build.outDir`, so "dist/app.wbn").
   * "[hash]" in the name becomes the first 12 hex digits of its SHA-256. Vite's unpacked build goes to
   * node_modules/.alto/dist/, and `build.outDir` holds only the bundle: a build empties it first, as Vite does, when
   * `out` is inside it and it is inside the root.
   */
  out?: string;
  /**
   * Whether to give index.html a web app manifest when it links none (default true). Alto reads only the manifest
   * the page links (<link rel="manifest">). The plugin links public/'s manifest.webmanifest or manifest.json; with
   * neither, `vite build` writes manifest.webmanifest (named for the page's <title>, else package.json's name;
   * start_url "/"), `vite` serves it, and index.html links it. The page's own link always wins. false adds, writes and
   * serves nothing: Alto requires a linked manifest, so the app then links its own.
   */
  manifest?: boolean;
  /** Experimental. The JSON Schemas for built HTML pages, by exact app path. Written to alto.views. */
  views?: Record<string, ViewSchema>;
  /**
   * The app's server, as withAlto makes one of a Next app's route handlers. `main`, relative to the Vite root, is a
   * module whose default export is `{ fetch(request, env) }` (a WinterTC module; it may use import.meta.glob and the
   * app's aliases); `routes` are the paths it answers, Next-style ("/api/chat", "/api/items/[id]", "/docs/[...slug]"),
   * 1 to 256. `vite build` bundles it into _alto/server.js, declares it as the manifest's alto.server, and puts a
   * script in every HTML page, including those copied from public/. Inside Alto, requests to those paths go to the Alto
   * cloud. Outside Alto (embedded in a site, or in a tab of its own) the app's page runs the same module, with an
   * empty `env`. Every file of a bundle is public, the server's too: secrets go in `alto secrets`, never in its code.
   */
  server?: { main: string; routes: string[] };
}

/**
 * Builds the app into node_modules/.alto/dist/ and packs it into `out` (in `build.outDir`) once `vite build` has
 * written it, and links (and, for an app without one, writes) a
 * web app manifest when index.html links none.
 */
export function alto({ out, manifest: writeManifest = true, views, server }: AltoPluginOptions = {}): Plugin {
  if (server && (!server.main || !Array.isArray(server.routes) || !server.routes.length)) {
    throw new Error('alto(): server must be { main: "server.ts", routes: ["/api/chat"] }.');
  }
  let config: ResolvedConfig;
  // The app's build.outDir, which holds only the bundle; Vite's own build goes to STAGE.
  let bundleDir = "dist";
  let emptyBundleDir: boolean | null | undefined;
  // Set once the build wrote its output. closeBundle also runs after a failed build, without the error (Vite 8), and
  // packing there would hide the build's own error behind a missing folder.
  let written = false;
  // The manifest this build writes, when index.html (as the build read it) and public/ have none.
  let generated: string | undefined;
  // The Alto APIs the app's modules call, for the manifest's alto.apis.
  let uses: ApiUses | undefined;
  /**
   * What index.html (`html`) is missing: undefined when it links a manifest (the author's link wins) or with
   * manifest: false; else the link to add, to public/'s manifest.webmanifest or manifest.json, or to `source`, the
   * manifest written for an app without one.
   */
  const manifestFor = (html: string): { href: string; source?: string } | undefined => {
    if (!writeManifest || manifestPath(html, "/index.html")) return undefined;
    const pub = config.publicDir;
    const own = pub ? ["manifest.webmanifest", "manifest.json"].find((f) => existsSync(join(pub, f))) : undefined;
    if (own) return { href: `${config.base}${own}` };
    // Named for the <title> the page will have: Vite replaces %ENV_NAME% after this hook reads it.
    const expanded = html.replace(/%(\S+?)%/g, (text, name: string) => (Object.hasOwn(config.env, name) ? String(config.env[name]) : text));
    return { href: `${config.base}manifest.webmanifest`, source: `${JSON.stringify(defaultManifest(config.root, expanded, "App"), null, 2)}\n` };
  };
  return {
    name: "alto",
    // The bundle is the app's page and what it loads: a server-side (SSR) build of the same config isn't packed.
    applyToEnvironment: (environment) => environment.config.consumer === "client",
    configEnvironment(name, env, { command }) {
      if (command !== "build" || name !== "client") return;
      bundleDir = env.build?.outDir ?? "dist";
      emptyBundleDir = env.build?.emptyOutDir;
      return { build: { outDir: STAGE, emptyOutDir: true } };
    },
    configResolved(resolved) {
      config = resolved;
      // A bundle is its app's whole origin: its files sit at the root, so a page built for a subfolder loads nothing.
      if (resolved.command === "build" && !["/", "./", ""].includes(resolved.base)) {
        throw new Error(`alto(): base is ${JSON.stringify(resolved.base)}, but an Alto bundle serves the app from its root. Set base to "/" or "./" (or leave it out).`);
      }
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
      handler(source, ctx) {
        // Without <html> or <head>, Vite inserts its tags before the doctype unless it reads "<!doctype html>".
        const html = source.replace(/^(\s*<!doctype)(html>)/i, "$1 $2");
        // Alto reads the app's manifest from index.html alone.
        if (ctx.path !== "/index.html") return html;
        const missing = manifestFor(html);
        generated = missing?.source;
        if (!missing) return html;
        return {
          html,
          tags: [{ tag: "link", attrs: { rel: "manifest", href: missing.href }, injectTo: "head" }],
        };
      },
    },
    buildStart() {
      written = false;
      generated = undefined;
      uses = new ApiUses(config.root, uncommented);
    },
    // The source as the app wrote it, before other plugins change it.
    transform: {
      order: "pre",
      async handler(code, id) {
        await uses?.scan(code, id);
        return undefined;
      },
    },
    generateBundle(_options, bundle) {
      const input = startupInput(bundle);
      if (input) this.emitFile(input);
      if (generated && !("manifest.webmanifest" in bundle)) this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: generated });
    },
    writeBundle() {
      written = true;
    },
    async closeBundle() {
      if (!written || config.command !== "build") return;
      const { root } = config;
      const outDir = resolve(root, this.environment.config.build.outDir);
      const dir = resolve(root, bundleDir);
      const target = resolve(root, out ?? join(bundleDir, "app.wbn"));
      // As Vite empties build.outDir: only a folder inside the root, and only when the bundle goes there.
      if (inside(dir, target) && inside(root, dir) && emptyBundleDir !== false) rmSync(dir, { recursive: true, force: true });
      if (server) await buildServer(config, server, outDir);
      await buildActors(config, outDir);
      // The APIs the code calls, in the manifest's alto.apis: what it adds, said.
      const manifestFile = linkedManifest(outDir);
      if (views !== undefined) {
        if (!manifestFile) throw new Error("alto(): link a web app manifest from index.html to declare views.");
        const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
        refuseOldKey(manifest, manifestFile);
        const existing = manifest.alto?.views;
        if (!isViewRecord(views) || (existing !== undefined && !isViewRecord(existing))) {
          throw new Error('alto(): give views an object keyed by page path, e.g. "/reply.html".');
        }
        for (const path of Object.keys(views)) {
          if (existing && Object.hasOwn(existing, path)) {
            throw new Error(`alto(): ${manifestFile} already declares ${path}. Declare each view in one place.`);
          }
        }
        manifest.alto = { ...manifest.alto, views: { ...existing, ...views } };
        writeFileSync(manifestFile, JSON.stringify(manifest));
      }
      const said = manifestFile && (await uses?.declare(manifestFile, outDir));
      if (said) config.logger.warn(`alto: ${said}`);
      const r = await packApp({ dir: outDir, out: target }, false).catch((e: Error & { notes?: string[] }) => {
        for (const note of e.notes ?? []) config.logger.warn(`alto: ${note}`);
        throw e;
      });
      for (const note of r.notes) config.logger.warn(`alto: ${note}`);
      config.logger.info(`alto: packed ${relative(root, outDir) || "."} into ${relative(root, r.out)} (${r.files} files, ${Math.round(r.size / 1024)} KB)`);
    },
  };
}

/**
 * Bundles the app's server into `outDir`/_alto/server.js with Vite (the app's aliases and defines, import.meta.glob),
 * one module with nothing to import, and declares it, with its routes, as the manifest's alto.server. Outside Alto the
 * app's page runs that file, and a page has no `process`: the first line makes one there, and leaves the cloud's alone.
 */
async function buildServer(config: ResolvedConfig, server: { main: string; routes: string[] }, outDir: string): Promise<void> {
  const entry = resolve(config.root, server.main);
  if (!existsSync(entry)) throw new Error(`alto(): server.main ${server.main} doesn't exist (it is relative to the Vite root, ${config.root}).`);
  await bundleBackend({
    root: config.root,
    entry,
    outDir,
    fileName: SERVER_MAIN,
    banner: SERVER_BANNER,
    external: [],
    mode: config.mode,
    alias: config.resolve.alias,
    define: config.define,
    minify: config.build.minify,
  });
  const manifestFile = linkedManifest(outDir);
  if (!manifestFile) throw new Error("alto(): an app with a server needs a web app manifest, to declare it in.");
  declareServer(manifestFile, [...server.routes]);
  // Vite copies public/ before packing. Keep any file the app already has at the script's path.
  let script = "_alto/page.js";
  for (let i = 2; existsSync(join(outDir, script)); i++) script = `_alto/page-${i}.js`;
  await writePageScript(outDir, PAGE_RUNTIME, script, /\.html?$/i);
}

/**
 * The app's LiveWorkers whose manifest names their source rather than a built module (alto.actors' `main` is a file
 * under the Vite root, not in the build): each source bundled into `outDir` as one ES module (bundleBackend, as Alto's
 * own apps build theirs), at backend/<the first class that names it>.js, and the built manifest's `main` names that. A
 * file the build already has at that path fails the build rather than being written over. In the app's own code (not a
 * package's) "react" is tap's react-shim when the app has it (statewire's hosts are tap resources).
 */
async function buildActors(config: ResolvedConfig, outDir: string): Promise<void> {
  const manifestFile = linkedManifest(outDir);
  if (!manifestFile) return;
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  refuseOldKey(manifest, manifestFile);
  const actors: Record<string, { main?: unknown }> | undefined = manifest.alto?.actors;
  if (!actors || typeof actors !== "object") return;
  const built = new Map<string, string>();
  for (const [name, actor] of Object.entries(actors)) {
    const main = typeof actor?.main === "string" ? actor.main.replace(/^\/+/, "") : undefined;
    if (!main || existsSync(join(outDir, main))) continue;
    const entry = resolve(config.root, main);
    if (!existsSync(entry) || statSync(entry).isDirectory()) throw new Error(`alto(): alto.actors.${name}.main is ${main}, which is neither in the build nor a file under the Vite root (${config.root}).`);
    let file = built.get(entry);
    if (!file) {
      // Class names are the manifest's keys, so no two sources get one path; the page's own files are checked.
      file = `backend/${name}.js`;
      if (existsSync(join(outDir, file))) throw new Error(`alto(): the build already has ${file}, where alto.actors.${name}'s module would go. Rename that file.`);
      await bundleBackend({ root: config.root, entry, outDir, fileName: file, shimIn: (id) => !/[\\/]node_modules[\\/]/.test(id), mode: config.mode, alias: config.resolve.alias, define: config.define, minify: config.build.minify });
      built.set(entry, file);
    }
    actor.main = file;
  }
  if (built.size) writeFileSync(manifestFile, JSON.stringify(manifest));
}

/** The manifest the built index.html links, in `outDir`; undefined when it links none the build has. */
function linkedManifest(outDir: string): string | undefined {
  const index = join(outDir, "index.html");
  const linked = existsSync(index) ? manifestPath(readFileSync(index, "utf8"), "/index.html") : undefined;
  const file = linked && join(outDir, linked);
  return file && existsSync(file) ? file : undefined;
}
