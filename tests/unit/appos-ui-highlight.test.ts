// appos-ui's highlighting of a fenced code block (packages/appos-ui/src/highlight.ts, AUI-810): a fence names its
// language as people write it, so a terminal's `console` or `shell`, `python3` or `node` colors like bash, Python or
// JavaScript, as do the grammars' own names and file extensions. A name with no grammar stays plain.
import { describe, expect, it } from "vitest";
import { fenceLanguage, highlightFence } from "appos-ui/highlight";

describe("a fence's language", () => {
  it("knows the grammars' names, file extensions and the common aliases, in any case", () => {
    for (const [name, lang] of [
      ["typescript", "typescript"], ["ts", "typescript"], ["tsx", "typescript"],
      ["sh", "bash"], ["zsh", "bash"], ["shell", "bash"], ["console", "bash"], ["shellscript", "bash"], ["Bash", "bash"],
      ["python3", "python"], ["py", "python"], ["Python", "python"],
      ["node", "javascript"], ["js", "javascript"], ["golang", "go"], ["yml", "yaml"], ["html", "xml"], ["Dockerfile", "dockerfile"],
    ] as const)
      expect([name, fenceLanguage(name)]).toEqual([name, lang]);
  });

  it("has none for a name with no grammar", () => {
    for (const name of ["", "text", "plaintext", "klingon", "toString", "__proto__"]) expect(fenceLanguage(name)).toBeUndefined();
  });

  it("colors a console fence's command and a python3 fence's code", async () => {
    expect(await highlightFence('echo "hi"', "console")).toContain('<span class="hljs-built_in">echo</span>');
    expect(await highlightFence("def f():\n  return 1", "python3")).toContain('<span class="hljs-keyword">def</span>');
    expect(await highlightFence("words", "text")).toBeUndefined();
  });
});
