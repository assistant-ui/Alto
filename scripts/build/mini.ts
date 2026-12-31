// The pages of the apps that open by themselves (workers/dashboard/src/mini/apps.ts): of workers/dashboard/app/index.html, one for
// each app at /app/<name>/, with its name and icons and a manifest of its own, so that a browser installs it as an app
// apart from Alto. And the budget: how much script such a page may start with. It is all about being quick, so a build
// that makes it load more fails, and says what is in it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin, Rolldown } from "vite";
import { afterBuild } from "./after-build.ts";
import { squeezed } from "./brotli.ts";
import { MINI_APPS, miniAt, miniRoot, type MiniApp } from "../../workers/dashboard/src/mini/apps.ts";

const PAGE = "app/index.html";
/** What the page starts with, scripts and styles as they are sent (Brotli), in bytes. Lower it as the page gets lighter. */
const BUDGET = 240_000;

/**
 * What such a page loads on demand together with all of Alto's window, as the window has it or what it needs: only for a press or
 * a rare case, or once the page is quiet (sign-out.ts keepAhead). What its start asks for needs a file of its own
 * (vite.config.ts askedInMini).
 */
const WITH_THE_WINDOW = new Set([
  "account/sign-in/keep-open.ts",
  "account/sign-in/left-in-apps.ts",
  "agents/sessions/session-pair.ts",
  "apps/catalog/other-apps.ts",
  "apps/updates/feeds-back.ts",
  "files/library.ts",
  "files/sharing/open-web.ts",
  "mini/chrome.tsx",
  "runtime/capabilities/push.ts",
  "runtime/permissions/permission-prompts.tsx",
  "runtime/sandbox/inline-frames.ts",
  "shell/home/home-sync.ts",
]);

/** The app's own mark, as its page has it (apps/<name>/public/icon.svg): the page draws it at /icons/app-<name>.svg, over the start of the app's top row. */
const markOf = (app: MiniApp) => readFileSync(join(import.meta.dirname, "../../apps", app.path, "public/icon.svg"));
const MARK = /^\/icons\/app-([a-z-]+)\.svg$/;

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

/** The modules a page, or a part of it, starts with, by its entries: for the chunks that Alto's window and these pages share (vite.config.ts). */
export function startsWith(...entries: string[]) {
  let all: Set<string> | undefined;
  return (id: string, info: (id: string) => { importedIds: readonly string[] } | null): boolean => {
    if (!all) {
      const found = new Set<string>(entries);
      for (const from of found) for (const next of info(from)?.importedIds ?? []) found.add(next);
      all = found;
    }
    return all.has(id);
  };
}

export function mini(): Plugin {
  /** The budget's answer, awaited once the build has written its output. */
  let budget: Promise<void> | undefined;
  return {
    ...afterBuild("alto-mini", async () => void (await budget)),
    // Not only a build's: it also serves these pages in the dev server.
    apply: undefined,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const mark = MINI_APPS.find((a) => a.path === MARK.exec(url.pathname)?.[1]);
        if (mark) {
          res.setHeader("content-type", "image/svg+xml");
          return void res.end(markOf(mark));
        }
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
        noWindow(html, bundle, (id) => this.getModuleInfo(id)?.dynamicallyImportedIds ?? []);
        // Its sizes are the compressed files', which take over a second to make new (brotli.ts): the build goes on meanwhile.
        budget = withinBudget(html, bundle);
        budget.catch(() => {});
        for (const app of MINI_APPS) {
          this.emitFile({ type: "asset", fileName: `app/${app.path}/index.html`, source: named(html, app) });
          this.emitFile({ type: "asset", fileName: `app/${app.path}/manifest.webmanifest`, source: JSON.stringify(manifest(app)) });
          this.emitFile({ type: "asset", fileName: `icons/app-${app.path}.svg`, source: markOf(app) });
        }
      },
    },
  };
}

/** Throws when a page loads the window's own file on demand for something that isn't in WITH_THE_WINDOW. */
function noWindow(html: string, bundle: Rolldown.OutputBundle, onDemand: (id: string) => readonly string[]): void {
  const chunks = Object.values(bundle).filter((f) => f.type === "chunk");
  const starts = chunks.filter((c) => html.includes(`/${c.fileName}"`));
  const window = chunks.find((c) => Object.keys(c.modules).some((id) => id.endsWith("dashboard/src/layout.tsx")))!;
  const loads = (from: string, seen = new Set<string>()): Set<string> => {
    const chunk = bundle[from];
    if (chunk?.type === "chunk" && !seen.has(from)) for (const next of (seen.add(from), chunk.imports)) loads(next, seen);
    return seen;
  };
  const wrong = new Set<string>();
  // What they load on demand in turn too, but for what comes with the window anyway.
  const looked = new Set(starts.map((c) => c.fileName));
  for (const from of looked) {
    const chunk = bundle[from] as Rolldown.OutputChunk;
    for (const id of Object.keys(chunk.modules).flatMap(onDemand)) {
      const needs = loads(chunks.find((c) => id in c.modules)?.fileName ?? "");
      const part = id.split("dashboard/src/").at(-1)!;
      if (!needs.has(window.fileName)) for (const next of needs) looked.add(next);
      else if (!WITH_THE_WINDOW.has(part)) wrong.add(part);
    }
  }
  if (wrong.size) throw new Error(`The page of an app by itself loads all of Alto's window for ${[...wrong].join(", ")}. Give it a file of its own (askedInMini in vite.config.ts), or, if its start never does, a line in WITH_THE_WINDOW (scripts/build/mini.ts).`);
}

async function withinBudget(html: string, bundle: Rolldown.OutputBundle): Promise<void> {
  // Each file as it is now: the bundle may change after this.
  const made = [...new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]!))].map((name) => {
    const file = bundle[name];
    if (!file) throw new Error(`alto-mini: ${name} isn't in the build.`);
    return { name, small: squeezed(Buffer.from(file.type === "chunk" ? file.code : file.source)), modules: file.type === "chunk" ? { ...file.modules } : {} };
  });
  const files = await Promise.all(made.map(async ({ small, ...f }) => ({ ...f, bytes: (await small).length })));
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`;
  console.log(`  An app by itself starts with ${kb(total)} (at most ${kb(BUDGET)})`);
  if (total <= BUDGET) return;
  const largest = files.flatMap((f) => Object.entries(f.modules)).sort(([, a], [, b]) => b.renderedLength - a.renderedLength).slice(0, 25);
  throw new Error(`The page of an app by itself starts with ${kb(total)}, over its ${kb(BUDGET)} (scripts/build/mini.ts BUDGET). Load what it doesn't need at once later.\n${files.map((f) => `  ${kb(f.bytes)}  ${f.name}`).join("\n")}\nThe largest in it, unpacked:\n${largest.map(([id, m]) => `  ${kb(m.renderedLength)}  ${id.replace(join(import.meta.dirname, "../.."), "")}`).join("\n")}`);
}
