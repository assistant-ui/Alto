import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";

const root = resolve(import.meta.dirname, "../..");
const NAME = "THIRD-PARTY-NOTICES.txt";
/** Licenses that allow a package of ours to carry the code along, given their text. Any other one waits for a person. */
const ALLOWED = new Set(["MIT", "ISC", "0BSD", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0"]);

interface SourceMap {
  sources: (string | null)[];
  mappings: string;
}

/** The lines of each source that `map` maps something to. */
function mappedLines(map: SourceMap) {
  const used = new Map<string, Set<number>>();
  const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let source = 0;
  let line = 0;
  for (const row of map.mappings.split(";")) {
    for (const segment of row.split(",")) {
      const fields: number[] = [];
      let value = 0;
      let shift = 0;
      for (const c of segment) {
        const digit = digits.indexOf(c);
        value += (digit & 31) * 2 ** shift;
        if (digit & 32) shift += 5;
        else {
          fields.push(value % 2 ? -Math.floor(value / 2) : value / 2);
          value = shift = 0;
        }
      }
      if (fields.length < 4) continue;
      source += fields[1]!;
      line += fields[2]!;
      const name = map.sources[source];
      if (!name) throw new Error(`${NAME}: a source map has code whose source it doesn't name.`);
      used.set(name, (used.get(name) ?? new Set()).add(line));
    }
  }
  return used;
}

/** The file a source map's `source` names, as seen from `dir`. Throws when that is none: a folder, say, which a missing name ends up as. */
function sourceFile(dir: string, source: string): string {
  const path = resolve(dir, source).replace(/\?.*$/, "");
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(`${NAME}: a source map names ${JSON.stringify(source)}, which isn't a file.`);
  return path;
}

/** The package folder a path under node_modules is in. */
const packageDir = (path: string) => /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/.exec(path)?.[0];

/** What a package says of its license, and every license and notice file it has. Throws for one that can't go along. */
function notice(dir: string): { name: string; text: string } {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string; version: string; license?: string };
  const name = `${pkg.name} ${pkg.version}`;
  if (!pkg.license || !ALLOWED.has(pkg.license)) throw new Error(`${NAME}: ${name} is bundled, and its license (${pkg.license ?? "none named"}) isn't one of ${[...ALLOWED].join(", ")}. A person decides.`);
  const files = readdirSync(dir).filter((f) => /^(?:licen[sc]e|copying|notice)/i.test(f)).sort();
  if (files.every((f) => /^notice/i.test(f))) throw new Error(`${NAME}: ${name} is bundled and has no license file.`);
  return { name: `${name} (${pkg.license})`, text: files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n") };
}

/**
 * Writes THIRD-PARTY-NOTICES.txt beside a package's build: each package whose code is in it, with its version and license
 * text. Which ones comes from the build's own source map, so what was shaken out isn't there and a new dependency can't be
 * missed: one with no license text, or a license not in ALLOWED, fails the build. A file of this repository with a
 * `<name>.LICENSE` beside it holds somebody else's data, and that license goes in as well.
 *
 * `prebuilt`: files this build takes in that were bundled before, each with its own map beside it (`<file>.map`).
 */
export function thirdPartyNotices({ prebuilt }: { prebuilt: string[] }): Plugin {
  let written = "";
  return {
    name: "third-party-notices",
    enforce: "pre",
    config: () => ({ build: { sourcemap: "hidden" } }),
    load(id) {
      if (!prebuilt.includes(id)) return;
      const map = JSON.parse(readFileSync(`${id}.map`, "utf8")) as SourceMap;
      // Looked at before the bundler gets it, which writes a name of its own for one that is missing.
      for (const source of mappedLines(map).keys()) sourceFile(dirname(id), source);
      // As paths from the root of the disk: a source is named from where the map is.
      map.sources = map.sources.map((s) => s && resolve(dirname(id), s));
      return { code: readFileSync(id, "utf8"), map: map as never };
    },
    generateBundle(options, bundle) {
      const notices = new Map<string, string>();
      const add = ({ name, text }: { name: string; text: string }) => notices.set(name, text);
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type === "asset") {
          // The maps were for this: the package ships none.
          if (file.endsWith(".map")) delete bundle[file];
          continue;
        }
        // Each module in the chunk, but for the bundler's own (below): the map must name it.
        const rest = new Set(Object.entries(chunk.modules).filter(([id, m]) => m.renderedLength > 0 && !id.startsWith("\0rolldown/") && !prebuilt.includes(id)).map(([id]) => id.replace(/\?.*$/, "")));
        for (const [source, lines] of chunk.map ? mappedLines(chunk.map) : []) {
          const path = sourceFile(resolve(options.dir!, dirname(file)), source);
          rest.delete(path);
          if (prebuilt.includes(path)) throw new Error(`${NAME}: ${file} names ${relative(root, path)} itself, not what it was built from.`);
          const dir = packageDir(path);
          if (!dir) {
            const license = path.replace(/\.[^.]+$/, ".LICENSE");
            if (existsSync(license)) add({ name: `Data in ${relative(root, path).split(sep).join("/")}`, text: readFileSync(license, "utf8").trim() });
            continue;
          }
          add(notice(dir));
          // A package can carry another's code in its own build, and its bundler says where each part starts.
          const text = readFileSync(path, "utf8").split("\n");
          let inside: string | undefined;
          text.forEach((line, at) => {
            if (line.startsWith("//#region ")) inside = packageDir(line.slice(10).trim());
            else if (line.startsWith("//#endregion")) inside = undefined;
            else if (inside && lines.has(at)) {
              const nested = join(root, inside.slice(inside.indexOf("node_modules")));
              if (!existsSync(join(nested, "package.json"))) throw new Error(`${NAME}: ${relative(root, path)} carries code of ${inside}, whose license text isn't installed here.`);
              add(notice(nested));
            }
          });
        }
        if (rest.size) throw new Error(`${NAME}: ${file} holds ${[...rest].map((id) => relative(root, id)).join(", ")}, which its source map doesn't name.`);
      }
      // The bundler's own helpers (__esmMin and the like) are in no source map.
      add(notice(dirname(createRequire(createRequire(import.meta.url).resolve("vite")).resolve("rolldown/package.json"))));
      const rule = "-".repeat(80);
      const parts = [...notices].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, text]) => `${rule}\n${name}\n${rule}\n\n${text.replace(/\r\n/g, "\n")}\n`);
      written = `This package contains code and data of others, under these licenses.\n\n${parts.join("\n")}`;
    },
    // Not as an asset of the build: Vite drops those from a build for Node.
    writeBundle(options) {
      writeFileSync(join(options.dir!, NAME), written);
    },
  };
}
