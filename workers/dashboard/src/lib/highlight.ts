// The Developer editor's colours: Shiki, in GitHub's light and dark themes. Each language's grammar is its own chunk of
// the bundle, loaded the first time a file needs it; nothing comes from the network. Shiki's JavaScript regex engine,
// as the page's Content-Security-Policy (csp.ts) runs no WebAssembly.
import { createHighlighterCore, type HighlighterCore, type LanguageInput } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

const GRAMMARS: Record<string, LanguageInput> = {
  bash: () => import("shiki/langs/bash.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  makefile: () => import("shiki/langs/makefile.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

const EXTENSIONS: Record<string, string> = {
  sh: "bash", bash: "bash", zsh: "bash",
  c: "c", h: "c",
  cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp",
  cs: "csharp",
  css: "css",
  diff: "diff", patch: "diff",
  go: "go",
  html: "html", htm: "html",
  ini: "ini", cfg: "ini",
  java: "java",
  js: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "jsonc",
  jsx: "jsx",
  kt: "kotlin", kts: "kotlin",
  md: "markdown", markdown: "markdown",
  php: "php",
  py: "python",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sql: "sql",
  swift: "swift",
  toml: "toml",
  tsx: "tsx",
  ts: "typescript", mts: "typescript", cts: "typescript",
  vue: "vue",
  xml: "xml", svg: "xml",
  yml: "yaml", yaml: "yaml",
};

const NAMES: Record<string, string> = { dockerfile: "dockerfile", makefile: "makefile", gemfile: "ruby", rakefile: "ruby" };

/** The grammar for a file, by its name; undefined for plain text. */
function languageOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (NAMES[name]) return NAMES[name];
  const dot = name.lastIndexOf(".");
  return dot > 0 ? EXTENSIONS[name.slice(dot + 1)] : undefined;
}

let shiki: Promise<HighlighterCore> | undefined;

/**
 * A file's highlighter, once its grammar is in: text to coloured HTML with no wait, for an editor that colours what is
 * typed as it is typed. Each colour is a light-dark() pair, so it follows the page's theme. Undefined when the file's
 * language has no grammar here.
 */
export async function highlighterFor(path: string): Promise<((text: string) => string) | undefined> {
  const lang = languageOf(path);
  if (!lang) return undefined;
  shiki ??= createHighlighterCore({
    themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
    langs: [],
    // Forgiving: a pattern the engine can't run colours nothing, where it would otherwise throw.
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  const core = await shiki;
  await core.loadLanguage(GRAMMARS[lang]);
  return (text) =>
    core.codeToHtml(text, {
      lang,
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: "light-dark()",
      // Spans alone, lines parted by <br>: the editor has its own <pre>.
      structure: "inline",
    });
}
