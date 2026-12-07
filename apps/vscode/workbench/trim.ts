// What the VS Code app leaves out of Code-OSS's web build (workbench/build.ts), so the signed bundle stays under the
// 80 MiB that `appos push` takes (scripts/relay.ts) with TypeScript's language features still in. Two kinds:
//
//   EXCLUDED_EXTENSIONS  built-in extensions the build never packages (patches/build-exclude-extensions.patch), so the workbench's inlined list
//                        of built-ins doesn't name them either. Deleting their folders afterwards would leave the list
//                        pointing at files that aren't there.
//   keep(path)           files dropped while copying the build into the app: parts the workbench never loads here
//                        (the Agents window, chat's voices and agent host), or only for features this app turns off
//                        (src/options/settings.ts: tree-sitter, language detection, AI).

/** Built-in extensions left out of the build, by folder. */
export const EXCLUDED_EXTENSIONS = [
  // Mermaid diagrams in the Markdown preview: 66 MB of renderer.
  "mermaid-markdown-features",
  // HTML's language server; HTML keeps its grammar (extensions/html).
  "html-language-features",
  // Math in the Markdown preview.
  "markdown-math",
];

/** Paths dropped from the build, relative to its root: a folder ends in "/". */
const DROPPED = [
  // The Agents window, a separate entry point the workbench never loads.
  "out/vs/sessions/",
  // Chat's spoken voices and its remote agent host's crypto.
  "out/vs/workbench/contrib/agentsVoice/browser/media/",
  "out/vs/platform/agentHost/browser/agentHostCryptoModule.js",
  // Translations' index and a JSON copy of the strings: the workbench loads nls.messages.js only.
  "out/nls.metadata.json",
  "out/nls.keys.json",
  "out/nls.messages.json",
  // Tree-sitter parsers, for editor.experimental.preferTreeSitter and the terminal's command parsing, both off.
  "node_modules/@vscode/tree-sitter-wasm/",
  // Language detection's model, with workbench.editor.languageDetection off.
  "node_modules/@vscode/vscode-languagedetection/",
  // The codicon source package: the workbench uses its own copy of the font (out/media/codicon.ttf).
  "node_modules/@vscode/codicons/",
  // KaTeX (only markdown-math and chat used it) and commander, its CLI's.
  "node_modules/katex/",
  "node_modules/commander/",
  // The terminal's font ligatures (off by default): the font parser and its cache.
  "node_modules/opentype.js/",
  "node_modules/lru-cache/",
  // Markdown's rich editor (Open With > Markdown Editor); the text editor and the preview stay.
  "extensions/markdown-language-features/markdown-editor-out/",
  // TypeScript's API declarations: tsserver reads only the lib.*.d.ts files.
  "extensions/typescript-language-features/dist/browser/typescript/typescript.d.ts",
  "extensions/typescript-language-features/dist/browser/typescript/tsserverlibrary.d.ts",
];

/** tsserver's translated messages (typescript/<locale>/): it runs in English here. */
const TS_LOCALE = /^extensions\/typescript-language-features\/dist\/browser\/typescript\/[a-z]{2}(-[a-z]{2})?\//;

/** xterm's ES module copies: the workbench loads its lib/*.js builds. */
const XTERM_ESM = /^node_modules\/@xterm\/[^/]+\/lib\/[^/]+\.mjs$/;

/** Whether the file at `path` (relative to the build's root, "/"-separated) goes into the app. */
export function keep(path: string): boolean {
  if (DROPPED.some((d) => (d.endsWith("/") ? path.startsWith(d) : path === d))) return false;
  return !TS_LOCALE.test(path) && !XTERM_ESM.test(path);
}
