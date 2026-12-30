// A page of its own with its words already in it, beside the landing page's (explore/index.html): for whoever reads it
// without running scripts, as a search engine or a provider's review of a sign-in may. The worker serves it, or puts its
// words in the shell's page (the Worker's landingPage, withWords). The privacy policy and the terms and the
// docs are made with it when the landing page is built.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EXPLORE_THEME } from "../startup.ts";

export const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Writes `out`/explore/<name>.html. `article`: an <article> with the page's words. `image`: what a site shows for a link to it, 1200 by 630, in place of Alto's. */
export function writeWords(out: string, name: string, { title, description, article, image, modules }: { title: string; description?: string; article: string; image?: { url: string; alt: string }; modules?: string[] }): void {
  const page = readFileSync(join(out, "explore/index.html"), "utf8");
  let own = page
    .replaceAll("<title>Alto</title>", () => `<title>${escape(title)} · Alto</title>`)
    .replace('<div id="root"></div>', () => `<div id="root"><main>${article}</main></div>`);
  if (name === "docs" || name.startsWith("docs/")) own = own.replace("<head>", () => `<head><script>${EXPLORE_THEME}</script>`);
  if (modules?.length) own = own.replace("</head>", () => modules.map((src) => `<link rel="modulepreload" crossorigin href="/${escape(src)}">`).join("") + "</head>");
  if (description) own = own.replace(/(<meta (?:name|property)="(?:og:)?description" content=")[^"]*/g, (_, start: string) => start + escape(description)).replace(/(<meta property="og:title" content=")[^"]*/, (_, start: string) => start + escape(title));
  if (image) own = own.replace(/(<meta property="og:image" content=")[^"]*/, (_, start: string) => start + escape(image.url)).replace(/(<meta property="og:image:alt" content=")[^"]*/, (_, start: string) => start + escape(image.alt));
  if (!own.includes(article) || !own.includes(`${escape(title)} · Alto`)) throw new Error("explore/index.html has no title or root to put a page's words in");
  const file = join(out, `explore/${name}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, own);
}
