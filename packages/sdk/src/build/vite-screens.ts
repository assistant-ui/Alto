import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ResolvedConfig, Rolldown, ViteDevServer } from "vite";
import { prepareScreens, type Screen } from "./screens.ts";

export type ViteScreen = Screen<{ html: string }>;

/** Keep named entries named. Vite uses an HTML file's actual path for the built page, regardless of its key. */
function addPages(root: string, input: Rolldown.InputOption = [], pages: string[]) {
  const missing = new Set(pages);
  const keep = (file: string) => {
    // Vite accepts both root-relative entries and paths from the build's working directory.
    const local = resolve(root, file);
    const page = pages.includes(local) ? local : resolve(file);
    return !pages.includes(page) || missing.delete(page);
  };
  const entries = typeof input === "string" ? [input] : input;
  const result = Array.isArray(entries) ? entries.filter(keep) : Object.fromEntries(Object.entries(entries).filter(([, file]) => keep(file)));
  let i = 0;
  for (const page of missing) {
    if (Array.isArray(result)) result.push(page);
    else {
      while (Object.hasOwn(result, `alto${i}`)) i++;
      result[`alto${i++}`] = page;
    }
  }
  return result;
}

const outside = (file: string) => isAbsolute(file) || file === ".." || file.startsWith(".." + sep);

/** Once Vite has resolved the root, publicDir and the app's own inputs, before it starts the client build. */
export function viteScreens(config: ResolvedConfig, entries?: readonly ViteScreen[]) {
  if (!entries?.length) return;
  const { root, publicDir } = config;
  const client = config.environments.client;
  const pages = [resolve(root, "index.html")];
  const entriesByPath = entries.map(({ html, ...options }) => {
    if (typeof html !== "string") throw new Error("Each screen needs an html filename relative to the Vite root.");
    const name = relative(root, resolve(root, html));
    if (isAbsolute(html) || outside(name) || !name.endsWith(".html")) throw new Error(`Screen "${html}" must be a relative .html file inside the Vite root (${root}).`);
    const path = ("/" + name.split(sep).join("/")).replace(/\/index\.html$/, "/");
    return { ...options, path, html: name };
  });
  const screens = prepareScreens(entriesByPath);

  const realRoot = realpathSync(root);
  const publicIndexes = new Set<string>();
  for (const { html, path } of entriesByPath) {
    const file = resolve(root, html);
    const copy = publicDir && (config.command === "serve" || client.build.copyPublicDir) && resolve(publicDir, html);
    const page = copy && statSync(copy, { throwIfNoEntry: false })?.isFile() ? copy : file;
    if (!statSync(page, { throwIfNoEntry: false })?.isFile()) throw new Error(`Screen "${html}" was not found. Looked for ${file}${copy ? ` and ${copy}` : ""}.`);
    if (outside(relative(realRoot, realpathSync(page)))) throw new Error(`Screen "${html}" resolves outside the Vite root (${root}).`);
    if (page === file) pages.push(file);
    else if (path.endsWith("/")) publicIndexes.add(path.slice(1));
  }
  if (config.command === "build") {
    const options = client.build.rolldownOptions;
    options.input = addPages(root, options.input ?? client.input, pages);
  }
  return { ...screens, publicIndexes };
}

/** Serve the files by their bundle paths. Read the app's own manifest afresh on each request. */
export function serveScreens(server: ViteDevServer, screens: ReturnType<typeof viteScreens>, manifest: (path: string) => string | undefined) {
  // The local LiveWorker stub reads the same declarations as the page.
  if (screens) Object.assign(server, { altoScreens: screens.merge });
  const base = server.config.base;
  server.middlewares.use((req, res, next) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith(base)) return next();
    const path = url.pathname.slice(base.length);
    // Vite tries a directory's index.html under root, but only the exact filename in public/.
    if (screens?.publicIndexes.has(path)) {
      req.url = url.pathname + "index.html" + url.search;
      return next();
    }
    const schema = screens?.files.get(path);
    if (schema) {
      res.setHeader("Content-Type", "application/json");
      return void res.end(schema);
    }
    const source = manifest(path);
    if (source === undefined) return next();
    res.setHeader("Content-Type", "application/manifest+json");
    res.end(screens ? screens.merge(source) : source);
  });
}
