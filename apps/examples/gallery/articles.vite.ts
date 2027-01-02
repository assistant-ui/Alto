import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Plugin } from "vite";
import { docTitle, publicMarkdown } from "./doc-names.ts";

// The gallery loads article titles first. The bodies, sandbox spec and Bakeoff kit use ?raw.
export const articles: Plugin = {
  name: "examples-articles",
  enforce: "pre",
  load(id) {
    // A screenshot with the size its PNG header says, so a link to a heading under it goes there before it has loaded.
    if (id.endsWith(".png?screen")) {
      const file = id.slice(0, id.indexOf("?"));
      this.addWatchFile(file);
      const png = readFileSync(file);
      return `import src from ${JSON.stringify(`./${basename(file)}?url`)}; export default {src, width: ${png.readUInt32BE(16)}, height: ${png.readUInt32BE(20)}}`;
    }
    const raw = id.endsWith(".md?raw") && id.includes("/examples/gallery/api/");
    if (!raw && !id.endsWith(".md?article")) return;
    const file = id.slice(0, id.indexOf("?"));
    this.addWatchFile(file);
    const text = publicMarkdown(readFileSync(file, "utf8"), file);
    if (raw) return `export default ${JSON.stringify(text)}`;
    const title = docTitle(text, file);
    const body = `./${basename(file)}?raw`;
    return `export default {title: ${JSON.stringify(title)}, read: () => import(${JSON.stringify(body)}).then(m => m.default)}`;
  },
};
