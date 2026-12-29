import { posix as path } from "node:path";

function localName(file) {
  return file.replace(/[^/]+$/, (name) => name.replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2").replace(/([a-z0-9])([A-Z])/g, "$1-$2").replaceAll("_", "-").toLowerCase());
}

/** Keep upstream paths for reading and applying patches. Only the local copies and their imports change. */
export function copiedSources(files) {
  const copies = new Map();
  const names = new Map();
  for (const file of files.keys()) {
    const name = localName(file);
    const stem = name.replace(/\.tsx?$/, "");
    if (names.has(stem)) throw new Error("Both " + names.get(stem) + " and " + file + " map to " + stem);
    names.set(stem, file);
  }
  for (const [file, source] of files) {
    const text = source.replace(/(\b(?:from\s+|import\s*(?:\(\s*)?)["'])(\.\.?\/[^"']+)(?=["'])/g, (match, start, spec) => {
      const target = path.join(path.dirname(file), spec);
      // TraceHub uses .js for imports of TypeScript files. Base omits the extension.
      if (!files.has(target) && !files.has(target + ".ts") && !files.has(target + ".tsx") && !files.has(target.replace(/\.js$/, ".ts"))) return match;
      return start + localName(spec);
    });
    copies.set(localName(file), text);
  }
  return copies;
}
