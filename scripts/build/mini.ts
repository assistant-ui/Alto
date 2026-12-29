// The pages of the apps that open by themselves (workers/dashboard/src/mini/apps.ts): of workers/dashboard/app/index.html, one for
// each app at /app/<name>/, with its name and icons and a manifest of its own, so that a browser installs it as an app
// apart from Alto. And the budget: how much script such a page may start with. It is all about being quick, so a build
// that makes it load more fails, and says what is in it.
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import type { Plugin, Rolldown } from "vite";
import { MINI_APPS, miniAt, miniRoot, type MiniApp } from "../../workers/dashboard/src/mini/apps.ts";

const PAGE = "app/index.html";
/** What the page starts with, scripts and styles as they are sent (Brotli), in bytes. Lower it as the page gets lighter. */
const BUDGET = Number(process.env.ALTO_MINI_BUDGET ?? 260_000);

const named = (html: string, app: MiniApp) => html.replaceAll("__MINI_NAME__", app.name).replaceAll("__MINI_PATH__", app.path).replaceAll("__MINI_DESCRIPTION__", app.description);

const manifest = (app: MiniApp) => ({
  id: miniRoot(app),
  name: app.name,
  short_name: app.name,
  description: app.description,
  start_url: miniRoot(app),
  scope: miniRoot(app),
  display: "standalone",
  background_color: "#ffffff",
  theme_color: "#ffffff",
  icons: [192, 512].flatMap((size) => ["any", "maskable"].map((purpose) => ({ src: `/icons/app-${app.path}-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose }))),
});

/** The modules a page starts with, by its entry: for the chunk that Alto's window and these pages share (vite.config.ts). */
export function startsWith(entry: string) {
  let all: Set<string> | undefined;
  return (id: string, info: (id: string) => { importedIds: readonly string[] } | null): boolean => {
    if (!all) {
      const found = new Set<string>([entry]);
      for (const from of found) for (const next of info(from)?.importedIds ?? []) found.add(next);
      all = found;
    }
    return all.has(id);
  };
}

export function mini(): Plugin {
  return {
    name: "alto-mini",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const app = miniAt(url.pathname);
        if (!app) return next();
        if (url.pathname === `${miniRoot(app)}manifest.webmanifest`) {
          res.setHeader("content-type", "application/manifest+json");
          return void res.end(JSON.stringify(manifest(app)));
        }
        req.url = `/${PAGE}`;
        next();
      });
    },
    transformIndexHtml: {
      order: "pre",
      handler: (html, ctx) => {
        const app = ctx.server && miniAt(ctx.originalUrl ?? "");
        return app ? named(html, app) : html;
      },
    },
    generateBundle: {
      // After Vite's own plugins have added the pages to the bundle, and before the service worker lists it (pwa.ts).
      order: "post",
      handler(_options, bundle) {
        const page = bundle[PAGE];
        if (page?.type !== "asset") throw new Error(`alto-mini: the build has no ${PAGE}.`);
        const html = typeof page.source === "string" ? page.source : new TextDecoder().decode(page.source);
        delete bundle[PAGE];
        withinBudget(html, bundle);
        for (const app of MINI_APPS) {
          this.emitFile({ type: "asset", fileName: `app/${app.path}/index.html`, source: named(html, app) });
          this.emitFile({ type: "asset", fileName: `app/${app.path}/manifest.webmanifest`, source: JSON.stringify(manifest(app)) });
        }
      },
    },
  };
}

function withinBudget(html: string, bundle: Rolldown.OutputBundle): void {
  const small = (data: string | Uint8Array) => brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY } }).length;
  const files = [...new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]!))].map((name) => {
    const file = bundle[name];
    if (!file) throw new Error(`alto-mini: ${name} isn't in the build.`);
    return { name, bytes: small(file.type === "chunk" ? file.code : file.source), modules: file.type === "chunk" ? file.modules : {} };
  });
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`;
  console.log(`  An app by itself starts with ${kb(total)} (at most ${kb(BUDGET)})`);
  if (total <= BUDGET) return;
  const largest = files.flatMap((f) => Object.entries(f.modules)).sort(([, a], [, b]) => b.renderedLength - a.renderedLength).slice(0, 25);
  throw new Error(`The page of an app by itself starts with ${kb(total)}, over its ${kb(BUDGET)} (scripts/build/mini.ts BUDGET). Load what it doesn't need at once later.\n${files.map((f) => `  ${kb(f.bytes)}  ${f.name}`).join("\n")}\nThe largest in it, unpacked:\n${largest.map(([id, m]) => `  ${kb(m.renderedLength)}  ${id.replace(join(import.meta.dirname, "../.."), "")}`).join("\n")}`);
}
