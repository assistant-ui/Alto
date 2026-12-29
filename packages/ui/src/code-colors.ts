// Code in GitHub's colors, for Library and Pages' sandbox. Shiki reads it with GitHub's grammars and themes; each grammar
// is a chunk of the bundle, loaded the first time a file needs it, as Shiki itself is.
import type { GrammarState, HighlighterCore, LanguageInput } from "shiki/core";

const GRAMMARS = {
  bash: () => import("shiki/langs/bash.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  glsl: () => import("shiki/langs/glsl.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  wgsl: () => import("shiki/langs/wgsl.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
} satisfies Record<string, LanguageInput>;
type Language = keyof typeof GRAMMARS;

const EXTENSIONS: Record<string, Language> = {
  sh: "bash",
  css: "css",
  glsl: "glsl", frag: "glsl", vert: "glsl",
  html: "html", htm: "html",
  js: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", map: "json", webmanifest: "json",
  jsx: "jsx",
  md: "markdown", markdown: "markdown",
  py: "python",
  scss: "scss",
  sql: "sql",
  toml: "toml",
  tsx: "tsx",
  ts: "typescript", mts: "typescript", cts: "typescript",
  wgsl: "wgsl",
  xml: "xml", svg: "xml",
  yml: "yaml", yaml: "yaml",
};
/** By its name, else by how it starts; undefined for words such as a license's. */
export const languageOf = (path: string, text: string): Language | undefined => EXTENSIONS[path.split(".").at(-1)!.toLowerCase()] ?? (/^\s*[[{]\s*["{[\]}]/.test(text) ? "json" : /^\s*<[!?a-z]/i.test(text) ? "html" : undefined);

let shiki: Promise<HighlighterCore> | undefined;

/** About how much is read at once, and how long each turn of it may hold the page up. */
const READ = 4_000;
const TURN_MS = 10;

/** Where each color of a text starts. */
export interface Colors {
  starts: number[];
  colors: string[];
}

/** What reads a file's colors from its start on, as far as it has come (`at`). */
export interface Reader extends Colors {
  at: number;
  read: () => void;
}

export async function readerOf(text: string, language: Language, dark: boolean): Promise<Reader> {
  shiki ??= Promise.all([import("shiki/core"), import("shiki/engine/javascript")]).then(([{ createHighlighterCore }, { createJavaScriptRegexEngine }]) =>
    createHighlighterCore({
      themes: [import("shiki/themes/github-light-default.mjs"), import("shiki/themes/github-dark-default.mjs")],
      langs: [],
      // Forgiving: a pattern the engine can't run colors nothing, where it would otherwise throw. An app's page runs no WebAssembly.
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    }),
  );
  const core = await shiki;
  const theme = dark ? "github-dark-default" : "github-light-default";
  await core.loadLanguage(GRAMMARS[language]);
  const ink = core.getTheme(theme).fg.toLowerCase();
  let state: GrammarState | undefined;
  const colorsOf = (part: string) => core.codeToTokens(part, { lang: language, theme, grammarState: state });
  /** What comes next: whole lines, else as much of a long one as ends outside a string or a comment, which end with a line. */
  const next = () => {
    const most = reader.at + READ;
    const line = most >= text.length ? text.length : text.lastIndexOf("\n", most);
    if (line >= reader.at) return { end: Math.min(line + 1, text.length), said: colorsOf(text.slice(reader.at, line)) };
    const newline = text.indexOf("\n", most);
    let end = Math.min(most, text.length);
    for (let tries = 0; ; tries++) {
      const cut = Math.max(...[";", "}", ",", ">"].map((c) => text.lastIndexOf(c, end - 1))) + 1;
      if (cut <= reader.at || tries === 6) break;
      const said = colorsOf(text.slice(reader.at, cut));
      if (said.tokens.at(-1)?.at(-1)?.color?.toLowerCase() === ink) return { end: cut, said };
      end = cut - 1;
    }
    end = newline < 0 ? Math.min(most, text.length) : Math.min(most, newline);
    return { end, said: colorsOf(text.slice(reader.at, end)) };
  };
  const reader: Reader = {
    at: 0,
    starts: [],
    colors: [],
    read() {
      const { end, said } = next();
      for (const { offset, color = ink } of said.tokens.flat()) {
        if (color === reader.colors.at(-1)) continue;
        reader.starts.push(reader.at + offset);
        reader.colors.push(color);
      }
      state = said.grammarState;
      reader.at = end;
    },
  };
  return reader;
}

/** The first color at or after `at`. */
function firstFrom(starts: number[], at: number) {
  let [low, high] = [0, starts.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (starts[middle]! < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Reads on to `until`, a little at a time, and tells `onRead` after each turn. Returns what stops it. */
export function readTo(reader: Reader, until: number, onRead: () => void) {
  let soon: ReturnType<typeof setTimeout> | undefined;
  const turn = () => {
    const start = performance.now();
    while (reader.at < until && performance.now() - start < TURN_MS) reader.read();
    onRead();
    if (reader.at < until) soon = setTimeout(turn);
  };
  if (reader.at < until) soon = setTimeout(turn);
  return () => clearTimeout(soon);
}

/** `text`, which starts at `from` in its file, in runs of one color. */
export function runsOf(text: string, from: number, { starts, colors }: Colors) {
  const runs: { at: number; text: string; color?: string }[] = [];
  for (let i = Math.max(0, firstFrom(starts, from + 1) - 1), at = from; at < from + text.length; i++) {
    const end = Math.min(starts[i + 1] ?? Infinity, from + text.length);
    runs.push({ at, text: text.slice(at - from, end - from), color: colors[i] });
    at = end;
  }
  return runs;
}
