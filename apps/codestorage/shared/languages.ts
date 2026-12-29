// What a repository is written in: each file's language by its name, the way
// the usual language bar counts it. Code and markup count; prose (Markdown),
// data (JSON, YAML, XML, SVG) and vendored or built folders don't. The
// colors are the ones people know these languages by.

interface Language {
  color: string;
  ext?: string[];
  names?: string[];
}

const LANGUAGES: Record<string, Language> = {
  TypeScript: { color: "#3178c6", ext: ["ts", "tsx", "mts", "cts"] },
  JavaScript: { color: "#f1e05a", ext: ["js", "jsx", "mjs", "cjs"] },
  HTML: { color: "#e34c26", ext: ["html", "htm"] },
  CSS: { color: "#663399", ext: ["css"] },
  SCSS: { color: "#c6538c", ext: ["scss"] },
  Sass: { color: "#a53b70", ext: ["sass"] },
  Less: { color: "#1d365d", ext: ["less"] },
  Python: { color: "#3572a5", ext: ["py", "pyi"] },
  Go: { color: "#00add8", ext: ["go"] },
  Rust: { color: "#dea584", ext: ["rs"] },
  Java: { color: "#b07219", ext: ["java"] },
  Kotlin: { color: "#a97bff", ext: ["kt", "kts"] },
  Swift: { color: "#f05138", ext: ["swift"] },
  C: { color: "#555555", ext: ["c", "h"] },
  "C++": { color: "#f34b7d", ext: ["cc", "cpp", "cxx", "hpp", "hh", "hxx"] },
  "C#": { color: "#178600", ext: ["cs"] },
  "Objective-C": { color: "#438eff", ext: ["m"] },
  "Objective-C++": { color: "#6866fb", ext: ["mm"] },
  Ruby: { color: "#701516", ext: ["rb"], names: ["gemfile", "rakefile"] },
  PHP: { color: "#4f5d95", ext: ["php"] },
  Shell: { color: "#89e051", ext: ["sh", "bash", "zsh"] },
  PowerShell: { color: "#012456", ext: ["ps1", "psm1"] },
  Vue: { color: "#41b883", ext: ["vue"] },
  Svelte: { color: "#ff3e00", ext: ["svelte"] },
  Astro: { color: "#ff5a03", ext: ["astro"] },
  Dart: { color: "#00b4ab", ext: ["dart"] },
  Elixir: { color: "#6e4a7e", ext: ["ex", "exs"] },
  Erlang: { color: "#b83998", ext: ["erl"] },
  Haskell: { color: "#5e5086", ext: ["hs"] },
  Lua: { color: "#000080", ext: ["lua"] },
  Perl: { color: "#0298c3", ext: ["pl", "pm"] },
  R: { color: "#198ce7", ext: ["r"] },
  Scala: { color: "#c22d40", ext: ["scala"] },
  Zig: { color: "#ec915c", ext: ["zig"] },
  Nix: { color: "#7e7eff", ext: ["nix"] },
  MDX: { color: "#fcb32c", ext: ["mdx"] },
  "Jupyter Notebook": { color: "#da5b0b", ext: ["ipynb"] },
  Clojure: { color: "#db5855", ext: ["clj", "cljs", "cljc"] },
  OCaml: { color: "#ef7a08", ext: ["ml", "mli"] },
  Julia: { color: "#a270ba", ext: ["jl"] },
  Solidity: { color: "#aa6746", ext: ["sol"] },
  GLSL: { color: "#5686a5", ext: ["glsl", "frag", "vert"] },
  HCL: { color: "#844fba", ext: ["tf", "hcl"] },
  Groovy: { color: "#4298b8", ext: ["groovy", "gradle"] },
  Elm: { color: "#60b5cc", ext: ["elm"] },
  "F#": { color: "#b845fc", ext: ["fs", "fsx"] },
  Assembly: { color: "#6e4c13", ext: ["asm", "s"] },
  Batchfile: { color: "#c1f12e", ext: ["bat", "cmd"] },
  "Vim Script": { color: "#199f4b", ext: ["vim"] },
  TeX: { color: "#3d6117", ext: ["tex"] },
  Handlebars: { color: "#f7931e", ext: ["hbs"] },
  Nim: { color: "#ffc200", ext: ["nim"] },
  Gleam: { color: "#ffaff3", ext: ["gleam"] },
  Starlark: { color: "#76d275", ext: ["bzl"], names: ["build", "build.bazel", "workspace"] },
  Dockerfile: { color: "#384d54", names: ["dockerfile"] },
  Makefile: { color: "#427819", ext: ["mk"], names: ["makefile", "gnumakefile"] },
  CMake: { color: "#da3434", ext: ["cmake"], names: ["cmakelists.txt"] },
};

const BY_EXT = new Map<string, string>();
const BY_NAME = new Map<string, string>();
for (const [name, l] of Object.entries(LANGUAGES)) {
  for (const e of l.ext ?? []) BY_EXT.set(e, name);
  for (const n of l.names ?? []) BY_NAME.set(n, name);
}

/** Folders whose files aren't the project's own: dependencies and build output. */
const VENDORED = /(^|\/)(node_modules|vendor|third_party|bower_components|dist|\.next|\.yarn|Pods)(\/|$)/;
const MINIFIED = /\.min\.(js|css)$/i;

/** A path in a dependency or build folder. */
export const isVendored = (path: string) => VENDORED.test(path);

/** The language a file counts toward in the language bar; undefined for prose, data and vendored files. */
export function languageFor(path: string): string | undefined {
  if (isVendored(path) || MINIFIED.test(path)) return undefined;
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const byName = BY_NAME.get(name);
  if (byName) return byName;
  if (name.startsWith("dockerfile.")) return "Dockerfile";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? BY_EXT.get(name.slice(dot + 1)) : undefined;
}

/** A language's color; a neutral gray for one this table doesn't know. */
export const languageColor = (name: string) => LANGUAGES[name]?.color ?? "#8b8b8b";
