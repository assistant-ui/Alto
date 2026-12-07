// The VS Code app's built-in extensions as the build collects them from apps/vscode/extensions/ (builtins.ts): a folder
// is one the app builds, a <publisher>.<name>.json one from Open VSX, and anything else fails naming itself.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectBuiltins, workbenchBuiltins } from "../../apps/vscode/builtins";

const EXTENSIONS = join(import.meta.dirname, "../../apps/vscode/extensions");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "vscode-builtins-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A folder in `root` laid out as a built-in, with `manifest` over a valid package.json. */
function addFolder(name: string, manifest: Record<string, unknown> = {}, files: Record<string, string> = {}) {
  mkdirSync(join(root, name), { recursive: true });
  const json = { name, publisher: "appos", version: "1.0.0", browser: "./extension.js", ...manifest };
  writeFileSync(join(root, name, "package.json"), JSON.stringify(json));
  for (const [path, text] of Object.entries({ "extension.ts": "export function activate() {}\n", ...files })) {
    mkdirSync(join(root, name, path, ".."), { recursive: true });
    writeFileSync(join(root, name, path), text);
  }
}

describe("the app's built-in extensions", () => {
  it("are workspace-fs and the runner, workspace-fs with its proposed API and the runner with its wasm", () => {
    const { local, gallery } = collectBuiltins(EXTENSIONS);
    expect(local.map((b) => [b.id, b.files, b.proposedApi, b.assets !== undefined])).toEqual([
      ["appos.runner", ["package.json"], false, true],
      ["appos.workspace-fs", ["package.json", "package.nls.json"], true, false],
    ]);
    expect(gallery).toEqual([]);
    expect(workbenchBuiltins({ local, gallery })).toEqual({ paths: ["/runner", "/workspace-fs"], gallery: [], proposedApi: ["appos.workspace-fs"] });
  });
});

describe("collectBuiltins", () => {
  it("takes a new folder as a built-in, with its other files as they are and its TypeScript left to the build", () => {
    cpSync(EXTENSIONS, root, { recursive: true });
    addFolder("terminal", { enabledApiProposals: ["terminalDataWriteEvent"] }, { "media/icon.svg": "<svg/>", "pty.ts": "", "assets.mts": "export default {};" });
    const { local } = collectBuiltins(root);
    expect(local.map((b) => b.name)).toEqual(["runner", "terminal", "workspace-fs"]);
    const terminal = local[1];
    expect(terminal).toMatchObject({ id: "appos.terminal", entry: join(root, "terminal/extension.ts"), assets: join(root, "terminal/assets.mts"), proposedApi: true });
    expect(terminal.files).toEqual(["media/icon.svg", "package.json"]);
    expect(workbenchBuiltins(collectBuiltins(root)).paths).toEqual(["/runner", "/terminal", "/workspace-fs"]);
  });

  it("takes <publisher>.<name>.json as an Open VSX extension, with preRelease when it says so", () => {
    writeFileSync(join(root, "redhat.vscode-yaml.json"), "{}");
    writeFileSync(join(root, "rust-lang.rust-analyzer.json"), '{ "preRelease": true }');
    expect(collectBuiltins(root)).toEqual({ local: [], gallery: [{ id: "redhat.vscode-yaml" }, { id: "rust-lang.rust-analyzer", preRelease: true }] });
  });

  it.each<[string, () => void, string]>([
    ["a folder without package.json", () => mkdirSync(join(root, "empty")), "extensions/empty has no package.json."],
    ["a package.json that isn't JSON", () => (addFolder("bad"), writeFileSync(join(root, "bad/package.json"), "{")), "extensions/bad/package.json: "],
    ["a package.json that isn't an object", () => (addFolder("list"), writeFileSync(join(root, "list/package.json"), "[]")), "extensions/list/package.json isn't an object."],
    ["a name that isn't the folder's", () => addFolder("shell", { name: "terminal" }), 'extensions/shell/package.json names "terminal", not its folder\'s "shell".'],
    ["no publisher", () => addFolder("anon", { publisher: undefined }), "extensions/anon/package.json has no publisher."],
    ["another entry", () => addFolder("main", { browser: "./dist/main.js" }), 'extensions/main/package.json\'s browser is "./dist/main.js", not "./extension.js", which the build writes.'],
    ["no extension.ts", () => (addFolder("js"), rmSync(join(root, "js/extension.ts"))), "extensions/js has no extension.ts, which the build makes extension.js from."],
    ["a stray file", () => writeFileSync(join(root, "notes.md"), ""), "extensions/notes.md is neither an extension's folder nor an Open VSX extension's <publisher>.<name>.json."],
    ["a gallery file without a publisher", () => writeFileSync(join(root, "yaml.json"), "{}"), "extensions/yaml.json: name an Open VSX extension's file <publisher>.<name>.json."],
    ["a gallery file that isn't an object", () => writeFileSync(join(root, "a.b.json"), "true"), "extensions/a.b.json isn't an object."],
    ["a gallery file with other options", () => writeFileSync(join(root, "a.b.json"), '{ "version": "1" }'), 'extensions/a.b.json: only "preRelease" goes here, not version.'],
    ["a gallery preRelease that isn't a boolean", () => writeFileSync(join(root, "a.b.json"), '{ "preRelease": "yes" }'), 'extensions/a.b.json: "preRelease" is true or false.'],
  ])("fails on %s, naming it", (_, make, message) => {
    make();
    expect(() => collectBuiltins(root)).toThrow(message);
  });
});
