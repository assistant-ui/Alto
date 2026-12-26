// The privacy policy and the terms (legal/*.md), at /privacy and /terms for anyone (pages.ts): made into HTML when the
// page is built, as the module "virtual:legal" for the page, and each as a page of its own beside the landing page's
// (explore/privacy.html, explore/terms.html), which already holds the words (words.ts).
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Marked } from "marked";
import type { Plugin } from "vite";
import { writeWords } from "./words.ts";

const ID = "virtual:legal";
const NAMES = ["privacy", "terms"] as const;
const file = (name: string) => join(import.meta.dirname, "legal", `${name}.md`);

function read(name: string) {
  const text = readFileSync(file(name), "utf8");
  return { title: /^# (.+)$/m.exec(text)![1]!, html: new Marked().parse(text) as string };
}

export function legal(): Plugin {
  let out = "";
  return {
    name: "alto-legal",
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    resolveId: (id) => (id === ID ? "\0" + ID : undefined),
    load(id) {
      if (id !== "\0" + ID) return;
      for (const name of NAMES) this.addWatchFile(file(name));
      return `export default ${JSON.stringify(Object.fromEntries(NAMES.map((name) => [name, read(name)])))};\n`;
    },
    writeBundle(_, bundle) {
      if (!bundle["explore/index.html"]) return;
      for (const name of NAMES) {
        const { title, html } = read(name);
        writeWords(out, name, { title, article: `<article class="ex-prose ex-legal">${html}</article>` });
      }
    },
  };
}
