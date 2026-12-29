import { join, resolve } from "node:path";
import { createServer, normalizePath, type Plugin } from "vite";
import { reactShim } from "../../packages/sdk/src/build/backend-build.ts";
import { inBackendPackage } from "../apps/backend.ts";
import type { backendModules } from "../../workers/cloud/runtime.ts";

const repo = resolve(import.meta.dirname, "../..");

export type StubPage = { className?: string; startPage: boolean };

export async function stubServer(app: string, page: StubPage, shellDoor: Plugin, doors: Plugin) {
  // The platform's module (alto.js) around the app's (app.js), as backendModules() makes them.
  let modules: ReturnType<typeof backendModules>;
  const facetModules: Plugin = {
    name: "app-stub-facet",
    resolveId: (id, importer) => (id === "virtual:app-stub" ? "\0app-stub/alto.js" : importer === "\0app-stub/alto.js" && id.startsWith("./") && modules[id.slice(2)] ? "\0app-stub/" + id.slice(2) : null),
    load: (id) => (id.startsWith("\0app-stub/") ? modules[id.slice("\0app-stub/".length)].js : null),
  };
  const cloudflareWorkers: Plugin = {
    name: "app-stub-cloudflare",
    enforce: "pre",
    resolveId: (id) => (id === "cloudflare:workers" ? join(repo, "packages/host-kit/cloudflare-workers.ts") : null),
  };

  // @alto-os/sdk's ask(), the one way a page asks Alto's shell, offers each ask to the stub client's stand-ins first
  // (window.altoStub.ask): Alto's connections, whichever of the client's calls asks (alto.github.fetch, say).
  // Vite's ids are forward-slashed on every OS.
  const clientIndex = normalizePath(join(repo, "packages/sdk/src/page/shell-ask.ts"));
  const shellAsks: Plugin = {
    name: "app-stub-asks",
    enforce: "post",
    transform(code, id) {
      if (id.split("?")[0] !== clientIndex) return null;
      const at = "\nexport function ask(";
      if (code.split(at).length !== 2) throw new Error(`app-stub: no one ask() in ${clientIndex} to stand in for.`);
      return `${code.replace(at, "\nfunction shellAsk(")}
export function ask(type, data = {}, ...rest) {
  return globalThis.altoStub?.ask(type, data) ?? shellAsk(type, data, ...rest);
}
`;
    },
  };

  const server = await createServer({
    configFile: join(repo, "apps", app, "vite.config.ts"),
    // Its own deps cache: two stubs in one run (a page and a file it shows) would each re-optimize the other's.
    cacheDir: join(repo, "node_modules/.vite", `app-stub-${app}`),
    logLevel: "warn",
    server: { strictPort: false },
    resolve: { alias: [{ find: /^@alto-os\/sdk$/, replacement: join(repo, "scripts/app-stub/client.ts") }] },
    define: { __ALTO_STUB__: JSON.stringify(page satisfies StubPage) },
    plugins: [reactShim(inBackendPackage), cloudflareWorkers, facetModules, shellAsks, shellDoor, ...(page.className ? [doors] : [])],
  });

  const loadBackend = (sources: typeof modules) => {
    modules = sources;
    return server.ssrLoadModule("virtual:app-stub");
  };
  return { server, loadBackend };
}
