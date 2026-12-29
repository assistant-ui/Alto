// The kit as a shadcn registry: an item for each of its pieces (apps/kit/shared/pieces.ts) and of the widgets made of them
// (src/widgets), which `npx shadcn add <url>` copies into a project. Made from their own source at each build, so it is
// never behind it.
//
// A piece's item has the example the page shows and needs the kit's modules it is made of, each an item of its own
// (`kit-<module>`). Each import from the kit's index goes to the module that has what it names, so a piece brings only what it needs. Modules that need each other are one item.
// Everything lands in components/alto, and all imports are relative: no alias has to be set up.
import { readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { compile } from "tailwindcss";
import { COMPONENTS, DATA, MOTION } from "../kit/shared/pieces.ts";
import { HOME } from "./src/home.ts";
import { WIDGETS } from "./src/widgets/list.ts";

const REPO = resolve(import.meta.dirname, "../..");
const UI = join(REPO, "packages/ui");
const KIT = join(UI, "src/kit");
const EXAMPLES = join(REPO, "apps/kit/src/examples");
const OURS = join(import.meta.dirname, "src/widgets");
const INDEX = join(KIT, "index.tsx");
const FOLDER = "@components/alto";

export interface Item {
  $schema: string;
  name: string;
  type: "registry:block" | "registry:lib" | "registry:style";
  title: string;
  description: string;
  dependencies: string[];
  registryDependencies: string[];
  files: { path: string; type: "registry:file"; target: string; content: string }[];
}

const json = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
const EXPORTS = json(join(UI, "package.json")).exports as Record<string, unknown>;
const VERSIONS: Record<string, string> = Object.assign({}, ...["package.json", "packages/ui/package.json"].map((f) => {
  const { dependencies, devDependencies, peerDependencies } = json(join(REPO, f));
  return { ...peerDependencies, ...devDependencies, ...dependencies };
}));
const FONTS = ["@fontsource-variable/geist", "@fontsource-variable/geist-mono"];

/** The file an import names, for one of the repo's own; none for a package. */
function fileOf(from: string, spec: string): string | undefined {
  spec = spec.replace(/\?raw$/, "");
  const path = spec.startsWith(".") ? resolve(dirname(from), spec) : spec.startsWith("alto-ui") ? resolve(UI, String(EXPORTS[`.${spec.slice(7)}`])) : undefined;
  if (!path) return;
  for (const end of ["", ".ts", ".tsx"]) {
    try {
      readFileSync(path + end);
      return path + end;
    } catch {
      // The next ending.
    }
  }
  throw new Error(`registry: ${relative(REPO, from)} imports ${spec}, which isn't there.`);
}

const FROM = /(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?"([^"]+)";?/g;
const NAMED = /^(import|export)\s+(type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)";?$/gm;
const names = (list: string) => list.split(",").map((n) => n.trim()).filter(Boolean);
/** A name as its module exports it: "type Toast as T" is Toast. */
const exported = (name: string) => name.replace(/^type\s+/, "").split(/\s+as\s+/)[0]!;

const REEXPORT = /^export\s+(?:type\s+)?(?:\*|\{([^}]*)\})\s+from\s+"(\.[^"]+)";?\n/gm;
const index = readFileSync(INDEX, "utf8");
const declared = (source: string) => [...source.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|class|type|interface)\s+(\w+)/gm)].map((m) => m[1]!);
/** Which file has each of the index's names. */
const HAS = new Map<string, string>();
for (const [, list, spec] of index.matchAll(REEXPORT)) {
  const file = fileOf(INDEX, spec!)!;
  const source = readFileSync(file, "utf8");
  const own = [...declared(source), ...[...source.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}/gm)].flatMap((m) => names(m[1]!).map((n) => n.replace(/^type\s+/, "").split(/\s+as\s+/).at(-1)!))];
  for (const n of list === undefined ? own : names(list).map(exported)) if (!HAS.has(n)) HAS.set(n, file);
}
/** What an example brings of its own: a helper, a small game. Pictures aren't text, so they stay where the items are served. */
const isWidget = (file: string) => file.startsWith(OURS);
const isOwn = (file: string) => isWidget(file) || file.startsWith(join(REPO, "apps/kit/src/"));
const PICTURE = /^import (\w+) from "(\.[^"]+\.(?:jpg|svg))";\n/gm;
/** A file an example takes as text. Only Vite knows `?raw`, so the text itself lands in its place. */
const RAW = /^import (\w+) from "(\.[^"]+)\?raw";\n/gm;
/** An app's icon goes by its app. */
const pictureName = (file: string) => (file.endsWith("/public/icon.svg") ? `${basename(resolve(file, "../.."))}.svg` : relative(EXAMPLES, file).replaceAll("/", "-"));

/** The pieces with CSS of their own, which their components import in the repo. Here it all lands in one pieces.css. */
const PIECES = [...readFileSync(join(KIT, "all.css"), "utf8").matchAll(/@import "\.\/([\w-]+\.css)";/g)].map((m) => m[1]!).filter((name) => name !== "kit.css");

/** A file's name in components/alto, an example's own in its examples folder, a widget's in its widgets folder. */
const landed = (file: string) => file.startsWith(EXAMPLES) ? relative(EXAMPLES, file) : basename(file);
const at = (file: string, from: "kit" | "examples") => `${from === "kit" ? "./" : "../"}${landed(file).replace(/\.tsx?$/, "")}`;

/**
 * A script file with "use client" where it needs it, so that a server page (Next.js) can import it: it calls a hook or
 * what else only a client has, or it hands a function on, which can't go from the server to a client component.
 */
const CLIENT = /\b(?:use[A-Z]\w*|createContext|flushSync)\s*[(<]|\bon[A-Z]\w*(?:=\{|: )|\{(?:\([^)]*\)|\w+) =>/;
const script = (content: string, code = content) => (CLIENT.test(code) ? `"use client";\n\n${content}` : content);

/** A file as it lands: every import from the kit's index split by the module that has what it names. */
function moved(file: string, from: "kit" | "examples") {
  const uses = new Set<string>();
  const own = new Set<string>();
  const pictures = new Set<string>();
  const packages = new Set<string>();
  /** What was an import and is a value here. */
  const consts: string[] = [];
  const code = readFileSync(file, "utf8")
    .replace(/^import "\.\/([\w-]+\.css)";\n/gm, (whole, name: string) => {
      if (dirname(file) !== KIT) return whole;
      if (!PIECES.includes(name)) throw new Error(`registry: ${relative(REPO, file)} imports ${name}, which packages/ui/src/kit/all.css doesn't.`);
      return "";
    })
    .replace(PICTURE, (_, name: string, spec: string) => {
      const picture = fileOf(file, spec)!;
      pictures.add(picture);
      consts.push(`const ${name} = "${HOME}/pictures/${pictureName(picture)}";`);
      return "";
    })
    .replace(RAW, (_, name: string, spec: string) => {
      consts.push(`const ${name} = ${JSON.stringify(readFileSync(fileOf(file, spec)!, "utf8"))};`);
      return "";
    })
    .replace(NAMED, (whole, kind: string, type: string | undefined, list: string, spec: string) => {
      const to = fileOf(file, spec);
      if (to !== INDEX) return whole;
      const by = new Map<string, string[]>();
      for (const n of names(list)) {
        const has = HAS.get(exported(n));
        if (!has) throw new Error(`registry: ${relative(REPO, file)} takes ${n} from the kit's index, which doesn't have it.`);
        by.set(has, [...(by.get(has) ?? []), n]);
      }
      return [...by].map(([has, these]) => (uses.add(has), `${kind} ${type ?? ""}{ ${these.join(", ")} } from "${at(has, from)}";`)).join("\n");
    })
    .replace(FROM, (whole, spec: string) => {
      if (/^\.\.?\//.test(spec) && [...uses].some((u) => at(u, from) === spec)) return whole;
      const to = fileOf(file, spec);
      if (!to) {
        packages.add(spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/"));
        return whole;
      }
      if (isOwn(to)) {
        own.add(to);
        return whole.replace(`"../`, `"./`);
      }
      uses.add(to);
      return whole.replace(`"${spec}"`, `"${at(to, from)}"`);
    });
  uses.delete(file);
  // An import has to stay above what isn't one.
  const lines = code.split("\n");
  const last = lines.reduce((at, l, i) => (/^(import .*;|\} from ".*";)$/.test(l) ? i : at), -1);
  if (consts.length) lines.splice(last + 1, 0, "", ...consts);
  if (file.endsWith(".tsx")) lines.unshift(`import "${from === "kit" ? "./" : "../"}kit.css";`);
  return { source: script(lines.join("\n"), code), uses, own, pictures, packages };
}

const pinned = (packages: Iterable<string>) => [...packages].filter((p) => p !== "react" && p !== "react-dom").sort().map((p) => (VERSIONS[p] && !/^(workspace|catalog|link|file):/.test(VERSIONS[p]!) ? `${p}@${VERSIONS[p]}` : p));
const url = (name: string) => `${HOME}/${name}.json`;
const schema = "https://ui.shadcn.com/schema/registry-item.json";

/** shimmer-text.css as plain CSS. It takes its shimmer from tw-shimmer, a Tailwind plugin, and a project may have no Tailwind. */
async function plain(css: string): Promise<string> {
  const made = await compile(css, {
    loadStylesheet: async (id) => {
      const path = join(UI, "node_modules", id, "src/index.css");
      return { path, base: dirname(path), content: readFileSync(path, "utf8") };
    },
  });
  return made.build([]);
}

/** The kit's styles, all of them: its modules share classes. Geist comes from its package, as an item holds only text. */
async function styles(): Promise<Item> {
  const seen = new Map<string, string>();
  const read = (file: string) => {
    const name = basename(file);
    if (seen.has(name)) return;
    seen.set(name, "");
    const css = [file, ...(name === "pieces.css" ? PIECES.map((piece) => join(KIT, piece)) : [])]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n")
      .replace(/@font-face \{[\s\S]*?\n\}\n/g, "")
      .replace(/"Geist Mono"/g, '"Geist Mono Variable"')
      .replace(/"Geist"/g, '"Geist Variable"')
      .replace(/@import "(\.[^"]+)";/g, (_, spec: string) => (read(resolve(dirname(file), spec)), `@import "./${basename(spec)}";`));
    seen.set(name, name === "kit.css" ? css.replace('@import "@ui-sdk/core/layer.css";', (own) => [...FONTS.map((f) => `@import "${f}";`), own].join("\n")) : css);
  };
  read(join(KIT, "kit.css"));
  for (const [name, css] of seen) if (css.includes("@apply")) seen.set(name, await plain(css));
  return {
    $schema: schema, name: "kit-styles", type: "registry:style", title: "Styles", description: "The kit's tokens and classes, in light and dark.",
    dependencies: [...FONTS, ...pinned(["@ui-sdk/core"])], registryDependencies: [],
    files: [...seen].map(([name, content]) => ({ path: name, type: "registry:file", target: `${FOLDER}/${name}`, content })),
  };
}

/** Every item, and what a piece brings in all: itself, its modules and theirs. `left`: the pieces no item could be made of, and why. */
export async function registry(): Promise<{ left: string[]; items: Item[]; pictures: Map<string, string>; pieces: { name: string; title: string; description: string; packages: string[]; modules: string[] }[] }> {
  const modules = new Map<string, ReturnType<typeof moved>>();
  const add = (file: string) => {
    if (modules.has(file)) return;
    const m = moved(file, "kit");
    modules.set(file, m);
    m.uses.forEach(add);
  };
  // Projects can install kit-core by name even when no example needs the whole module.
  add(join(import.meta.dirname, "core.tsx"));
  /** An example's own files, and what those bring. */
  const withOwn = (e: ReturnType<typeof moved>) => {
    const all = new Set<string>();
    const next = [...e.own];
    while (next.length) {
      const f = next.pop()!;
      if (all.has(f)) continue;
      all.add(f);
      if (!/\.tsx?$/.test(f)) continue;
      const its = moved(f, "examples");
      next.push(...its.own);
      // A widget's parts are made of the kit too.
      if (isWidget(f)) for (const what of ["uses", "packages", "pictures"] as const) its[what].forEach((one) => e[what].add(one));
    }
    return [...all].sort();
  };
  const ownSource = (f: string) => (!/\.tsx?$/.test(f) ? readFileSync(f, "utf8") : isWidget(f) ? moved(f, "examples").source : script(readFileSync(f, "utf8")));
  const examples = new Map<string, ReturnType<typeof moved>>();
  const left: string[] = [];
  const widgets = new Set(WIDGETS.map(([name]) => name));
  const list = [...COMPONENTS, ...MOTION, ...DATA, ...WIDGETS].map(([name, title, description]) => ({ name, title, description })).filter(({ name }) => {
    const had = [...modules];
    try {
      const e = moved(join(widgets.has(name) ? OURS : EXAMPLES, `${name}.tsx`), "examples");
      withOwn(e);
      e.uses.forEach(add);
      examples.set(name, e);
      return true;
    } catch (e) {
      modules.clear();
      for (const [file, m] of had) modules.set(file, m);
      left.push(`${name}: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  });

  const reach = (from: Iterable<string>) => {
    const all = new Set<string>();
    const next = [...from];
    while (next.length) {
      const f = next.pop()!;
      if (all.has(f)) continue;
      all.add(f);
      next.push(...modules.get(f)!.uses);
    }
    return all;
  };
  const reached = new Map([...modules.keys()].map((f) => [f, reach([f])]));
  /** Modules that need each other, by the first of them. */
  const group = new Map<string, string>();
  for (const f of modules.keys()) group.set(f, [...reached.get(f)!].filter((g) => reached.get(g)!.has(f)).sort((a, b) => a.localeCompare(b))[0]!);
  const itemOf = (file: string) => `kit-${landed(group.get(file)!).replace(/\.tsx?$/, "")}`;
  const needs = (uses: Iterable<string>, own = "") => [...new Set([...uses].map(itemOf))].filter((n) => n !== own).sort().map(url);

  const items: Item[] = [await styles()];
  for (const first of new Set(group.values())) {
    const own = [...modules.keys()].filter((f) => group.get(f) === first);
    const name = itemOf(first);
    items.push({
      $schema: schema, name, type: "registry:lib", title: landed(first), description: `Part of the kit: ${own.map(landed).join(", ")}.`,
      dependencies: pinned(new Set(own.flatMap((f) => [...modules.get(f)!.packages]))),
      registryDependencies: [url("kit-styles"), ...needs(own.flatMap((f) => [...modules.get(f)!.uses]), name)],
      files: own.map((f) => ({
        path: landed(f), type: "registry:file", target: `${FOLDER}/${landed(f)}`,
        content: modules.get(f)!.source,
      })),
    });
  }
  for (const p of list) {
    const e = examples.get(p.name)!;
    const folder = `${FOLDER}/${widgets.has(p.name) ? "widgets" : "examples"}`;
    items.push({
      $schema: schema, name: p.name, type: "registry:block", title: p.title, description: p.description,
      dependencies: pinned(e.packages), registryDependencies: [url("kit-styles"), ...needs(e.uses)],
      files: [
        { path: `${p.name}.tsx`, type: "registry:file", target: `${folder}/${p.name}.tsx`, content: e.source },
        ...withOwn(e).map((f) => ({ path: landed(f), type: "registry:file" as const, target: `${folder}/${landed(f)}`, content: ownSource(f) })),
      ],
    });
  }
  return {
    left,
    items,
    pictures: new Map([...examples.values()].flatMap((e) => [...e.pictures].map((f) => [pictureName(f), f] as const))),
    pieces: list.map(({ name, title, description }) => {
      const all = reach(examples.get(name)!.uses);
      return { name, title, description, modules: [...all].map(landed).sort(), packages: [...new Set([...examples.get(name)!.packages, ...[...all].flatMap((f) => [...modules.get(f)!.packages])])].filter((p) => !/^react(-dom)?$/.test(p)).sort() };
    }),
  };
}
