// Styles for one place in Alto's shell. Explore's (../src/pages/explore.tsx imports them with ?scoped; ../vite.config.ts): the landing
// page's own files, as they are, with every rule inside @scope (.explore-page). They draw that page in the shell as they
// draw the landing page, and reach nothing else of the shell. What a rule says of the document (:root, html, body, #root)
// it says of the page's element; <main> is its .ex-main; and the theme ([data-theme]) is read from the page's element
// too. @keyframes, @font-face and @property stay outside: a scope holds no such rule.
// And the kit's (?scoped=app-info), inside .app-info, for the panel beside Explore, which is Library's
// (../src/apps/catalog/explore-info.tsx), and so on: each ?scoped= import names the class it is kept inside. An app follows the system's theme, where the shell has its own (<html data-theme>):
// what is for a dark system is there for a dark shell. Its @imports are left out: each file is imported by itself.
import type { Plugin } from "vite";

const ROOT = ".explore-page";
const DARK = /^@media \(prefers-color-scheme: dark\)$/;
const DOCUMENT = /^(?::root|html|body|#root)(?![\w-])/;

function selector(one: string): string {
  const s = one.trim();
  if (DOCUMENT.test(s)) return s.replace(DOCUMENT, ":scope");
  if (s.startsWith("[data-theme")) return `:scope${s}`;
  return s.replace(/^main(?![\w-])/, ".ex-main");
}

/** Where `css` from `i` next has one of `stops` outside a string and outside brackets, or its end. */
function next(css: string, i: number, stops: string): number {
  let depth = 0;
  let quote = "";
  for (; i < css.length; i++) {
    const c = css[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (!depth && stops.includes(c)) return i;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
  }
  return i;
}

/** The `}` that closes the `{` at `open`. */
function close(css: string, open: number): number {
  let level = 0;
  for (let i = open; i < css.length; i = next(css, i + 1, "{}")) {
    if (css[i] === "{") level++;
    else if (css[i] === "}" && --level === 0) return i;
  }
  throw new Error("scoped-css: a { is never closed");
}

/** `dark`: takes what is for a dark system, and answers what is put in its place. */
function rules(css: string, dark?: (inside: string) => string): { inside: string; outside: string } {
  let inside = "";
  let outside = "";
  for (let i = 0; i < css.length; ) {
    const end = next(css, i, "{;");
    const prelude = css.slice(i, end).trim();
    if (end >= css.length) {
      if (prelude) throw new Error(`scoped-css: "${prelude.slice(0, 40)}" has no rule`);
      break;
    }
    if (css[end] === ";") {
      // @import, @charset, a list of layers.
      if (!(dark && prelude.startsWith("@import"))) outside += `${prelude};\n`;
      i = end + 1;
      continue;
    }
    const last = close(css, end);
    const body = css.slice(end + 1, last);
    i = last + 1;
    if (/^@(?:-webkit-)?keyframes\b|^@font-face\b|^@property\b/.test(prelude)) outside += `${prelude} {${body}}\n`;
    else if (dark && DARK.test(prelude)) {
      const within = rules(body);
      outside += within.outside;
      inside += dark(within.inside);
    } else if (/^@(?:media|supports|container|layer|starting-style)\b/.test(prelude)) {
      if (dark && body.includes("prefers-color-scheme: dark")) throw new Error("scoped-css: a dark theme inside another rule is not known here");
      const within = rules(body);
      outside += within.outside;
      inside += `${prelude} {\n${within.inside}}\n`;
    } else if (prelude.startsWith("@")) throw new Error(`scoped-css: ${prelude.split(/\s/)[0]} is not known here`);
    else {
      const list: string[] = [];
      for (let at = 0; at <= prelude.length; ) {
        const comma = next(prelude, at, ",");
        list.push(selector(prelude.slice(at, comma)));
        at = comma + 1;
      }
      inside += `${list.join(", ")} {${body}}\n`;
    }
  }
  return { inside, outside };
}

/** `at`: the class of the element it is kept in, for an app's own styles. */
export function scopeCss(css: string, at?: string): string {
  const root = at ? `.${at}` : ROOT;
  // A dark rule stays where it was among the others, in a scope of its own.
  const dark = at ? (inside: string) => `}\n@scope (:root[data-theme="dark"] ${root}) {\n${inside}}\n@scope (${root}) {\n` : undefined;
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  // Nor does it say that it goes with the system's theme.
  const { inside, outside } = rules(at ? plain.replace(/\bcolor-scheme: light dark;/g, "") : plain, dark);
  return `${outside}@scope (${root}) {\n${inside}}\n`;
}

/** Every stylesheet imported with ?scoped, before Vite reads it as CSS. */
export const scopedCss: Plugin = {
  name: "alto:scoped-css",
  enforce: "pre",
  transform(code, id) {
    const scoped = /\.css\?(?:.*&)?scoped(?:=([\w-]+))?(?:&|$)/.exec(id);
    return scoped ? { code: scopeCss(code, scoped[1]), map: null } : null;
  },
};
