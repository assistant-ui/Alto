// appos-host/next: a Next.js build adapter (Next 16.2+, `adapterPath`) that
// writes the build as an appOS app folder, `<distDir>/appos/`, next to the
// normal output. The app needs no changes: set the adapter for one build,
//
//   NEXT_ADAPTER_PATH=$(node -p 'require.resolve("appos-host/next")') next build
//
// (`appos pack|sign|push|dev <dir>` do this for a Next.js folder), then pack
// the folder like any app. Without the variable, `next build` and Vercel are
// untouched. Design and limits: docs/nextjs.md.
//
// - Prerendered pages, their RSC payloads, static files and static metadata
//   routes become bundle files.
// - Route handlers are bundled from source into /_appos/server.js, one
//   `export default { fetch }` module (runtime.ts), declared as the
//   manifest's appos.server. The appOS cloud runs it as the app's server Worker;
//   the sandbox's service worker sends the page's requests for those routes
//   there, or to the page (page.ts), which runs it when there is no cloud.
//   Model strings use the AI SDK's gateway provider, answered by appOS.
// - Server env (not NEXT_PUBLIC_*) never enters the bundle: the build lists
//   what .env files hold, for `appos secrets`.
// - Dynamic pages, server actions, middleware and image optimization have no
//   server here: the build warns, and `next/image` is built unoptimized.
import { build, type Plugin } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// The adapter runs from dist/next.js (its runtime files are dist/next-*.js),
// or from src/next/adapter.ts in the appOS repo (Node strips the types).
const fromSource = import.meta.url.endsWith(".ts");
const sibling = (name: "runtime" | "page" | "server") =>
  fileURLToPath(new URL(fromSource ? `./${name}.ts` : `./next-${name}.js`, import.meta.url));

interface Output {
  id: string;
  pathname: string;
  filePath?: string;
  sourcePage?: string;
  parentOutputId?: string;
  fallback?: { filePath?: string };
}

interface BuildContext {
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
  config: { pageExtensions?: string[] };
}

const SCRIPT = `<script src="/_appos/next.js"></script>`;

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

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".html"))
    .map((e) => join(e.parentPath, e.name));
}

/** Resolves next/server to appOS's shim and server-only to nothing. */
const nextShims: Plugin = {
  name: "appos-next-shims",
  setup(b) {
    b.onResolve({ filter: /^next\/server(\.js)?$/ }, () => ({ path: sibling("server") }));
    b.onResolve({ filter: /^(server-only|client-only)$/ }, () => ({ path: "empty", namespace: "appos-empty" }));
    b.onLoad({ filter: /.*/, namespace: "appos-empty" }, () => ({ contents: "", loader: "js" }));
  },
};

const ENV_FILES = [".env.production.local", ".env.local", ".env.production", ".env"];

/** Names in the project's .env files that aren't NEXT_PUBLIC_: server secrets. */
export function serverEnvNames(projectDir: string): string[] {
  const names = new Set<string>();
  for (const f of ENV_FILES) {
    const file = join(projectDir, f);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
      if (m && !m[1].startsWith("NEXT_PUBLIC_")) names.add(m[1]);
    }
  }
  return [...names];
}

/** Adds appos.server to the app's manifest, keeping what it declares. */
function declareServer(out: string, routes: string[]): void {
  const file = ["manifest.webmanifest", "manifest.json"].map((f) => join(out, f)).find(existsSync)!;
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  manifest.appos = { ...manifest.appos, server: { main: "_appos/server.js", routes } };
  writeFileSync(file, JSON.stringify(manifest));
}

export async function writeApp(ctx: BuildContext): Promise<{ out: string; routes: string[]; warnings: string[] }> {
  const { outputs, projectDir } = ctx;
  const out = join(ctx.distDir, "appos");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const put = (path: string, from: string) => {
    const target = join(out, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(from, target);
  };

  // Static files and prerenders: what a CDN would serve.
  const served = new Set<string>();
  for (const f of outputs.staticFiles) {
    if (!f.filePath || f.pathname === "/500") continue;
    put(bundlePath(f.pathname, f.filePath), f.filePath);
    served.add(f.pathname);
  }
  for (const p of outputs.prerenders) {
    const file = p.fallback?.filePath;
    if (!file || p.pathname.startsWith("/_global-error")) continue;
    put(bundlePath(p.pathname, file), file);
    served.add(p.pathname);
    if (p.parentOutputId) served.add(p.parentOutputId);
  }
  const isServed = (o: Output) => served.has(o.pathname) || served.has(o.id);

  // Route handlers with no static answer run in the app's server module.
  const extensions = ctx.config.pageExtensions ?? ["tsx", "ts", "jsx", "js"];
  const warnings: string[] = [];
  const routes: { pathname: string; file: string }[] = [];
  for (const r of outputs.appRoutes) {
    if (r.pathname.endsWith(".rsc") || isServed(r) || routes.some((x) => x.pathname === r.pathname)) continue;
    const file = r.sourcePage && routeSource(projectDir, r.sourcePage, extensions);
    if (file) routes.push({ pathname: r.pathname, file });
    else warnings.push(`${r.pathname}: no source for this route handler (metadata routes must be static).`);
  }
  for (const p of outputs.appPages) {
    if (p.pathname.endsWith(".rsc") || p.pathname.startsWith("/_") || isServed(p)) continue;
    warnings.push(`${p.pathname}: a dynamic page. appOS serves prerendered pages only; make it static.`);
  }
  for (const p of [...outputs.pages, ...outputs.pagesApi]) {
    if (!isServed(p) && !p.pathname.startsWith("/_")) warnings.push(`${p.pathname}: pages/ routes that run on a server aren't supported.`);
  }
  if (outputs.middleware) warnings.push("middleware (proxy) doesn't run in appOS yet; it is skipped.");

  if (routes.length) {
    // Only NEXT_PUBLIC_ variables are inlined: this module ships inside the
    // bundle. The rest are the cloud's (`appos secrets`), read at request time.
    const secrets = serverEnvNames(projectDir);
    if (secrets.length) {
      warnings.push(`server env ${secrets.join(", ")} is not in the bundle. Set it for the app's cloud server with \`appos secrets <dir> --key <keyfile>\`; without the cloud, route handlers run in the page without it.`);
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("NEXT_PUBLIC_"))) as Record<string, string>;
    const entry = [
      `import { serve } from ${JSON.stringify(sibling("runtime"))};`,
      ...routes.map((r, i) => `import * as r${i} from ${JSON.stringify(r.file)};`),
      `export default serve([${routes.map((r, i) => `{ pathname: ${JSON.stringify(r.pathname)}, mod: r${i} }`).join(", ")}], ${JSON.stringify(env)});`,
    ].join("\n");
    const tsconfig = join(projectDir, "tsconfig.json");
    await build({
      stdin: { contents: entry, resolveDir: projectDir, sourcefile: "appos-server.js", loader: "js" },
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      minify: true,
      legalComments: "none",
      jsx: "automatic",
      outfile: join(out, "_appos/server.js"),
      tsconfig: existsSync(tsconfig) ? tsconfig : undefined,
      banner: { js: `globalThis.process??={env:{NODE_ENV:"production"}};` },
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [nextShims],
      logLevel: "warning",
    });
  }

  // The page shim goes first in every page, before Next's own scripts.
  await build({
    stdin: {
      contents: `import { install } from ${JSON.stringify(sibling("page"))};\ninstall();`,
      resolveDir: projectDir,
      sourcefile: "appos-page.js",
      loader: "js",
    },
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: true,
    outfile: join(out, "_appos/next.js"),
    logLevel: "warning",
  });
  for (const file of htmlFiles(out)) {
    const html = readFileSync(file, "utf8");
    const head = /<head[^>]*>/i.exec(html);
    writeFileSync(file, head ? html.replace(head[0], head[0] + SCRIPT) : SCRIPT + html);
  }

  // appOS reads the app's name and icons from its manifest (app/manifest.ts).
  if (!existsSync(join(out, "manifest.webmanifest")) && !existsSync(join(out, "manifest.json"))) {
    const index = existsSync(join(out, "index.html")) ? readFileSync(join(out, "index.html"), "utf8") : "";
    const title = /<title>([^<]*)<\/title>/i.exec(index)?.[1];
    const pkg = join(projectDir, "package.json");
    const name = title || (existsSync(pkg) ? JSON.parse(readFileSync(pkg, "utf8")).name : undefined) || "Next.js app";
    writeFileSync(join(out, "manifest.webmanifest"), JSON.stringify({ name, start_url: "/" }, null, 2) + "\n");
  }
  if (routes.length) declareServer(out, routes.map((r) => r.pathname));

  return { out, routes: routes.map((r) => r.pathname), warnings };
}

const adapter = {
  name: "appOS",
  modifyConfig<C extends { images?: object }>(config: C, { phase }: { phase: string }): C {
    // No image optimizer runs in appOS: next/image serves the files as they are.
    if (phase !== "phase-production-build") return config;
    return { ...config, images: { ...config.images, unoptimized: true } };
  },
  async onBuildComplete(ctx: BuildContext) {
    const { out, routes, warnings } = await writeApp(ctx);
    for (const w of warnings) console.warn(`appOS: ${w}`);
    const where = relative(process.cwd(), out) || out;
    console.log(`appOS: wrote ${where}${routes.length ? ` with route handlers ${routes.join(", ")}` : ""}`);
  },
};

export default adapter;
