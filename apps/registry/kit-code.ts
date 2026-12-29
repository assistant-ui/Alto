// The kit's source as a file of the app's own, /kit-code.json, for its assistant to read (src/kit-code.ts): the files of
// each of the registry's items, by where they land, by the item's name, and the items it needs. Made from registry.ts, as what installs is.
// The styles aren't in it: the page has them.
import type { Plugin } from "vite";
import { registry } from "./registry.ts";

export type KitCode = Record<string, { files: Record<string, string>; uses: string[] }>;

/** The logos are only drawings, and a third of it all. */
const LEFT_OUT = ["kit-styles", "kit-logos"];

async function make(): Promise<string> {
  const { items } = await registry();
  const kept = items.filter((item) => !LEFT_OUT.includes(item.name));
  const code: KitCode = Object.fromEntries(
    kept.map((item) => [
      item.name,
      {
        files: Object.fromEntries(item.files.map((f) => [f.target.replace("@components/alto/", ""), f.content])),
        uses: item.registryDependencies.map((url) => /([^/]+)\.json$/.exec(url)![1]!).filter((name) => !LEFT_OUT.includes(name)),
      },
    ]),
  );
  return JSON.stringify(code);
}

export function kitCode(): Plugin {
  return {
    name: "registry-kit-code",
    configureServer(server) {
      let made: Promise<string> | undefined;
      server.middlewares.use((req, res, next) => {
        if (req.url !== "/kit-code.json") return next();
        (made ??= make()).then((json) => (res.setHeader("content-type", "application/json"), res.end(json)), next);
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: "kit-code.json", source: await make() });
    },
  };
}
