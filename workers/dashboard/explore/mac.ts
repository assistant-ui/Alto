// Alto for Mac's page (alto-for-mac.tsx), as a page of its own beside the landing page's (explore/mac.html), with its words in for
// whoever reads it without running scripts, and its picture for a link to it (words.ts).
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { MAC_NEEDS, MAC_NOTE, MAC_TEXT, MAC_TITLE } from "./mac-words.ts";
import { writeWords } from "./words.ts";

export function mac(): Plugin {
  let out = "";
  return {
    name: "alto-mac",
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    writeBundle(_, bundle) {
      if (!bundle["explore/index.html"]) return;
      writeWords(out, "mac", {
        title: MAC_TITLE,
        description: MAC_TEXT,
        article: `<article class="ex-prose ex-legal"><h1>${MAC_TITLE}</h1><p>${MAC_TEXT}</p><p>${MAC_NEEDS}.</p><p>${MAC_NOTE}</p></article>`,
        image: { url: "https://alto-os.com/explore/mac/preview.png", alt: "Alto for Mac: Alto in a window of its own." },
      });
    },
  };
}
