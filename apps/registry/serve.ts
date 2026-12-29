// The registry's items as files of the dashboard's: https://alto-os.com/r/<piece>.json, registry.json, which lists them,
// and the pictures the examples show. Written as the dashboard is built, so they are the kit as it is on main.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runnerImport, type Plugin } from "vite";
import { registry } from "./registry.ts";

/** Styles aren't rendered, so each is empty. */
const noStyles: Plugin = { name: "no-styles", enforce: "pre", resolveId: (id) => (id.endsWith(".css") ? "\0no-styles" : undefined), load: (id) => (id === "\0no-styles" ? "" : undefined) };

/** The pieces a server can't render (render.tsx), and why. */
async function unrendered(): Promise<string[]> {
  const { module } = await runnerImport<typeof import("./render.tsx")>(join(import.meta.dirname, "render.tsx"), { configFile: false, mode: "production", plugins: [noStyles] });
  return module.failed;
}

/** What is wrong with the pieces, for who lands them (check.ts). */
export const problems = async (): Promise<string[]> => [...(await registry()).left, ...(await unrendered())];

/** Loud, and no more: a piece must never hold back a deploy, which has everybody's fixes in it. */
const warn = (what: string, lines: string[]) => lines.length && console.error(`\n!!! REGISTRY: ${what}\n${lines.map((l) => `!!!   ${l}`).join("\n")}\n`);

export function altoRegistry(): Plugin {
  let outDir = "";
  return {
    name: "alto-registry",
    apply: "build",
    configResolved(config) {
      outDir = join(resolve(config.root, config.build.outDir), "r");
    },
    // After the bundle, as the apps' icons are (scripts/apps/app-icons.ts): the service worker keeps none of it.
    async writeBundle() {
      try {
        await write();
        warn("these pieces are served, but a server (Next.js) can't render them:", await unrendered());
      } catch (e) {
        warn("not all of it is served:", [String(e)]);
      }
    },
  };

  async function write() {
    const { left, items, pictures } = await registry();
    mkdirSync(join(outDir, "pictures"), { recursive: true });
    for (const item of items) writeFileSync(join(outDir, `${item.name}.json`), JSON.stringify(item));
    const list = items.map(({ $schema: _, files, ...item }) => ({ ...item, files: files.map(({ content: _, ...file }) => file) }));
    writeFileSync(join(outDir, "registry.json"), JSON.stringify({ $schema: "https://ui.shadcn.com/schema/registry.json", name: "alto", homepage: "https://alto-os.com", items: list }));
    for (const [name, file] of pictures) copyFileSync(file, join(outDir, "pictures", name));
    warn("these pieces aren't served:", left);
  }
}
