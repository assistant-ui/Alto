// The files of the app's own that a sandbox (frame.tsx) needs, for every app that shows one. Where it is shown, as
// it is written, and what its React files run on (react.ts), which loads when one first runs:
//
//   /frame.html           frame.html, which says why it isn't built by Vite.
//   /sandbox-packages.js  react-frame.ts with React, UI SDK and @hugeicons/react inside, one classic script: the
//                         frame it is written into has an origin of its own, and can load nothing from this one.
//   /sandbox-icons.json   every icon of @hugeicons/core-free-icons, { icons, names }: `names` says which of `icons`
//                         a name is, as many are two names of one. The page picks out the ones the files name.
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "esbuild-wasm";
import type { Plugin } from "vite";

const require = createRequire(import.meta.url);

/** Every module of UI SDK's a file can import: its package's exports. */
const uiSdk = () =>
  Object.keys(JSON.parse(readFileSync(require.resolve("@ui-sdk/react/package.json"), "utf8")).exports as object)
    .filter((path) => path !== "." && !path.endsWith(".json"))
    .map((path) => `@ui-sdk/react${path.slice(1)}`);

/** What one app's sandboxes have beside the rest: `packages` the kit has, and `with`, a file of the app's own that runs in each frame. */
export type More = { packages?: string[]; with?: string };

async function packages(more: More): Promise<string> {
  const ids = ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "@hugeicons/react", ...uiSdk(), ...(more.packages ?? [])];
  const contents = `import { start } from "./react-frame";\n${more.with ? `import ${JSON.stringify(more.with)};\n` : ""}${ids.map((id, i) => `import * as m${i} from "${id}";`).join("\n")}\nstart({ ${ids.map((id, i) => `"${id}": m${i}`).join(", ")} });`;
  const made = await build({ stdin: { contents, resolveDir: import.meta.dirname, loader: "ts" }, jsx: "automatic", nodePaths: [resolve(import.meta.dirname, "../../../packages/ui/node_modules")], bundle: true, write: false, format: "iife", target: "es2022", minify: true, legalComments: "none", define: { "process.env.NODE_ENV": '"production"' } });
  return made.outputFiles[0]!.text;
}

async function icons(): Promise<string> {
  const all = Object.entries(await import("@hugeicons/core-free-icons")).filter(([, icon]) => Array.isArray(icon));
  const unique = [...new Set(all.map(([, icon]) => icon))];
  const at = new Map(unique.map((icon, i) => [icon, i]));
  return JSON.stringify({ icons: unique, names: Object.fromEntries(all.map(([name, icon]) => [name, at.get(icon)])) });
}

const frame = () => readFile(resolve(import.meta.dirname, "frame.html"), "utf8");

export function sandboxPackages(more: More = {}): Plugin {
  const FILES = { "frame.html": { type: "text/html", make: frame }, "sandbox-packages.js": { type: "text/javascript", make: () => packages(more) }, "sandbox-icons.json": { type: "application/json", make: icons } };
  return {
    name: "alto-sandbox-packages",
    configureServer(server) {
      const page = resolve(import.meta.dirname, "react-frame.ts");
      // Vite watches the app's own folder alone.
      server.watcher.add(page);
      for (const [name, { type, make }] of Object.entries(FILES)) {
        let made: Promise<string> | undefined;
        if (name.endsWith(".js")) server.watcher.on("change", (path) => [page, more.with].includes(path) && (made = undefined));
        server.middlewares.use(`/${name}`, (_req, res, next) => {
          (made ??= make()).then((text) => (res.setHeader("content-type", type), res.end(text)), next);
        });
      }
    },
    async generateBundle() {
      await Promise.all(Object.entries(FILES).map(async ([fileName, { make }]) => this.emitFile({ type: "asset", fileName, source: await make() })));
    },
  };
}
