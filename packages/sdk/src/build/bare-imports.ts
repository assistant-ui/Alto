// What a hand-written page can't load: a module imported by its package's name, with no import map to say where it is.
// pack() warns of it, since the page then stays as its HTML is, and only the browser's console says why. Node only.

import { attribute, pageTags } from "../../../app-bundle/src/page-tags.ts";

const IMPORT = /(?:(?:import|export)\b[^'"`;()]*?\bfrom|import)\s*["']([^"'\n]+)["']/y;

/** Where the code at or after `at` goes on, past blanks, semicolons and comments. */
function afterComments(code: string, at: number): number {
  for (;;) {
    const line = code.startsWith("//", at);
    if (line || code.startsWith("/*", at)) {
      const end = code.indexOf(line ? "\n" : "*/", at + 2);
      if (end < 0) return code.length;
      at = end + (line ? 1 : 2);
    } else if (/[\s;]/.test(code.charAt(at))) at++;
    else return at;
  }
}

/** The imports and re-exports a module starts with. One further down isn't looked for: it may be text the app shows. */
function* starting(code: string) {
  for (let at = afterComments(code, 0); ; ) {
    IMPORT.lastIndex = at;
    const found = IMPORT.exec(code);
    if (!found) return;
    yield found[1]!;
    at = afterComments(code, at + found[0].length);
  }
}

/** The first import by name that the page `html` reaches from its module scripts: which file has it, and the name. `text` reads a file of the bundle. */
export function bareImport(html: string, text: (path: string) => string | undefined): { file: string; name: string } | undefined {
  const scripts = pageTags(html).filter((tag) => tag.name === "script").map(({ attributes, text }) => ({ attributes, inline: text ?? "", type: attribute(attributes, "type")?.toLowerCase() }));
  if (scripts.some(({ type }) => type === "importmap")) return undefined;
  const seen = new Set<string>();
  const within = (code: string, path: string): { file: string; name: string } | undefined => {
    for (const name of starting(code)) {
      if (/^\.{0,2}\//.test(name)) {
        const found = load(name, path);
        if (found) return found;
      } else if (!URL.canParse(name)) return { file: path.slice(1), name };
    }
    return undefined;
  };
  const load = (src: string, from: string) => {
    const url = new URL(src, `https://bundle.invalid${from}`);
    if (url.host !== "bundle.invalid" || seen.has(url.pathname)) return undefined;
    seen.add(url.pathname);
    const code = text(url.pathname);
    return code === undefined ? undefined : within(code, url.pathname);
  };
  for (const { attributes, inline, type } of scripts) {
    if (type !== "module") continue;
    const src = attribute(attributes, "src");
    const found = src !== undefined ? load(src, "/index.html") : within(inline, "/index.html");
    if (found) return found;
  }
  return undefined;
}
