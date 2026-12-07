// The VS Code app's runner (apps/vscode/extensions/runner): the build script it parses, the build it runs with esbuild-wasm
// and Tailwind (the AI SDK providers swapped for the shim, skipped when the sources match the last build), and the
// shim's model over VS Code's language model API.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { candidates, parseBuildScript, runBuild, type Workspace } from "../../apps/vscode/extensions/runner/build";

const POST_SCRIPT =
  'esbuild src/extension.ts --bundle --platform=node --format=cjs --external:vscode --outfile=dist/extension.js && esbuild src/webview.tsx --bundle --format=iife --jsx=automatic --minify --define:process.env.NODE_ENV=\\"production\\" --outfile=dist/webview.js && tailwindcss -i src/app.css -o dist/app.css';

describe("the build script", () => {
  it("reads the post's script as esbuild builds, for the browser", () => {
    const [extension, webview, css] = parseBuildScript(POST_SCRIPT);
    expect(extension.options).toEqual({ entryPoints: ["src/extension.ts"], bundle: true, platform: "browser", format: "cjs", external: ["vscode"], outfile: "dist/extension.js" });
    expect(webview.options).toEqual({
      entryPoints: ["src/webview.tsx"],
      bundle: true,
      format: "iife",
      jsx: "automatic",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
      outfile: "dist/webview.js",
      platform: "browser",
    });
    expect(css).toMatchObject({ output: "dist/app.css", tailwind: "src/app.css", options: { entryPoints: ["src/app.css"], outfile: "dist/app.css", bundle: true, minify: false, conditions: ["style"] } });
  });

  it("maps esbuild's other flag shapes", () => {
    const [step] = parseBuildScript("esbuild a.ts b.ts --outdir=out --main-fields=module,main --line-limit=80 --tree-shaking=false --loader:.svg=text --external:x --external:y --supported:bigint=false");
    expect(step.options).toEqual({
      entryPoints: ["a.ts", "b.ts"],
      outdir: "out",
      mainFields: ["module", "main"],
      lineLimit: 80,
      treeShaking: false,
      loader: { ".svg": "text" },
      external: ["x", "y"],
      supported: { bigint: false },
      platform: "browser",
    });
    expect(step.output).toBe("out");
  });

  it("turns down what it can't run", () => {
    expect(() => parseBuildScript("tsc && esbuild a.ts --outfile=a.js")).toThrow(/only esbuild and tailwindcss/);
    expect(() => parseBuildScript("esbuild a.ts --outfile=a.js; echo done")).toThrow(/joined by "&&"/);
    expect(() => parseBuildScript("esbuild a.ts --bundle")).toThrow(/--outfile or --outdir/);
    expect(() => parseBuildScript("tailwindcss -i a.css")).toThrow(/-i <input> and -o <output>/);
  });

  it("refuses an environment variable rather than reading it as empty", () => {
    expect(() => parseBuildScript("esbuild a.ts --outfile=$OUT")).toThrow(/\$OUT; environment variables/);
    expect(() => parseBuildScript('esbuild a.ts --outfile="${OUT}/a.js"')).toThrow(/\$OUT/);
    expect(parseBuildScript("esbuild a.ts '--outfile=$x.js'")[0].output).toBe("$x.js");
  });

  it("finds class candidates in source files only", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const found = candidates([
      ["src/a.tsx", enc('<div className={cn("flex has-[>svg]:px-2", `p-${n}`)}>')],
      ["README.md", enc("text-red-500 here")],
      ["src/a.css", enc(".grid {}")],
    ]);
    expect(found).toEqual(expect.arrayContaining(["flex", "has-[>svg]:px-2", "text-red-500"]));
    expect(found).not.toContain(".grid");
  });
});

/** A workspace in memory, as the runner's Workspace sees one. */
function memoryWorkspace(initial: Record<string, string>) {
  const files = new Map<string, Uint8Array>(Object.entries(initial).map(([path, text]) => [path, new TextEncoder().encode(text)]));
  const writes: string[] = [];
  const workspace: Workspace = {
    root: "/my-extension",
    async list(include) {
      return [...files.keys()].filter((path) => {
        const parts = path.split("/");
        return parts.every((_, i) => include(i < parts.length - 1 ? `${parts.slice(0, i + 1).join("/")}/` : path));
      });
    },
    read: async (path) => files.get(path),
    async write(path, data) {
      writes.push(path);
      files.set(path, data);
    },
  };
  const text = (path: string) => new TextDecoder().decode(files.get(path));
  return { workspace, files, writes, text };
}

const require = createRequire(import.meta.url);
const wasm = () => WebAssembly.compile(readFileSync(require.resolve("esbuild-wasm/esbuild.wasm")));

const FIXTURE = {
  "package.json": JSON.stringify({ name: "fixture", main: "./dist/extension.js", scripts: { build: POST_SCRIPT } }),
  "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", paths: { "@/*": ["./src/*"] } } }),
  "src/extension.ts": 'import { anthropic } from "@ai-sdk/anthropic";\nimport { where } from "dual";\nexport const model = anthropic("claude");\nexport const runs = where;\n',
  "src/webview.tsx": 'import { label } from "@/label";\nexport const view = <div className="flex text-red-500">{label}</div>;\n',
  "src/label.ts": 'export const label = "hi";\n',
  "src/app.css": '@import "tailwindcss";\n@import "theme-pkg/theme.css";\n',
  "node_modules/dual/package.json": JSON.stringify({ name: "dual", exports: { browser: "./browser.js", default: "./node.js" } }),
  "node_modules/dual/browser.js": 'export const where = "in-the-browser";\n',
  "node_modules/dual/node.js": 'export const where = "in-node";\n',
  "node_modules/@ai-sdk/anthropic/package.json": JSON.stringify({ name: "@ai-sdk/anthropic", main: "index.js" }),
  "node_modules/@ai-sdk/anthropic/index.js": 'exports.anthropic = () => "REAL_ANTHROPIC";\n',
  "node_modules/react/package.json": JSON.stringify({ name: "react", exports: { "./jsx-runtime": "./jsx-runtime.js" } }),
  "node_modules/react/jsx-runtime.js": "export const jsx = (type, props) => ({ type, props });\n",
  "node_modules/theme-pkg/package.json": JSON.stringify({ name: "theme-pkg", exports: { "./theme.css": { style: "./src/theme.css" } } }),
  "node_modules/theme-pkg/src/theme.css": ".from-theme-pkg { color: teal; }\n",
};

describe("the build", () => {
  beforeAll(() => {
    // esbuild-wasm's browser build runs its Go code against `self`, a worker's global scope.
    Object.assign(globalThis, { self: globalThis });
  });

  it("builds for the browser, with the shim for @ai-sdk/anthropic, Tailwind on the CSS, and a stamp", { timeout: 60_000 }, async () => {
    const { workspace, writes, text } = memoryWorkspace(FIXTURE);
    const log: string[] = [];
    expect(await runBuild(workspace, (line) => log.push(line), wasm)).toBe(true);
    expect(writes).toEqual(["dist/extension.js", "dist/webview.js", "dist/app.css", "dist/.build-hash"]);
    const extension = text("dist/extension.js");
    expect(extension).toContain("in-the-browser");
    expect(extension).not.toContain("in-node");
    expect(extension).toContain("selectChatModels");
    expect(extension).not.toContain("REAL_ANTHROPIC");
    expect(extension).toContain('require("vscode")');
    expect(text("dist/webview.js")).toContain("hi");
    const css = text("dist/app.css");
    expect(css).toMatch(/\.flex\s*{\s*display: flex/);
    expect(css).toContain(".text-red-500");
    expect(css).not.toContain(".grid {");
    expect(css).toContain(".from-theme-pkg");
    expect(log.join("\n")).toContain("> esbuild src/extension.ts");
  });

  it("skips a build whose sources match the stamp, and builds once they change", { timeout: 60_000 }, async () => {
    const { workspace, files, writes } = memoryWorkspace(FIXTURE);
    const log: string[] = [];
    await runBuild(workspace, (line) => log.push(line), wasm);
    writes.length = 0;
    expect(await runBuild(workspace, (line) => log.push(line), wasm)).toBe(true);
    expect(writes).toEqual([]);
    expect(log.at(-1)).toMatch(/up to date/);
    files.set("src/label.ts", new TextEncoder().encode('export const label = "changed";\n'));
    expect(await runBuild(workspace, (line) => log.push(line), wasm)).toBe(true);
    expect(writes).toContain("dist/webview.js");
  });

  it("builds again after a failed build, though the sources are back to the stamped ones", { timeout: 60_000 }, async () => {
    const { workspace, files, writes } = memoryWorkspace(FIXTURE);
    const log: string[] = [];
    const label = files.get("src/label.ts")!;
    await runBuild(workspace, (line) => log.push(line), wasm);
    // The extension builds, then the webview fails: dist/extension.js is newer than the stamp says.
    files.set("src/label.ts", new TextEncoder().encode("export const label = ;\n"));
    expect(await runBuild(workspace, (line) => log.push(line), wasm)).toBe(false);
    files.set("src/label.ts", label);
    writes.length = 0;
    expect(await runBuild(workspace, (line) => log.push(line), wasm)).toBe(true);
    expect(writes).toContain("dist/extension.js");
  });

  it("builds again when an output is gone, though the sources match the stamp", { timeout: 60_000 }, async () => {
    const { workspace, files, writes } = memoryWorkspace(FIXTURE);
    await runBuild(workspace, () => {}, wasm);
    files.delete("dist/extension.js");
    writes.length = 0;
    expect(await runBuild(workspace, () => {}, wasm)).toBe(true);
    expect(writes).toContain("dist/extension.js");
  });

  it("stamps beside an --outdir without a trailing slash, and keeps its outputs out of the sources", { timeout: 60_000 }, async () => {
    const script = "esbuild src/extension.ts --bundle --format=cjs --external:vscode --outdir=dist";
    const { workspace, writes } = memoryWorkspace({ ...FIXTURE, "package.json": JSON.stringify({ scripts: { build: script } }) });
    await runBuild(workspace, () => {}, wasm);
    expect(writes).toEqual(["dist/extension.js", "dist/.build-hash"]);
    writes.length = 0;
    const log: string[] = [];
    expect(await runBuild(workspace, (line) => log.push(line), wasm)).toBe(true);
    expect(writes).toEqual([]);
    expect(log.at(-1)).toMatch(/up to date/);
  });

  it("skips a second build of a top-level --outfile, whose stamp is at the top", { timeout: 60_000 }, async () => {
    const script = "esbuild src/extension.ts --bundle --format=cjs --external:vscode --outfile=extension.js";
    const { workspace, writes } = memoryWorkspace({ ...FIXTURE, "package.json": JSON.stringify({ scripts: { build: script } }) });
    await runBuild(workspace, () => {}, wasm);
    expect(writes).toEqual(["extension.js", ".build-hash"]);
    writes.length = 0;
    expect(await runBuild(workspace, () => {}, wasm)).toBe(true);
    expect(writes).toEqual([]);
  });

  it("builds again when a dependency's manifest changes", { timeout: 60_000 }, async () => {
    const { workspace, files, writes } = memoryWorkspace(FIXTURE);
    await runBuild(workspace, () => {}, wasm);
    files.set("node_modules/dual/package.json", new TextEncoder().encode(JSON.stringify({ name: "dual", version: "2.0.0", exports: { browser: "./browser.js", default: "./node.js" } })));
    writes.length = 0;
    expect(await runBuild(workspace, () => {}, wasm)).toBe(true);
    expect(writes).toContain("dist/extension.js");
  });

  it("builds again when the runner's shim changes", { timeout: 60_000 }, async () => {
    const { workspace, writes } = memoryWorkspace(FIXTURE);
    await runBuild(workspace, () => {}, wasm);
    vi.resetModules();
    vi.doMock("../../apps/vscode/extensions/runner/ai-sdk-shim.ts?raw", () => ({ default: "export const anthropic = () => 'NEWER_SHIM';" }));
    try {
      const fresh = await import("../../apps/vscode/extensions/runner/build");
      writes.length = 0;
      expect(await fresh.runBuild(workspace, () => {}, wasm)).toBe(true);
      expect(writes).toContain("dist/extension.js");
    } finally {
      vi.doUnmock("../../apps/vscode/extensions/runner/ai-sdk-shim.ts?raw");
      vi.resetModules();
    }
  });

  it("builds without a file that goes away after it's listed", { timeout: 60_000 }, async () => {
    const { workspace } = memoryWorkspace({ ...FIXTURE, "notes.txt": "gone soon" });
    const read = workspace.read;
    workspace.read = async (path) => (path === "notes.txt" ? undefined : read(path));
    expect(await runBuild(workspace, () => {}, wasm)).toBe(true);
  });

  it("reports esbuild's errors and writes nothing", { timeout: 60_000 }, async () => {
    const { workspace, writes } = memoryWorkspace({ ...FIXTURE, "src/extension.ts": 'import "missing-package";\n' });
    const log: string[] = [];
    expect(await runBuild(workspace, (line) => log.push(line), wasm)).toBe(false);
    expect(writes).toEqual([]);
    expect(log.join("\n")).toContain('Could not resolve "missing-package"');
  });
});

// The shim's model, over a VS Code whose language model streams `chunks`.
const lm = vi.hoisted(() => ({ chunks: [] as string[], fail: undefined as Error | undefined, requests: [] as { messages: { role: string; text: string }[]; options: unknown }[], cancelled: 0, models: 1 }));
vi.mock("vscode", () => ({
  LanguageModelChatMessage: { User: (text: string) => ({ role: "user", text }), Assistant: (text: string) => ({ role: "assistant", text }) },
  CancellationTokenSource: class {
    token = {};
    cancel() {
      lm.cancelled++;
    }
  },
  lm: {
    selectChatModels: async (selector: { vendor: string }) =>
      selector.vendor === "appos" && lm.models
        ? [
            {
              async sendRequest(messages: { role: string; text: string }[], options: unknown) {
                lm.requests.push({ messages, options });
                return {
                  text: (async function* () {
                    for (const chunk of lm.chunks) yield chunk;
                    if (lm.fail) throw lm.fail;
                  })(),
                };
              },
            },
          ]
        : [],
  },
}));

const call = (prompt: LanguageModelV4CallOptions["prompt"], extra: Partial<LanguageModelV4CallOptions> = {}): LanguageModelV4CallOptions => ({ prompt, ...extra });
const parts = async (stream: ReadableStream<LanguageModelV4StreamPart>) => {
  const out: LanguageModelV4StreamPart[] = [];
  for await (const part of stream) out.push(part);
  return out;
};

describe("the AI SDK shim", () => {
  beforeEach(() => {
    Object.assign(lm, { chunks: ["Hel", "lo"], fail: undefined, requests: [], cancelled: 0, models: 1 });
  });

  it("streams VS Code's text as a LanguageModelV4 stream, with the model id as a hint", async () => {
    const { anthropic } = await import("../../apps/vscode/extensions/runner/ai-sdk-shim");
    const model = anthropic("claude-opus-5-5");
    expect(model).toMatchObject({ specificationVersion: "v4", provider: "anthropic", modelId: "claude-opus-5-5" });
    const { stream } = await model.doStream(
      call([
        { role: "system", content: "Be brief." },
        { role: "user", content: [{ type: "text", text: "Hi" }] },
        { role: "assistant", content: [{ type: "text", text: "Hello!" }] },
        { role: "user", content: [{ type: "text", text: "Again" }] },
      ]),
    );
    expect(await parts(stream)).toEqual([
      { type: "stream-start", warnings: [] },
      { type: "text-start", id: "text" },
      { type: "text-delta", id: "text", delta: "Hel" },
      { type: "text-delta", id: "text", delta: "lo" },
      { type: "text-end", id: "text" },
      { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: expect.any(Object) },
    ]);
    expect(lm.requests[0]).toEqual({
      messages: [
        { role: "user", text: "Be brief." },
        { role: "user", text: "Hi" },
        { role: "assistant", text: "Hello!" },
        { role: "user", text: "Again" },
      ],
      options: { modelOptions: { model: "claude-opus-5-5" } },
    });
  });

  it("collects the stream for doGenerate, and warns about what VS Code's API can't take", async () => {
    const { openai } = await import("../../apps/vscode/extensions/runner/ai-sdk-shim");
    const result = await openai("gpt").doGenerate(
      call([{ role: "user", content: [{ type: "text", text: "Hi" }, { type: "file", data: { type: "data", data: "x" }, mediaType: "image/png" }] }], {
        tools: [{ type: "function", name: "t", inputSchema: { type: "object" } }],
      }),
    );
    expect(result.content).toEqual([{ type: "text", text: "Hello" }]);
    expect(result.warnings.map((w) => w.type === "unsupported" && w.feature)).toEqual(["tools", "non-text parts"]);
  });

  it("ends the stream with an error part when VS Code's response fails, and cancels on abort", async () => {
    const { anthropic } = await import("../../apps/vscode/extensions/runner/ai-sdk-shim");
    lm.fail = new Error("boom");
    const abort = new AbortController();
    const { stream } = await anthropic("claude").doStream(call([{ role: "user", content: [{ type: "text", text: "Hi" }] }], { abortSignal: abort.signal }));
    expect((await parts(stream)).at(-1)).toEqual({ type: "error", error: lm.fail });
    abort.abort();
    expect(lm.cancelled).toBe(1);
  });

  it("exports the providers' create functions and model methods, all the same model", async () => {
    const shim = await import("../../apps/vscode/extensions/runner/ai-sdk-shim");
    for (const make of [shim.createAnthropic(), shim.anthropic.chat, shim.anthropic.languageModel, shim.anthropic.messages])
      expect(make("claude")).toMatchObject({ specificationVersion: "v4", provider: "anthropic", modelId: "claude" });
    for (const make of [shim.createOpenAI(), shim.openai.chat, shim.openai.languageModel, shim.openai.responses, shim.openai.completion])
      expect(make("gpt")).toMatchObject({ specificationVersion: "v4", provider: "openai", modelId: "gpt" });
  });

  it("sends nothing for a request aborted before it starts", async () => {
    const { anthropic } = await import("../../apps/vscode/extensions/runner/ai-sdk-shim");
    const abort = new AbortController();
    abort.abort();
    await expect(anthropic("claude").doStream(call([{ role: "user", content: [{ type: "text", text: "Hi" }] }], { abortSignal: abort.signal }))).rejects.toThrow(/abort/i);
    expect(lm.requests).toEqual([]);
  });

  it("says so when there's no appOS model", async () => {
    const { anthropic } = await import("../../apps/vscode/extensions/runner/ai-sdk-shim");
    lm.models = 0;
    await expect(anthropic("claude").doStream(call([]))).rejects.toThrow(/No "appos" language model/);
  });
});
