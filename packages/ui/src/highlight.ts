// Syntax highlighting for apps that show code (Forge, Bakeoff): highlight.js's core, with each language's grammar in
// its own chunk of the bundle, loaded the first time a file needs it. Nothing
// comes from the network. Output is highlight.js's escaped HTML.
import hljs from "highlight.js/lib/core";
import type { LanguageFn } from "highlight.js";

type Grammar = () => Promise<{ default: LanguageFn }>;

const GRAMMARS: Record<string, Grammar> = {
  bash: () => import("highlight.js/lib/languages/bash"),
  c: () => import("highlight.js/lib/languages/c"),
  cpp: () => import("highlight.js/lib/languages/cpp"),
  csharp: () => import("highlight.js/lib/languages/csharp"),
  css: () => import("highlight.js/lib/languages/css"),
  diff: () => import("highlight.js/lib/languages/diff"),
  dockerfile: () => import("highlight.js/lib/languages/dockerfile"),
  go: () => import("highlight.js/lib/languages/go"),
  ini: () => import("highlight.js/lib/languages/ini"),
  java: () => import("highlight.js/lib/languages/java"),
  javascript: () => import("highlight.js/lib/languages/javascript"),
  json: () => import("highlight.js/lib/languages/json"),
  kotlin: () => import("highlight.js/lib/languages/kotlin"),
  makefile: () => import("highlight.js/lib/languages/makefile"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  php: () => import("highlight.js/lib/languages/php"),
  python: () => import("highlight.js/lib/languages/python"),
  ruby: () => import("highlight.js/lib/languages/ruby"),
  rust: () => import("highlight.js/lib/languages/rust"),
  scss: () => import("highlight.js/lib/languages/scss"),
  sql: () => import("highlight.js/lib/languages/sql"),
  swift: () => import("highlight.js/lib/languages/swift"),
  typescript: () => import("highlight.js/lib/languages/typescript"),
  xml: () => import("highlight.js/lib/languages/xml"),
  yaml: () => import("highlight.js/lib/languages/yaml"),
};

const EXTENSIONS: Record<string, string> = {
  sh: "bash", bash: "bash", zsh: "bash",
  c: "c", h: "c",
  cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp",
  cs: "csharp",
  css: "css",
  diff: "diff", patch: "diff",
  go: "go",
  ini: "ini", toml: "ini", cfg: "ini",
  java: "java",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  json: "json", jsonc: "json",
  kt: "kotlin", kts: "kotlin",
  md: "markdown", markdown: "markdown",
  php: "php",
  py: "python",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sql: "sql",
  swift: "swift",
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml",
  yml: "yaml", yaml: "yaml",
};

const NAMES: Record<string, string> = { dockerfile: "dockerfile", makefile: "makefile", gemfile: "ruby", rakefile: "ruby" };

/** The grammar for a file, by its name; undefined for plain text. */
function languageOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (Object.hasOwn(NAMES, name)) return NAMES[name];
  const ext = name.slice(name.lastIndexOf(".") + 1);
  return ext.length < name.length - 1 && Object.hasOwn(EXTENSIONS, ext) ? EXTENSIONS[ext] : undefined;
}

const loading = new Map<string, Promise<void>>();

/** `text` as highlighted HTML, or undefined when its language has no grammar here. */
export function highlight(text: string, path: string): Promise<string | undefined> {
  return highlightAs(text, languageOf(path));
}

/**
 * A fence's names that are neither a grammar nor a file extension, as people write them (a terminal's `console` or
 * `shell`, `python3`, `node`), as highlight.js's own aliases mostly have them; file extensions (`sh`, `py`, `ts`) come
 * from EXTENSIONS. A shell session (prompts and output) reads as bash: its commands color, its output mostly stays plain.
 */
const FENCE_NAMES: Record<string, string> = {
  shell: "bash", console: "bash", shellscript: "bash", terminal: "bash",
  python3: "python", py3: "python",
  node: "javascript",
  golang: "go", json5: "json", docker: "dockerfile", make: "makefile", "c++": "cpp", "c#": "csharp",
};

/** The grammar for a fenced code block's language ("ts", "typescript", "sh", "console", "python3"…); undefined for none. */
export function fenceLanguage(name: string): string | undefined {
  const key = name.trim().toLowerCase();
  const own = (o: Record<string, string>) => (Object.hasOwn(o, key) ? o[key] : undefined);
  return Object.hasOwn(GRAMMARS, key) ? key : (own(FENCE_NAMES) ?? own(EXTENSIONS) ?? own(NAMES));
}

/** A fenced code block's text by its fence's language (fenceLanguage). */
export function highlightFence(text: string, name: string): Promise<string | undefined> {
  return highlightAs(text, fenceLanguage(name));
}

/**
 * A file's highlighter, once its grammar is in: text to highlighted HTML with no wait, for an editor that colours what
 * is typed as it is typed. Undefined when the file's language has no grammar here.
 */
export async function highlighterFor(path: string): Promise<((text: string) => string) | undefined> {
  const lang = languageOf(path);
  if (!lang) return undefined;
  await grammar(lang);
  return (text) => hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
}

function grammar(lang: string): Promise<void> {
  let load = loading.get(lang);
  if (!load) {
    load = GRAMMARS[lang]!().then((m) => hljs.registerLanguage(lang, m.default));
    loading.set(lang, load);
  }
  return load;
}

async function highlightAs(text: string, lang: string | undefined): Promise<string | undefined> {
  if (!lang) return undefined;
  await grammar(lang);
  return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
}
