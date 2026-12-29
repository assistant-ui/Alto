// The kit in an app that has no build step: the two files every app made in Alto starts with. /kit.css is the kit's own
// CSS (packages/ui/src/kit), as far as the design guide the assistant reads uses it (skills/design.md): the classes in its
// examples, no others. /icons.svg is the Hugeicons it names. So a change to the kit is in the next app made, and a guide
// that names a class or an icon that isn't there fails the build. Geist is not in them: Alto serves its files on every
// app's origin (packages/ui/vite.js).
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const ROOT = resolve(import.meta.dirname, "../..");
const KIT = join(ROOT, "packages/ui/src/kit/all.css");
const PLAIN = join(ROOT, "packages/ui/src/kit/plain.css");
const GUIDE = join(ROOT, "workers/dashboard/src/lib/skills/design.md");

type Rule = { head: string; body: string | Rule[] };

/** Where the brace opened at `from` closes. The kit's strings hold no braces. */
function closing(css: string, from: number): number {
  for (let i = from, level = 0; i < css.length; i++) {
    if (css[i] === "{") level++;
    else if (css[i] === "}" && --level === 0) return i;
  }
  throw new Error("app-kit: a { is never closed");
}

/** The rules of a stylesheet without comments. */
function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  for (let i = 0; ; ) {
    const open = css.indexOf("{", i);
    if (open < 0) return rules;
    const end = closing(css, open);
    // What ends in a semicolon before it is an @import, which `read` has followed.
    const head = css.slice(i, open).split(";").pop()!.trim().replace(/\s+/g, " ");
    const body = css.slice(open + 1, end);
    rules.push({ head, body: /^@(media|supports|container|starting-style)\b/.test(head) ? rulesOf(body) : body.trim() });
    i = end + 1;
  }
}

/** A stylesheet with the ones it imports in their places, less their comments. A package's stay out: they are for components. */
function read(file: string, files: string[]): string {
  files.push(file);
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@import\s+"([^"]+)";/g, (_, path: string) => (path.startsWith(".") ? read(join(dirname(file), path), files) : ""));
}

/** A list split at the commas outside of parentheses. */
function split(list: string): string[] {
  const parts = [""];
  let level = 0;
  for (const c of list) {
    if (c === "(") level++;
    if (c === ")") level--;
    if (c === "," && !level) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts.map((p) => p.trim());
}

const classes = (selector: string) => [...selector.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map((m) => m[1]!);

/** A selector with only what `has` knows in its :is() lists, or nothing when it needs a class that isn't known. */
function known(selector: string, has: Set<string>): string | undefined {
  let gone = false;
  const kept = selector.replace(/:is\(([^()]*)\)/g, (_, list: string) => {
    const left = split(list).filter((one) => classes(one).every((c) => has.has(c)));
    gone ||= !left.length;
    return `:is(${left.join(", ")})`;
  });
  // What it is not may be anything.
  return !gone && classes(kept.replace(/:not\([^()]*\)/g, "")).every((c) => has.has(c)) ? kept : undefined;
}

function pick(rules: Rule[], has: Set<string>): Rule[] {
  return rules.flatMap(({ head, body }): Rule[] => {
    if (typeof body !== "string") {
      const within = pick(body, has);
      return within.length ? [{ head, body: within }] : [];
    }
    if (head.startsWith("@")) return [{ head, body }];
    const selectors = split(head).flatMap((s) => known(s, has) ?? []);
    return selectors.length ? [{ head: selectors.join(",\n"), body }] : [];
  });
}

const write = (rules: Rule[], pad = ""): string =>
  rules
    .map(({ head, body }) => {
      const inside = typeof body !== "string" ? write(body, `${pad}  `) : /[{}]/.test(body) ? `${pad}  ${body}` : body.split(/;\s*(?=[-\w]+\s*:|$)/).filter((d) => d.trim()).map((d) => `${pad}  ${d.trim().replace(/\s*\n\s*/g, " ")};`).join("\n");
      return `${pad}${head.replace(/\n/g, `\n${pad}`)} {\n${inside}\n${pad}}`;
    })
    .join("\n");

/** The kit's CSS with one name for each token, `--surface`, where the kit has `--kit-surface` too, for Alto's shell. Its theme is the system's. */
function ownTokens(rules: Rule[]): Rule[] {
  return rules.flatMap(({ head, body }): Rule[] => {
    if (head === ':root[data-theme="dark"]') return [];
    const to = head === ':root:not([data-theme="light"])' ? ":root" : head;
    if (typeof body !== "string") return [{ head: to, body: ownTokens(body) }];
    return [{ head: to, body: body.replace(/(--[\w-]+)\s*:\s*var\(--kit-([\w-]+)\);/g, (all, name: string, kit: string) => (name === `--${kit}` ? "" : all)).replaceAll("--kit-", "--").trim() }];
  });
}

const HEAD = `/*
 * Alto's kit: the tokens, light and dark, and the pieces. Made from the kit itself, so don't change it here: give a
 * token another value in /style.css, which comes after it.
 */
`;

function stylesheet(guide: string, files: string[]): string {
  const used = new Set([...guide.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1]!.split(/\s+/)));
  const all = ownTokens(rulesOf(read(KIT, files) + read(PLAIN, files)));
  const named = new Set<string>();
  const note = (rules: Rule[]): void => rules.forEach(({ head, body }) => (typeof body !== "string" ? note(body) : head.startsWith("@") || classes(head).forEach((c) => named.add(c))));
  note(all);
  const missing = [...used].filter((c) => !named.has(c));
  if (missing.length) throw new Error(`skills/design.md uses classes the kit doesn't have: ${missing.join(", ")}`);
  let rules = pick(all, used);
  // What is named only by rules that are gone goes too.
  const styles = write(rules.filter(({ head }) => !/^@(keyframes|property|font-face)/.test(head)));
  rules = rules.filter(({ head }) => {
    const [, name] = /^@(?:keyframes|property)\s+([\w-]+)/.exec(head) ?? [];
    return !name || new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(styles);
  });
  return HEAD + write(rules).replace(/url\("[^"]*\/fonts\/([^"/]+)"\)/g, 'url("/__alto/fonts/$1")') + "\n";
}

type Shape = [tag: string, attributes: Record<string, string | number>];

/** Attributes as SVG has them; a hundredth of a pixel is as fine as a path needs. */
const said = (attributes: [string, string | number][]) =>
  attributes.map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${k === "d" ? String(v).replace(/\d+\.\d{3,}/g, (n) => String(+(+n).toFixed(2))) : v}"`).join(" ");

async function sprite(guide: string): Promise<string> {
  const names = /```icons\n([\s\S]*?)```/.exec(guide)![1]!.trim().split(/\s+/);
  const unknown = [...guide.matchAll(/icons\.svg#([\w-]+)/g)].map((m) => m[1]!).filter((n) => n !== "name" && !names.includes(n));
  if (unknown.length) throw new Error(`skills/design.md uses icons it doesn't list: ${unknown.join(", ")}`);
  const folder = dirname(fileURLToPath(import.meta.resolve("@hugeicons/core-free-icons")));
  const symbols = await Promise.all(
    names.map(async (name) => {
      const file = `${name.replace(/(^|-)(\w)/g, (_, _dash, c: string) => c.toUpperCase())}Icon.js`;
      const { default: shapes } = (await import(join(folder, file))) as { default: Shape[] };
      // What all its shapes share, their line, is said once.
      const shared = Object.entries(shapes[0]![1]).filter(([k, v]) => k !== "d" && k !== "key" && shapes.every(([, a]) => a[k] === v));
      const drawn = shapes.map(([tag, a]) => `<${tag} ${said(Object.entries(a).filter(([k]) => k !== "key" && !shared.some(([s]) => s === k)))}/>`);
      return `<symbol id="${name}" viewBox="0 0 24 24" ${said([...(shared.some(([k]) => k === "fill") ? [] : [["fill", "none"] as [string, string]]), ...shared])}>${drawn.join("")}</symbol>`;
    }),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg">\n${symbols.join("\n")}\n</svg>\n`;
}

/** The kit's files by path, and the ones they were made from. */
export async function makeAppKit(): Promise<{ kit: Record<string, string>; from: string[] }> {
  const from = [GUIDE];
  const guide = readFileSync(GUIDE, "utf8");
  return { kit: { "/kit.css": stylesheet(guide, from), "/icons.svg": await sprite(guide) }, from };
}

/** `virtual:app-kit`: the kit's files by path (workers/dashboard/src/lib/app-kit.d.ts). */
export function appKit(): Plugin {
  const id = "virtual:app-kit";
  return {
    name: "alto-app-kit",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    async load(source) {
      if (source !== `\0${id}`) return;
      const { kit, from } = await makeAppKit();
      for (const file of from) this.addWatchFile(file);
      return `export default ${JSON.stringify(kit)};`;
    },
  };
}
