// Tailwind makes a utility only for a word it finds in the source. A utility written straight against a template's
// ${…} or right after its } ("object-cover${small ? …}", "}text-ui") is no such word, so its rule is never made and
// the element quietly goes without it. This finds every word glued to ${ or } in the shell's and the kit's sources and
// fails on any that Tailwind's design system (the shell's src/tailwind.css) knows as a utility. Exits 1 naming each.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { __unstable__loadDesignSystem } from "tailwindcss";

const root = join(import.meta.dirname, "../..");
const css = join(root, "workers/dashboard/src/tailwind.css");
const twDir = dirname(createRequire(css).resolve("tailwindcss/package.json"));
// A package's stylesheet, from the file that imports it: a package of styles alone names it under "style", which require doesn't read.
const styleOf = (id, base) => {
  const require = createRequire(join(base, "_.css"));
  try {
    return require.resolve(id);
  } catch (e) {
    const dir = require.resolve.paths(id).map((d) => join(d, id)).find((d) => existsSync(join(d, "package.json")));
    const style = dir && JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).exports?.["."]?.style;
    if (!style) throw e;
    return join(dir, style);
  }
};
const ds = await __unstable__loadDesignSystem(readFileSync(css, "utf8"), {
  base: dirname(css),
  loadStylesheet: async (id, base) => {
    const path = id.startsWith("tailwindcss/") ? join(twDir, id.slice("tailwindcss/".length)) : id.startsWith(".") ? join(base, id) : styleOf(id, base);
    return { path, base: dirname(path), content: readFileSync(path, "utf8") };
  },
});

const files = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) files.push(p);
  }
};
walk(join(root, "workers/dashboard/src"));
walk(join(root, "packages/ui/src/kit"));

const found = [];
for (const f of files) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/([^\s`"'{}$]+)\$\{|\}([^\s`"'{}$)(;,.:?]+[^\s`"'{}$;,]*)/g)) {
    const word = m[1] ?? m[2];
    if (!/[a-z]/.test(word)) continue;
    found.push({ word, file: f, at: m.index });
  }
}
const css2 = ds.candidatesToCss([...new Set(found.map((x) => x.word))]);
const isUtility = new Map([...new Set(found.map((x) => x.word))].map((w, i) => [w, css2[i] != null]));
let bad = 0;
for (const x of found) {
  if (!isUtility.get(x.word)) continue;
  const text = readFileSync(x.file, "utf8");
  const line = text.slice(0, x.at).split("\n").length;
  console.error(`${relative(root, x.file)}:${line}: "${x.word}" is a Tailwind utility written against \${ or }: put a space between them, or Tailwind never makes it`);
  bad++;
}
process.exit(bad ? 1 : 0);
