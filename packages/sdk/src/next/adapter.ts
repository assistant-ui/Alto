// @alto-os/sdk/next: a Next.js build adapter (Next 16.2+, `adapterPath`)
// that writes the build as an Alto app folder, `<distDir>/alto/`, next to
// the normal output, and packs it. The app turns it on in next.config:
//
//   import { withAlto } from "@alto-os/sdk/next";
//   export default withAlto({ ...nextConfig }, { out: "dist/app.wbn" });
//
// `next dev` is untouched: the adapter only acts in `next build`. `alto
// pack|sign|push|dev <dir>` set it for one build with NEXT_ADAPTER_PATH, and
// name where the bundle goes with ALTO_OUT, which wins over `out`. Each build
// names the folder it wrote in node_modules/.alto/next.json, for that CLI. Such a
// build is only for Alto, so its distDir is <distDir>/cache/alto/, not the
// app's own: the app's `next build` can run beside it, and `next start` still
// serves the app's own build.
//
// Before landing a warning that recommends a code change, build a throwaway
// app in each mode where it appears and try the change there.
//
// - Prerendered pages, their RSC payloads, prerendered 200 responses from
//   route handlers, static files and static metadata routes become bundle
//   files, and so does public/, as is. With `output: "export"`, what Next
//   wrote to out/ does.
// - Dynamic route handlers are bundled from source into /_alto/server.js, one
//   `export default { fetch }` module, declared as the
//   manifest's alto.server. The Alto cloud runs it as the app's server Worker;
//   the sandbox's service worker sends the page's requests for those routes
//   there, or to the page, which runs it when there is no cloud.
//   What they import from next/server, next/cache and next/headers is Alto's
//   own (server.ts, cache.ts, headers.ts), but for userAgent(), which is
//   Next's. Nothing is cached: a handler runs for every request.
//   next/navigation is Next's own, and works. next/og needs Node, so a handler
//   that imports it stops the build; any other next/* module is Next's own
//   too, untried, and the build names it with its routes.
//   Model strings use the AI SDK's gateway provider, answered by Alto.
//   `"use generative"` modules are compiled for the server with the app's own
//   compiler, the one withAui's loader runs in `next build`.
// - NEXT_PUBLIC_* and next.config's env are inlined where the code reads
//   `process.env.NAME`, as Next inlines them. Server env (what the app's .env
//   files hold, but NEXT_PUBLIC_*, read with Next's own loader) is never
//   inlined in the server module: not under its own name, and not as a
//   next.config env value equal to one of its values, whatever that key's
//   name. The build lists it, for `alto secrets`. Every file of the app is
//   public: the build names each next.config env key, each value
//   compiler.define, compiler.defineServer or webpack()'s EnvironmentPlugin
//   writes into code, and each webpack() DefinePlugin key and NEXT_PUBLIC_*
//   name holding a .env value, whose value is in one, with the files, and each
//   .env name whose value a bundle file but code holds. A .env value is looked
//   for when it could be a secret: 8 characters or more, with a digit or a
//   symbol, and not a bare URL origin.
// - The Alto APIs the app's source calls go in the manifest's alto.apis:
//   the build reads the app's own files, never node_modules.
// - Dynamic pages and the parts of a page that wait for the request
//   (cacheComponents), revalidation, server actions, middleware, next.config's
//   redirects, rewrites and headers, and image optimization have no server
//   here: the build warns about all but the last, and `next/image` is built
//   unoptimized. Alto opens an app at /, so a basePath that leaves no page
//   there stops the build.
// - The folder is then packed into an unsigned .wbn, as alto() packs a Vite
//   build: withAlto's `out`, relative to the project folder ("[hash]" works
//   as in pack()), `dist/app.wbn` by default.
// - The bundling runs on esbuild-wasm, a dependency of @alto-os/sdk:
//   esbuild's WebAssembly build, which has no install script to approve.
import { build, formatMessages, transform } from "esbuild-wasm";
import type { BuildFailure, Loader, Message, Plugin } from "esbuild-wasm";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { linkManifest, manifestPath } from "../../../app-bundle/src/swbn/boot-manifest.ts";
import { ApiUses, scriptLanguage, type Uncommented } from "../build/apis.ts";
import { SERVER_BANNER, SERVER_MAIN, declareServer, defaultManifest, unescapeHtml } from "../build/default-manifest.ts";
import { packApp } from "../build/pack-app.ts";
import { writePageScript } from "../build/page-script.ts";
import { definedValues, skippedTransforms, type NextConfig } from "./config.ts";

// The adapter runs from dist/next.js (its runtime files are dist/next-*.js),
// or from src/next/adapter.ts in the Alto repo (Node strips the types).
const fromSource = import.meta.url.endsWith(".ts");
const sdkDir = join(dirname(fileURLToPath(import.meta.url)), fromSource ? "../../" : "../");
const sibling = (name: "runtime" | "page" | "server" | "cache" | "headers") =>
  fileURLToPath(new URL(fromSource ? `./${name}.ts` : `./next-${name}.js`, import.meta.url));

interface Output {
  id: string;
  pathname: string;
  filePath?: string;
  sourcePage?: string;
  parentOutputId?: string;
  /** A prerender's: false when Next builds no other params for its route (dynamicParams = false). */
  parentFallbackMode?: unknown;
  /** `postponedState`: set when Next built the page but for a part that waits for the request (cacheComponents). */
  fallback?: {
    filePath?: string;
    initialStatus?: number;
    initialRevalidate?: number | false;
    postponedState?: string;
  };
}

/** A redirect (it has a `status`), a rewrite or headers for some paths. Next's own redirects have `priority`. */
interface Rule {
  destination?: string;
  status?: number;
  priority?: boolean;
}

interface BuildContext {
  /** Redirects and headers are in `beforeMiddleware`, rewrites in the others. */
  routing: Record<"beforeMiddleware" | "beforeFiles" | "afterFiles" | "fallback", Rule[]>;
  outputs: {
    pages: Output[];
    pagesApi: Output[];
    appPages: Output[];
    appRoutes: Output[];
    prerenders: Output[];
    staticFiles: Output[];
    middleware?: Output;
  };
  projectDir: string;
  distDir: string;
  config: NextConfig;
}

/** Where a built file is served in the bundle. HTML pages become `<path>/index.html`. */
function bundlePath(pathname: string, file: string): string {
  if (!file.endsWith(".html")) return pathname;
  if (pathname === "/") return "/index.html";
  if (pathname === "/_not-found" || pathname === "/404") return "/404.html";
  return `${pathname}/index.html`;
}

function routeSource(projectDir: string, sourcePage: string, extensions: string[]): string | undefined {
  for (const dir of ["app", "src/app"]) {
    for (const ext of extensions) {
      const file = join(projectDir, dir, `${sourcePage}.${ext}`);
      if (existsSync(file)) return file;
    }
  }
  return undefined;
}

/** Files to search for API calls when walking the whole project. */
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const NOT_SOURCE = new Set(["node_modules", "dist", "out", "build", "public"]);
const isSourceFolder = (name: string) => !name.startsWith(".") && !NOT_SOURCE.has(name);
const isSourceFile = (name: string) => SOURCE.test(name) && !name.endsWith(".d.ts");
function sourceFiles(dir: string, skip: string, found: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (found.length >= 20_000) break;
    const path = join(e.parentPath ?? dir, e.name);
    if (e.isDirectory()) {
      if (isSourceFolder(e.name) && path !== skip) sourceFiles(path, skip, found);
    } else if (e.isFile() && isSourceFile(e.name)) found.push(path);
  }
  return found;
}

/** What the route handlers import of Next, by the importing file. */
interface NextUses {
  /** Files that import revalidatePath or revalidateTag. */
  revalidating: Set<string>;
  /** Files that import a next/* module Alto doesn't replace and doesn't know to work, with those modules. */
  other: Map<string, Set<string>>;
}

/** next/* modules that are Next's own in a route handler and work there. */
const WORKS = /^next\/navigation(\.js)?$/;
/** next/og's own module needs Node (node:stream and more), and a build without Node is megabytes of code, WebAssembly and a font. */
const NEEDS_NODE = /^next\/og(\.js)?$/;

/**
 * Resolves next/server, next/cache and next/headers to Alto's modules and
 * server-only to nothing, and notes in `uses` what else of next/* is imported.
 * A module that needs Node becomes an empty one: the build is stopped once the
 * routes that reach it are known (writeApp). userAgent() and
 * userAgentFromString() of next/server are the app's own Next's: their parser
 * is 18 KB, which esbuild leaves out unless one of them is imported or a
 * package require()s next/server.
 */
const nextShims = (uses: NextUses, projectDir: string): Plugin => ({
  name: "alto-next-shims",
  setup(b) {
    const nextDir = dirname(realpathSync(createRequire(join(projectDir, "package.json")).resolve("next/package.json"))) + sep;
    b.onResolve({ filter: /^next\/server(\.js)?$/ }, () => ({
      path: "next/server",
      namespace: "alto-next-server",
    }));
    b.onLoad({ filter: /.*/, namespace: "alto-next-server" }, () => ({
      contents: [
        `export * from ${JSON.stringify(sibling("server"))};`,
        `const next = () => require(${JSON.stringify(join(nextDir, "dist/server/web/spec-extension/user-agent.js"))});`,
        `export const userAgent = (request) => next().userAgent(request);`,
        `export const userAgentFromString = (agent) => next().userAgentFromString(agent);`,
      ].join("\n"),
      resolveDir: projectDir,
    }));
    // Next compiled the parser for Node: it reads __dirname as it loads, which neither a Worker nor a page has.
    b.onLoad({ filter: /[\\/]next[\\/]dist[\\/]compiled[\\/]ua-parser-js[\\/]/ }, ({ path }) => ({ contents: `var __dirname = "/";${readFileSync(path, "utf8")}` }));
    b.onResolve({ filter: /^next\/cache(\.js)?$/ }, async ({ importer }) => {
      const code = await uncommented(readFileSync(importer, "utf8"), importer);
      if (/\brevalidate(Path|Tag)\b/.test(code)) uses.revalidating.add(importer);
      return { path: sibling("cache") };
    });
    b.onResolve({ filter: /^next\/headers(\.js)?$/ }, () => ({ path: sibling("headers") }));
    b.onResolve({ filter: /^next\// }, ({ path, importer }) => {
      // Next's own files import each other by these names too.
      if (WORKS.test(path) || importer.startsWith(nextDir)) return undefined;
      const name = path.replace(/\.js$/, "");
      if (!uses.other.has(importer)) uses.other.set(importer, new Set());
      uses.other.get(importer)!.add(name);
      return NEEDS_NODE.test(path) ? { path: "empty", namespace: "alto-empty" } : undefined;
    });
    b.onResolve({ filter: /^(server-only|client-only)$/ }, () => ({ path: "empty", namespace: "alto-empty" }));
    // CommonJS, so that importing a name from it is no warning.
    b.onLoad({ filter: /.*/, namespace: "alto-empty" }, () => ({ contents: "module.exports = {};", loader: "js" }));
  },
});

/** By esbuild, which writes a module without its comments once it leaves the whitespace out. */
const uncommented: Uncommented = async (code, file) => {
  const loader = scriptLanguage(file);
  if (!loader) return code;
  return transform(code, { loader, jsx: "preserve", minifyWhitespace: true, legalComments: "none", logLevel: "silent" }).then((r) => r.code, () => code);
};

async function usesCookies(file: string, imports: { original?: string }[]): Promise<boolean> {
  const source = readFileSync(file, "utf8");
  if (!source.includes("cookies")) return false;
  const modules = imports.map(({ original }) => original?.replace(/\.js$/, ""));
  const headers = modules.includes("next/headers");
  // esbuild drops imports used only as types, such as NextRequest.
  const mayImportServer = modules.includes("next/server") || source.includes("next/server");
  if (!headers && !mayImportServer) return false;
  const code = await uncommented(source, file);
  return (headers && /\bcookies\b/.test(code)) || (mayImportServer && /\.cookies\b/.test(code));
}

/** What the adapter uses of @assistant-ui/x-generative-compiler. */
interface GenerativeCompiler {
  isGenerativeSource(filename: string, source: string): boolean;
  compileGenerative(source: string, options: { target: "server"; filename: string; injectServerOnly: boolean }): { code: string };
}

/**
 * The app's own "use generative" compiler: the one its @assistant-ui/next
 * depends on, which withAui's loader runs in `next build`. Undefined when the
 * app has no @assistant-ui/next.
 */
async function appCompiler(projectDir: string): Promise<GenerativeCompiler | undefined> {
  let next: string;
  try {
    next = createRequire(join(projectDir, "package.json")).resolve("@assistant-ui/next");
  } catch {
    return undefined;
  }
  return import(/* @vite-ignore */ pathToFileURL(createRequire(next).resolve("@assistant-ui/x-generative-compiler")).href);
}

/**
 * Compiles `"use generative"` modules (assistant-ui toolkits) for the server
 * with the app's compiler, as @assistant-ui/next's loader does for Next's own
 * server build. Uncompiled, a toolkit keeps its client half (`humanTool()`,
 * `render`), which throws on import in a server module. `server-only` is
 * shimmed above, so the compiler's guard is left out. An app with no
 * @assistant-ui/next compiles nothing, as `next build` without withAui.
 */
const generative = (projectDir: string): Plugin => ({
  name: "alto-use-generative",
  setup(b) {
    b.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async ({ path }) => {
      const source = readFileSync(path, "utf8");
      if (!source.includes("use generative")) return undefined;
      const compiler = await appCompiler(projectDir);
      if (!compiler?.isGenerativeSource(path, source)) return undefined;
      const { code } = compiler.compileGenerative(source, { target: "server", filename: path, injectServerOnly: false });
      // The compiler keeps TypeScript and JSX; esbuild strips them as usual.
      const ext = extname(path);
      const loader: Loader = ext === ".tsx" ? "tsx" : ext.endsWith("ts") ? "ts" : "jsx";
      return { contents: code, loader };
    });
  },
});

/** What the adapter uses of @next/env, the loader `next build` reads .env files with. */
interface NextEnv {
  loadEnvConfig(dir: string, dev?: boolean): { loadedEnvFiles: EnvFile[] };
}

/** One .env file as @next/env loaded it: what it sets, `$NAME`s expanded. */
interface EnvFile {
  path: string;
  env: Record<string, string | undefined>;
}

/**
 * The app's .env files, read with the app's own @next/env (the one its next
 * depends on), so every line `next build` loads is read here. In `next build`
 * this is Next's own load, answered from its cache.
 */
function envFiles(projectDir: string): EnvFile[] {
  const next = createRequire(join(projectDir, "package.json")).resolve("next/package.json");
  const { loadEnvConfig } = createRequire(next)("@next/env") as NextEnv;
  // @next/env parses nothing in a process whose env a Next already loaded (it inherits
  // __NEXT_PROCESSED_ENV), unless it is the copy that did; parse either way.
  const processed = process.env.__NEXT_PROCESSED_ENV;
  delete process.env.__NEXT_PROCESSED_ENV;
  try {
    return loadEnvConfig(projectDir, false).loadedEnvFiles;
  } finally {
    if (processed === undefined) delete process.env.__NEXT_PROCESSED_ENV;
    else process.env.__NEXT_PROCESSED_ENV = processed;
  }
}

/**
 * The app's server env: each name in its .env files but NEXT_PUBLIC_*, with
 * every value it has in this build: each file's as the loader read it (the
 * shell's or CI's where it sets the name), and process.env's now, should
 * next.config have changed it.
 */
function serverEnv(files: EnvFile[]): Map<string, Set<string>> {
  const env = new Map<string, Set<string>>();
  for (const { env: parsed } of files) {
    for (const [name, value] of Object.entries(parsed)) {
      if (name.startsWith("NEXT_PUBLIC_")) continue;
      if (!env.has(name)) env.set(name, new Set());
      env.get(name)!.add(value ?? "");
    }
  }
  for (const [name, values] of env) {
    values.add(process.env[name] ?? "");
    values.delete("");
  }
  return env;
}

/** `text` with its JS string escapes read (`\u003c`, `\/`, `\"`...), whatever a tool chose to escape. */
const unescapeJs = (text: string) =>
  text.replace(/\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\n\r\u2028\u2029])|([^]))/g, (_, cp, u, x, newline, c) => {
    if (cp) return String.fromCodePoint(Math.min(parseInt(cp, 16), 0x10ffff));
    if (u || x) return String.fromCharCode(parseInt(u ?? x, 16));
    if (newline) return "";
    return { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" }[c as string] ?? c;
  });

/**
 * Each way a shipped file can hold a value: as written, and with JS string
 * escapes and HTML character references read, once or twice, in either order
 * (a string in a JSON string in a script in HTML). A binary file is read as
 * written only.
 */
function readings(text: string): string[] {
  const seen = new Set([text]);
  if (text.includes("\0")) return [...seen];
  let level = [text];
  for (let depth = 0; depth < 2; depth++) {
    level = [...new Set(level.flatMap((t) => [unescapeJs(t), unescapeHtml(t)]))].filter((t) => !seen.has(t));
    for (const t of level) seen.add(t);
  }
  return [...seen];
}

/** `items` as a list a sentence can hold: "a", "a and b", "a, b and c". */
const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

async function writeApp(
  ctx: BuildContext,
  { manifest: writeManifest = true }: Pick<AltoNextOptions, "manifest"> = {},
): Promise<{ out: string; routes: string[]; warnings: string[] }> {
  const { outputs, projectDir } = ctx;
  const out = join(ctx.distDir, "alto");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Next lists every export as a static file. Keep its source for comparison before Alto's HTML edits.
  type Origin = "public" | "page" | "route" | { exported: string };
  const origins = new Map<string, Origin>();
  const put = (path: string, from: string, origin: Origin) => {
    const target = join(out, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(from, target);
    origins.set(path, origin);
  };

  const warnings: string[] = [];
  // On a disk that ignores case, _Alto/ is Alto's folder too.
  const reserved = (path: string) => /^\/_alto(\/|$)/i.test(path);
  // An export already includes public/ with Next's pages written over it.
  const exported = ctx.config.output === "export";
  // Server builds list no public/ files. At a URL Next also builds
  // (public/sitemap.xml and app/sitemap.js, public/feed.xml and a dynamic
  // app/feed.xml/route.js), the public file wins, as in `next start`, and the
  // build names it. A page's own file (/about/index.html, /404.html) wins
  // over a public file at that path, and /_alto/ is Alto's. Links are
  // followed, and one to nothing is left out, as `next start` does.
  const publicDir = join(projectDir, "public");
  const publicFiles = new Set<string>();
  for (const f of !exported && existsSync(publicDir) ? readdirSync(publicDir, { recursive: true, encoding: "utf8" }).sort() : []) {
    const path = "/" + f.split(sep).join("/");
    const stat = statSync(join(publicDir, f), { throwIfNoEntry: false });
    if (!stat) warnings.push(`public${path} is left out of the bundle: it links to a path that doesn't exist.`);
    else if (stat.isFile()) publicFiles.add(path);
  }

  // Static files and prerenders: what a CDN would serve.
  const served = new Set<string>();
  /** Puts a file Next built, unless a public file has its URL. */
  const putBuilt = (pathname: string, file: string, origin: "page" | "route" = "page") => {
    const path = bundlePath(pathname, file);
    if (path !== pathname || !publicFiles.has(path)) put(path, file, origin);
    served.add(pathname);
    return path;
  };
  for (const f of outputs.staticFiles) {
    if (!f.filePath) continue;
    const html = f.filePath.endsWith(".html");
    if (exported) {
      // Next strips .html from the pathname. Restore the exact path in out/, including for HTML assets.
      const path = html ? `${f.pathname}.html` : f.pathname;
      if (reserved(path)) warnings.push(`out${path} is left out of the bundle: /_alto/ holds Alto's own files.`);
      else put(path, f.filePath, { exported: f.filePath });
      continue;
    }
    // rsc-fallback.json is the `{}` Next gives as the .rsc of a page in pages/. The App Router logs an error over it,
    // then loads the page. With no .rsc it just loads the page (page.ts).
    if (f.pathname === "/500" || f.filePath.endsWith("rsc-fallback.json")) continue;
    // Undo only the /index prefix Next adds to Pages Router paths like / and /index/foo.
    // Asset URLs and a configured basePath need the pathname's full prefix.
    const addedIndex = html && f.pathname === `/index${f.id === "/" ? "" : f.id}`;
    putBuilt(addedIndex ? f.id : f.pathname, f.filePath);
  }
  const extensions = ctx.config.pageExtensions ?? ["tsx", "ts", "jsx", "js"];
  /** Route handlers that still run for some path: a response a file can't carry, or params Next builds on request. */
  const stillRun = new Set<string>();
  /** Routes whose params Next builds on request (dynamicParams): their handler runs for any path they match. */
  const openParams = new Set<string>();
  /** The paths a route handler still runs for, per route: of a closed route (dynamicParams = false), only these. */
  const runsFor = new Map<string, Set<string>>();
  /** Pages that open without the part that waits for the request (postponedState). */
  const partial = new Set<string>();
  /** Many prerendered paths can belong to one page or route handler. */
  const timed = new Set<string>();
  /** Pages with params that Next builds on request (dynamicParams, fallback). */
  const openPages = new Set<string>();
  for (const p of outputs.prerenders) {
    const { filePath: file, initialStatus, initialRevalidate, postponedState } = p.fallback ?? {};
    if (!file || p.pathname.startsWith("/_global-error")) continue;
    const ok = (initialStatus ?? 200) === 200;
    const route = outputs.appRoutes.find((r) => r.id === p.parentOutputId);
    // A handler with a source runs for the params Next didn't build ahead (dynamicParams), and for a response a file
    // can't carry: a bundle file answers 200 (with the type its name gives; the bundle keeps no other headers).
    const runnable = !!route?.sourcePage && !!routeSource(projectDir, route.sourcePage, extensions);
    if (runnable && /\[/.test(route!.pathname) && p.parentFallbackMode !== false) {
      stillRun.add(route!.id);
      openParams.add(route!.id);
    }
    if (runnable && !ok) {
      stillRun.add(route!.id);
      if (!runsFor.has(route!.id)) runsFor.set(route!.id, new Set());
      runsFor.get(route!.id)!.add(p.pathname);
      continue;
    }
    if (postponedState) {
      // A route's shell for the params Next didn't build is at no path a link has, and an empty file shows nothing:
      // they don't count as served, so a page with nothing else is named as a dynamic one.
      if (/\[/.test(p.pathname) || !statSync(file).size) {
        put(bundlePath(p.pathname, file), file, "page");
        continue;
      }
      if (!p.pathname.startsWith("/_")) partial.add(p.parentOutputId!);
    }
    const path = putBuilt(p.pathname, file, route ? "route" : "page");
    // A page's payloads alone don't open it.
    if (p.parentOutputId && !file.endsWith(".rsc")) {
      served.add(p.parentOutputId);
      // The shell of fallback: true. A built path can itself contain brackets.
      const shell = /\[/.test(p.pathname) && outputs.pages.some((o) => o.pathname === p.pathname);
      if (shell || (!route && p.parentFallbackMode !== undefined && p.parentFallbackMode !== false)) openPages.add(p.parentOutputId);
      if (ok && typeof initialRevalidate === "number" && initialRevalidate > 0) {
        // Next gives the shell a one-second interval.
        if (!shell && (!route || !publicFiles.has(path))) timed.add(p.parentOutputId);
      }
    }
  }
  for (const id of stillRun) served.delete(id);
  for (const path of publicFiles) {
    if (reserved(path)) warnings.push(`public${path} is left out of the bundle: /_alto/ holds Alto's own files.`);
    else if (existsSync(join(out, path))) warnings.push(`public${path} is left out of the bundle: a page Next built is served from that file.`);
    else put(path, join(publicDir, path), "public");
  }
  /** Whether the bundle answers Next's output `o`: with a file Next built, or with a public file at its URL. */
  const isServed = (o: Output) => served.has(o.pathname) || served.has(o.id) || origins.get(o.pathname) === "public";

  // Route handlers with no static answer run in the app's server module.
  /** `only`: a closed route's paths that need its handler; any other path of it is 404, as in Next. */
  const routes: { pathname: string; file: string; only?: string[] }[] = [];
  /** Closed routes whose every path is a file: no path loads their handler (only: []), but they still win over a catch-all. */
  const closed: typeof routes = [];
  const timedHandlers = new Set<string>();
  const timedMetadata = new Set<string>();
  for (const r of outputs.appRoutes) {
    if (r.pathname.endsWith(".rsc") || routes.some((x) => x.pathname === r.pathname)) continue;
    const file = r.sourcePage && routeSource(projectDir, r.sourcePage, extensions);
    if (timed.has(r.id)) (file ? timedHandlers : timedMetadata).add(r.pathname);
    if (isServed(r)) {
      if (file && /\[/.test(r.pathname) && !closed.some((x) => x.pathname === r.pathname)) closed.push({ pathname: r.pathname, file, only: [] });
      continue;
    }
    const only = openParams.has(r.id) || !/\[/.test(r.pathname) ? undefined : runsFor.get(r.id);
    if (file) routes.push({ pathname: r.pathname, file, ...(only && { only: [...only].sort() }) });
    else warnings.push(`${r.pathname}: no source for this route handler (metadata routes must be static).`);
  }
  // With a server, a closed route reserves its pattern there: a path it didn't generate is 404, not a catch-all's, as in
  // Next. Without one, nothing else answers it anyway.
  if (routes.length) routes.push(...closed.filter((c) => !routes.some((x) => x.pathname === c.pathname)));
  // Next lists each "use server" function with the pages that can call it, and "use cache" ones too: the first bit of
  // their ids is 1.
  const references = join(ctx.distDir, "server/server-reference-manifest.json");
  const { node, edge }: Record<string, Record<string, { workers?: object }>> = existsSync(references) ? JSON.parse(readFileSync(references, "utf8")) : {};
  const actions = [node, edge].flatMap((list) => Object.entries(list ?? {})).filter(([id]) => parseInt(id.slice(0, 2), 16) < 0x80);
  const callers = new Set(actions.flatMap(([, action]) => Object.keys(action.workers ?? {})));
  const acting: string[] = [];
  const timedPages = new Set<string>();
  for (const p of outputs.appPages) {
    if (p.pathname.endsWith(".rsc") || p.pathname.startsWith("/_")) continue;
    if (callers.has(`app${p.sourcePage}`)) acting.push(p.pathname);
    if (timed.has(p.id)) timedPages.add(p.pathname);
    if (!isServed(p)) warnings.push(`${p.pathname}: a dynamic page. Alto serves prerendered pages only; make it static.`);
  }
  for (const p of outputs.pages) {
    if (timed.has(p.id)) timedPages.add(p.pathname);
  }
  const warnOpen = (pages: Output[], advice: string) => {
    // An intercepted route's path (/feed/(..)photo/[id]) is at no address a link has.
    const open = pages.filter((p) => openPages.has(p.id) && !/\/\(\.+\)/.test(p.pathname)).map((p) => p.pathname);
    if (!open.length) return;
    warnings.push(
      `${listed(open.sort())}: Alto has only the paths Next built ahead. A link to any other opens the app's start page. ${advice} Or show the rest on a static page that reads the query string in the browser.`,
    );
  };
  warnOpen(
    outputs.appPages,
    ctx.config.cacheComponents
      ? "Give every path in generateStaticParams. With cacheComponents, Next can still build other paths on request, so Alto warns even for a complete list."
      : "Give every path in generateStaticParams and set dynamicParams = false.",
  );
  warnOpen(outputs.pages, "Give every path in getStaticPaths and return fallback: false.");
  if (timedPages.size) {
    warnings.push(
      `${listed([...timedPages].sort())}: Alto skips time-based revalidation. Each page stays as built until the next app update. Have a client component fetch changing data from a dynamic route handler.`,
    );
  }
  if (timedHandlers.size) {
    const change = ctx.config.cacheComponents
      ? "Import connection from next/server and call `await connection()` in GET before calling any cached function."
      : 'Set `export const dynamic = "force-dynamic"` in the route.';
    warnings.push(
      `${listed([...timedHandlers].sort())}: Alto skips time-based revalidation. Prerendered route handler responses are bundle files that stay unchanged until the next app update. To run GET at request time, make it dynamic. ${change}`,
    );
  }
  if (timedMetadata.size) {
    warnings.push(
      `${listed([...timedMetadata].sort())}: Alto skips time-based revalidation. Each file stays as built until the next app update.`,
    );
  }
  if (partial.size) {
    warnings.push(
      `${listed([...partial].sort())}: partly prerendered. Alto serves only what Next built, so a part that waits for the request stays on its fallback. Make it static, or have a client component fetch it from a dynamic route handler.`,
    );
  }
  if (acting.length) {
    warnings.push(`${listed(acting.sort())}: server actions. Alto runs none, so a form or a click that calls one fails; send a request to a route handler instead.`);
  }
  for (const p of [...outputs.pages, ...outputs.pagesApi]) {
    if (!isServed(p) && !p.pathname.startsWith("/_")) warnings.push(`${p.pathname}: pages/ routes that run on a server aren't supported.`);
  }
  const publicWins = new Set(Object.values(outputs).flat().flatMap((o) => (o && origins.get(o.pathname) === "public" ? [o.pathname] : [])));
  for (const path of [...publicWins].sort()) warnings.push(`public${path} is served at ${path}, not what Next builds there, as in \`next start\`.`);
  if (outputs.middleware) warnings.push("middleware (proxy) doesn't run in Alto yet; it is skipped.");
  // next.config's rules. Next hands them on with rules of its own: a trailing slash's redirects (`priority`), and in
  // beforeFiles an assetPrefix's rewrite (to /_next/) and an intercepted route's (to its folder, /feed/(..)photo).
  const { beforeMiddleware, beforeFiles, afterFiles, fallback } = ctx.routing;
  const rules = {
    redirects: beforeMiddleware.filter((r) => r.status && !r.priority),
    rewrites: [...beforeFiles.filter((r) => !/^\/_next\/|\/\(\.+\)/.test(r.destination!)), ...afterFiles, ...fallback],
    headers: beforeMiddleware.filter((r) => !r.status),
  };
  const set = (["redirects", "rewrites", "headers"] as const).filter((key) => ctx.config[key] && rules[key].length);
  if (set.length) {
    const addresses = " An address that only a redirect or rewrite answers isn't there: a link opens the app's start page, and a fetch gets a 404. Use the address it leads to.";
    const headers = " Files are served without those headers." + (exported ? "" : " A dynamic route handler can set headers on its own responses.");
    warnings.push(`next.config's ${listed(set)} do nothing in Alto.${set.some((key) => key !== "headers") ? addresses : ""}${set.includes("headers") ? headers : ""}`);
  }

  // Server env (.env's names) and what next.config's env holds. A next.config
  // env key that .env lists, or whose value is a .env value under any name, is
  // server env too: the server module reads it at request time, and the cloud
  // supplies it (`alto secrets`). A NEXT_PUBLIC_* name never is: Next makes
  // it public.
  const server = serverEnv(envFiles(projectDir));
  /** The .env names holding `value`. */
  const holders = (value: string) => [...server].flatMap(([name, values]) => (values.has(value) ? [name] : []));
  const configEnv = Object.entries(ctx.config.env ?? {}).filter((e): e is [string, string] => e[1] != null);
  const withheld = configEnv.filter(([k, v]) => !k.startsWith("NEXT_PUBLIC_") && (server.has(k) || holders(v).length)).map(([k]) => k);
  /** The names /_alto/server.js inlines. */
  const inServer = new Set<string>();

  if (routes.length) {
    // /_alto/server.js is public: the page fetches it to run routes itself.
    // NEXT_PUBLIC_ variables and next.config's env are inlined where the code
    // reads them, as Next inlines them, so only values it reads ship. Server
    // env is not.
    const names = [...server.keys()];
    if (names.length) {
      const it = names.length === 1 ? "it" : "them";
      warnings.push(`server env ${names.join(", ")}: route handlers read ${it} at request time. Set ${it} for the app's cloud server with \`alto secrets <dir> --key <keyfile>\`; without the cloud, route handlers run in the page without ${it}.`);
    }
    const copies = configEnv.filter(([k]) => withheld.includes(k) && !server.has(k));
    if (copies.length) {
      const one = copies.length === 1;
      const it = one ? "it" : "them";
      const which = copies.map(([k, v]) => `${k} (the value of .env's ${listed(holders(v))})`).join(", ");
      warnings.push(`next.config env ${which} ${one ? "holds a value from .env, so it is" : "hold values from .env, so they are"} server env too: route handlers read ${it} at request time. Add ${it} to .env for \`alto secrets\` to set ${it}, or give ${one ? "it" : "each"} a value of its own.`);
    }
    for (const what of skippedTransforms(ctx.config, projectDir)) {
      warnings.push(`next.config's ${what} doesn't apply to route handlers: Alto bundles them from source with esbuild. A route that relies on it may fail or behave differently than in \`next build\`.`);
    }
    const isName = (k: string) => /^[A-Za-z_$][\w$]*$/.test(k);
    const inlined = [
      ...Object.entries(process.env).filter((e): e is [string, string] => e[0].startsWith("NEXT_PUBLIC_") && isName(e[0]) && e[1] != null),
      ...configEnv.filter(([k]) => isName(k) && !withheld.includes(k)),
    ];
    for (const [k] of inlined) inServer.add(k);
    const define = Object.fromEntries(inlined.map(([k, v]) => [`process.env.${k}`, JSON.stringify(v)]));
    const entry = [
      `import { serve } from ${JSON.stringify(sibling("runtime"))};`,
      // Each route's module loads on its first request (serve()); esbuild keeps it in this one file.
      `export default serve([${routes.map((r) => `{ pathname: ${JSON.stringify(r.pathname)}${r.only ? `, only: ${JSON.stringify(r.only)}` : ""}, load: ${r.only?.length === 0 ? "() => Promise.reject()" : `() => import(${JSON.stringify(r.file)})`} }`).join(", ")}]);`,
    ].join("\n");
    const tsconfig = join(projectDir, "tsconfig.json");
    const uses: NextUses = { revalidating: new Set(), other: new Map() };
    const named = (file: string) => relative(projectDir, file).split(sep).join("/");
    const files = (set: Iterable<string>) => listed([...set].map(named).sort());
    /** "a.ts imports next/og; b.ts imports next/image and next/link", for the files of `uses.other` that `pick` takes. */
    const others = (pick: (module: string) => boolean) =>
      [...uses.other]
        .map(([file, modules]) => [named(file), [...modules].filter(pick).sort()] as const)
        .filter(([, modules]) => modules.length)
        .sort()
        .map(([file, modules]) => `${file} imports ${listed(modules)}`)
        .join("; ");
    const needsNode = (module: string) => NEEDS_NODE.test(module);
    const untried = (module: string) => !needsNode(module);
    const print = async (kind: "warning" | "error", messages: Message[] = []) => {
      for (const text of await formatMessages(messages, { kind, color: process.stderr.isTTY && !process.env.NO_COLOR })) process.stderr.write(text);
    };
    const built = await build({
      // Match resolve() below. esbuild defaults to the working directory it was imported in.
      absWorkingDir: process.cwd(),
      stdin: { contents: entry, resolveDir: projectDir, sourcefile: "alto-server.js", loader: "js" },
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      minify: true,
      legalComments: "none",
      jsx: "automatic",
      outfile: join(out, SERVER_MAIN),
      tsconfig: existsSync(tsconfig) ? tsconfig : undefined,
      banner: { js: SERVER_BANNER },
      define: {
        ...define,
        "process.env.NODE_ENV": '"production"',
        "process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS": JSON.stringify(
          !!ctx.config.experimental?.authInterrupts,
        ),
      },
      plugins: [nextShims(uses, projectDir), generative(projectDir)],
      // Printed here: esbuild-wasm's process ends as it prints to a file (`next build > build.log`), and the build with it.
      logLevel: "silent",
      metafile: true,
    }).catch(async (error: BuildFailure) => {
      await print("warning", error.warnings);
      await print("error", error.errors);
      // That said why. A next/* module of Next's own is a likely cause: it may need Node, as next/og does.
      if (others(untried)) error.message += `\n\nAlto: ${others(untried)}. That is Next's own code, which Alto doesn't replace for route handlers and doesn't know to work in them. If an error above is in it, take that import out of the route handlers' code.`;
      throw error;
    });
    await print("warning", built.warnings);
    /** The routes whose handler's code reaches `file`, by the build's own record of what imports what. */
    const inputs = new Map(Object.entries(built.metafile.inputs).map(([path, input]) => [resolve(path), input.imports.map((i) => resolve(i.path))]));
    const reaching = (file: string) =>
      routes.filter((r) => {
        const seen = new Set([r.file]);
        for (const at of seen) for (const next of inputs.get(at) ?? []) seen.add(next);
        return seen.has(file);
      });
    const routesOf = (pick: (module: string) => boolean) =>
      listed([...new Set([...uses.other].flatMap(([file, modules]) => ([...modules].some(pick) ? reaching(file).map((r) => r.pathname) : [])))].sort());
    if (others(needsNode)) {
      const route = ctx.config.cacheComponents
        ? ""
        : ' Or prerender a GET route with `export const dynamic = "force-static"` (with params, also generateStaticParams and `dynamicParams = false`).';
      throw new Error(
        `Alto: ${routesOf(needsNode)} can't be built for Alto: ${others(needsNode)}, which needs Node, and Alto runs route handlers without it. For a static preview, use an opengraph-image file that reads nothing of the request.${route} Otherwise move the import to a file no route handler imports.`,
      );
    }
    if (uses.revalidating.size) {
      warnings.push(
        `${files(uses.revalidating)}: revalidatePath and revalidateTag do nothing in Alto. A page stays as it was built until the app's next update. Have it fetch what changes from a dynamic route handler.`,
      );
    }
    const cookies = new Set<string>();
    const dist = resolve(ctx.distDir) + sep;
    // The entry is generated from stdin. Its path in the metafile depends on the working directory.
    const entries = new Set(Object.values(built.metafile.outputs).map((o) => o.entryPoint));
    for (const [path, input] of Object.entries(built.metafile.inputs)) {
      if (entries.has(path) || !isSourceFile(path)) continue;
      const file = resolve(path);
      if (file.startsWith(dist) || file.startsWith(sdkDir)) continue;
      if (file.split(sep).includes("node_modules")) continue;
      if (await usesCookies(file, input.imports)) cookies.add(file);
    }
    if (cookies.size) {
      warnings.push(
        `${files(cookies)}: Alto sends an app's server no cookies and keeps none from it. A cookie set with request.cookies or response.cookies from next/server or with cookies() from next/headers lasts for that request only. Keep what must last in a file backend.`,
      );
    }
    if (others(untried)) {
      warnings.push(`${routesOf(untried)}: ${others(untried)}. That is Next's own code, which Alto doesn't replace for route handlers and doesn't know to work in them: next/server, next/headers, next/cache and next/navigation are the ones that do. Try each of these routes in the built app before you rely on it.`);
    }
  }

  const pages = await writePageScript(out, sibling("page"), "_alto/next.js", /\.html$/);

  // Alto reads the app's name and icons from the manifest its page links, as the web does (app/manifest.ts makes Next
  // link one). A page that links none links public/'s manifest.webmanifest or manifest.json, else one written here
  // (none with manifest: false: Alto requires a linked manifest).
  const index = existsSync(join(out, "index.html")) ? readFileSync(join(out, "index.html"), "utf8") : "";
  if (!index && ctx.config.basePath) {
    throw new Error(`Alto: next.config's basePath (${ctx.config.basePath}) can't be built for Alto: an app opens at /, and with a basePath Next builds no page there. Leave it out for Alto.`);
  }
  let linked = manifestPath(index, "/");
  if (!linked && !writeManifest) {
    throw new Error("index.html links no web app manifest, and withAlto's manifest: false adds none. Put a manifest in public/ and link it from the start page.");
  } else if (!linked) {
    const own = ["manifest.webmanifest", "manifest.json"].find((f) => existsSync(join(out, f)));
    if (!own) writeFileSync(join(out, "manifest.webmanifest"), JSON.stringify(defaultManifest(projectDir, index, "Next.js app"), null, 2) + "\n");
    linked = `/${own ?? "manifest.webmanifest"}`;
    for (const file of pages) {
      const html = readFileSync(file, "utf8");
      if (!manifestPath(html, "/index.html")) writeFileSync(file, linkManifest(html, linked));
    }
  } else if (!existsSync(join(out, linked))) {
    throw new Error(`index.html links its web app manifest at ${linked}, which the build has no file for.`);
  }
  if (routes.length) declareServer(join(out, linked), routes.map((r) => r.pathname));
  // The Alto APIs the app's source calls, in the manifest's alto.apis: what it adds, said.
  const uses = new ApiUses(projectDir, uncommented);
  for (const file of sourceFiles(projectDir, resolve(ctx.distDir))) await uses.scan(readFileSync(file, "utf8"), file);
  const said = await uses.declare(join(out, linked), out);
  if (said) warnings.push(said);

  // Every file here is public: anyone who can open the app can download it.
  // Next inlines next.config's env and NEXT_PUBLIC_* into client code and
  // prerendered pages, and writes in what compiler.define, compiler.defineServer
  // and a webpack() DefinePlugin or EnvironmentPlugin define, server env
  // copies included, and the server module holds what it inlines.
  //
  // A .env value is looked for when it could be a secret: 8 characters or
  // more, with a digit or a symbol. A shorter one (PORT=3000, DEBUG=true), one
  // of letters and spaces only (production, localhost, the app's name, a
  // passphrase of words) and a bare URL origin, scheme://host[:port] with at
  // most a trailing / (a site's URL in its canonical link), aren't: they hold
  // no credential. The host is a name of letters, digits, dots and hyphens or
  // a bracketed IPv6 address. A URL with userinfo, a path, a query, a
  // fragment or any other character in its host (a SQL Server connection
  // string, sqlserver://host;user=sa;password=...) is looked for.
  const isOrigin = (v: string) => /^[a-z][a-z\d+.-]*:\/\/([\p{L}\p{M}\p{N}.-]+|\[[\da-f:.]+\])(:\d+)?\/?$/iu.test(v);
  const looksSecret = (v: string) => v.length >= 8 && /[^\p{L}\p{M}\s]/u.test(v) && !isOrigin(v);
  const secrets = [...server].flatMap(([k, values]) => [...values].filter(looksSecret).map((v) => [k, v] as const));
  /** The .env values `text` holds, however it escapes them. */
  const secretsIn = (text: string) => {
    const texts = readings(text);
    return [...new Set(secrets.flatMap(([, v]) => (texts.some((t) => t.includes(v)) ? [v] : [])))];
  };
  // Name each key whose value a file holds, however the file escapes it:
  // next.config's env keys and compiler.define's, compiler.defineServer's and
  // an EnvironmentPlugin's, whatever they hold, and each NEXT_PUBLIC_* name and
  // DefinePlugin key whose value or code holds a .env value.
  const exposed = new Map<string, string[]>();
  for (const [k, v] of Object.entries(process.env)) if (k.startsWith("NEXT_PUBLIC_") && v && secretsIn(v).length) exposed.set(k, [v]);
  for (const [k, v] of configEnv) if (v) exposed.set(k, [v]);
  const { values: defined, code, unread } = definedValues(ctx.config, projectDir);
  for (const [k, v] of defined) exposed.set(k, [v]);
  for (const [k, text] of code) {
    const held = secretsIn(text);
    if (held.length) exposed.set(k, held);
  }
  warnings.push(...unread);
  // Server env a page or route handler read at build time is in what Next
  // rendered then: prerendered pages, RSC payloads and route bodies, Pages
  // Router pages, metadata routes like sitemap.xml, 404.html; public/ ships
  // as is, scripts included. Name each .env value such a file holds. The scan
  // skips code Next and Alto write: Next's compiled code in /_next/static/,
  // where the values named above put server env (one a loader or another
  // plugin writes there isn't looked for), and Alto's own /_alto/ files (the
  // server module never inlines server env).
  const isCode = (path: string) => path.startsWith("/_next/static/") || path.startsWith("/_alto/");
  const found = new Map([...exposed.keys()].map((k) => [k, [] as string[]]));
  const leaked = new Map<string, { page: string[]; route: string[]; public: string[] }>(secrets.map(([k]) => [k, { page: [], route: [], public: [] }]));
  const files = exposed.size || secrets.length ? readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()) : [];
  for (const file of files.map((e) => join(e.parentPath, e.name)).sort()) {
    const path = "/" + relative(out, file).split(sep).join("/");
    // Alto's own files hold no app value but what the server module inlines; a short one like "true" is in them anyway.
    if (path === "/_alto/next.js") continue;
    const texts = readings(readFileSync(file, "utf8"));
    const holds = (v: string) => texts.some((t) => t.includes(v));
    for (const [k, values] of exposed) {
      if (path === `/${SERVER_MAIN}` && !inServer.has(k)) continue;
      if (values.some(holds)) found.get(k)!.push(path);
    }
    if (isCode(path)) continue;
    const matches = secrets.filter(([, v]) => holds(v));
    if (!matches.length) continue;
    let kind = origins.get(path) ?? "page";
    if (typeof kind === "object") {
      // Next may have overwritten the public file with a page at the same path.
      const original = join(publicDir, path);
      kind = statSync(original, { throwIfNoEntry: false })?.isFile() && readFileSync(original).equals(readFileSync(kind.exported)) ? "public" : "page";
    }
    for (const [k] of matches) {
      const paths = leaked.get(k)![kind];
      if (!paths.includes(path)) paths.push(path);
    }
  }
  for (const [k, paths] of found) if (!paths.length) found.delete(k);
  const more = (n: number) => `${n} more file${n === 1 ? "" : "s"}`;
  const where = (paths: string[]) => listed(paths.length > 3 ? [...paths.slice(0, 3), more(paths.length - 3)] : paths);
  for (const [k, { page, route, public: files }] of leaked) {
    const download = "which anyone who can open the app can download";
    if (page.length) warnings.push(`.env ${k}'s value is in ${where(page)}, ${download}. If it is secret, keep it out of generated files.`);
    if (route.length) warnings.push(`.env ${k}'s value is in ${where(route)}, ${download} (a route handler answered with it at build time). If it is secret, keep it out of the response, even at request time.`);
    if (files.length) warnings.push(`.env ${k}'s value is in ${where(files)}, ${download} (copied from public/). If it is secret, take it out of public/.`);
  }
  if (found.size) {
    const advice = exported
      ? "remove it from the export. A static export cannot keep a secret."
      : "remove it from client code and build configuration. Read it from server env only in a dynamic route handler.";
    const [[key, paths]] = found;
    warnings.push(
      found.size === 1
        ? `${key} is public: its value is in ${where(paths)}, which anyone who can open the app can download. If it is secret, ${advice}`
        : `${[...found.keys()].join(", ")} are public: their values are in files anyone who can open the app can download (${[...found].map(([k, p]) => `${k} in ${where(p)}`).join("; ")}). If one is secret, ${advice}`,
    );
  }

  return { out, routes: routes.map((r) => r.pathname), warnings };
}

/** withAlto's options. */
export interface AltoNextOptions {
  /** Where `next build` packs the app, relative to the app's folder ("[hash]" works as in pack()). Default dist/app.wbn. */
  out?: string;
  /**
   * Whether to give the pages a web app manifest when they link none (default true): public/'s manifest.webmanifest or
   * manifest.json, else a manifest.webmanifest named for the page's <title>, else package.json's name. With false the
   * build fails when no manifest is linked: Alto requires one.
   */
  manifest?: boolean;
}

// withAlto's options, for the adapter: Next imports next.config and the adapter in the same process, but not
// necessarily the same copy of this module.
const OPTIONS = Symbol.for("@alto-os/sdk/next options");
const options = (): AltoNextOptions => (globalThis as { [OPTIONS]?: AltoNextOptions })[OPTIONS] ?? {};

/**
 * Builds the app for Alto too: sets next.config's `adapterPath` to this adapter, so `next build` writes `.next/alto/`
 * and packs it into `out`. `next dev` is untouched. A NEXT_ADAPTER_PATH in the environment, a deploy platform's own
 * adapter, still wins.
 */
export function withAlto<C extends object>(nextConfig: C, Alto: AltoNextOptions = {}): C & { adapterPath?: string } {
  (globalThis as { [OPTIONS]?: AltoNextOptions })[OPTIONS] = Alto;
  if (process.env.NEXT_ADAPTER_PATH) return nextConfig;
  return { ...nextConfig, adapterPath: fileURLToPath(import.meta.url) };
}

/** The file a build names the app folder it wrote in, relative to the app's folder: `{ "app": "<folder>" }`. */
const NEXT_BUILT = "node_modules/.alto/next.json";

// Next's include for an app's sources, when its tsconfig names none of its own.
const NEXT_INCLUDE = ["next-env.d.ts", "**/*.mts", "**/*.ts", "**/*.tsx"];

/**
 * The tsconfig a build only for Alto checks with (`file`): it extends the app's (`tsconfig`) and includes
 * what the app's includes, but for the app's own distDir's types, and the build's own instead. Next writes no include
 * into a tsconfig that extends another, so it is written here. A tsconfig that inherits its include gets Next's.
 */
function writeAltoTsconfig(projectDir: string, tsconfig: string, appDistDir: string, distDir: string, file: string) {
  // Read with the parser Next reads a tsconfig with (comments, trailing commas): Next is the app's, as this build is.
  const json = createRequire(join(projectDir, "package.json"))("next/dist/compiled/comment-json") as { parse(text: string): { include?: unknown } };
  const include = json.parse(readFileSync(tsconfig, "utf8")).include;
  const from = dirname(tsconfig);
  const app = Array.isArray(include) && include.every((p) => typeof p === "string") ? (include as string[]) : NEXT_INCLUDE.map((p) => relative(from, join(projectDir, p)));
  const own = relative(from, join(projectDir, appDistDir)).split(sep).join("/");
  const rebased = app.filter((p) => !p.replace(/^\.\//, "").startsWith(`${own}/`)).map((p) => relative(dirname(file), resolve(from, p)).split(sep).join("/"));
  const types = `${relative(dirname(file), join(projectDir, distDir)).split(sep).join("/")}/types/**/*.ts`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ extends: relative(dirname(file), tsconfig).split(sep).join("/"), include: [...rebased, types] }, null, 2)}\n`);
}

const adapter = {
  name: "Alto",
  modifyConfig<C extends { images?: object; distDir?: string; typescript?: { tsconfigPath?: string } }>(
    config: C,
    { phase, projectDir }: { phase: string; projectDir: string },
  ): C {
    // No image optimizer runs in Alto: next/image serves the files as they are.
    if (phase !== "phase-production-build") return config;
    const built = { ...config, images: { ...config.images, unoptimized: true } };
    // A build only for Alto (NEXT_ADAPTER_PATH: `alto pack`, a site that embeds the app) writes its own distDir, so
    // the app's own `next build` can run beside it: in the app's distDir's cache/, which that build keeps when it empties
    // the rest, and which every app already ignores. Its tsconfig is ours, so the app's tsconfig.json stays as it is: in
    // node_modules/.alto/, as Turbopack reads no tsconfig in `.next`.
    if (!process.env.NEXT_ADAPTER_PATH) return built;
    const appDistDir = config.distDir ?? ".next";
    const distDir = join(appDistDir, "cache/alto");
    const tsconfig = resolve(projectDir, config.typescript?.tsconfigPath ?? "tsconfig.json");
    if (!existsSync(tsconfig)) return { ...built, distDir };
    const ours = "node_modules/.alto/tsconfig.json";
    writeAltoTsconfig(projectDir, tsconfig, appDistDir, distDir, join(projectDir, ours));
    return { ...built, distDir, typescript: { ...config.typescript, tsconfigPath: ours } };
  },
  async onBuildComplete(ctx: BuildContext) {
    const { out: appOut, manifest } = options();
    const { out, routes, warnings } = await writeApp(ctx, { manifest });
    for (const w of warnings) console.warn(`Alto: ${w}`);
    const where = (path: string) => relative(process.cwd(), path) || path;
    console.log(`Alto: wrote ${where(out)}${routes.length ? ` with route handlers ${routes.join(", ")}` : ""}`);
    // Where the app is, for the alto CLI (`alto pack|sign|push|dev`), which can't tell the distDir Next used.
    mkdirSync(join(ctx.projectDir, "node_modules/.alto"), { recursive: true });
    writeFileSync(join(ctx.projectDir, NEXT_BUILT), `${JSON.stringify({ app: relative(ctx.projectDir, out).split(sep).join("/") })}\n`);
    const packed = await packApp({ dir: out, out: resolve(ctx.projectDir, process.env.ALTO_OUT || appOut || "dist/app.wbn") }, false).catch((e: Error & { notes?: string[] }) => {
      for (const note of e.notes ?? []) console.warn(`Alto: ${note}`);
      throw e;
    });
    for (const note of packed.notes) console.warn(`Alto: ${note}`);
    console.log(`Alto: packed ${where(out)} into ${where(packed.out)} (${packed.files} files, ${Math.round(packed.size / 1024)} KB)`);
  },
};

export default adapter;
