// The VS Code app's workbench options (apps/vscode/src/options.ts): one module per concern in options/, merged into
// the object create() takes. Here with the real modules, a stand-in for the embedder API and the built-in list the
// Vite config makes (virtual:vscode-builtins).
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { openStore } from "../../apps/vscode/src/store";
import { mergeOptions, type OptionContext, type WorkbenchApi, workbenchOptions } from "../../apps/vscode/src/options";

// A per-app origin's page, as appos-client reads it once it loads, and its prefers-color-scheme, which the shell sets
// (light until a test changes it).
const { LABEL, page } = vi.hoisted(() => {
  const label = "a".repeat(52);
  vi.stubGlobal("document", { title: "VS Code" });
  vi.stubGlobal("location", new URL(`https://${label}.localhost/?folder=x`));
  vi.stubGlobal("window", { addEventListener() {} });
  const page = { dark: false, listeners: [] as (() => void)[] };
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(prefers-color-scheme: dark)" && page.dark;
    },
    addEventListener: (_type: string, listener: () => void) => page.listeners.push(listener),
  }));
  return { LABEL: label, page };
});
vi.mock("virtual:vscode-builtins", () => ({
  default: { paths: ["/runner", "/workspace-fs"], gallery: [{ id: "redhat.vscode-yaml" }], proposedApi: ["appos.workspace-fs"] },
}));


describe("mergeOptions", () => {
  it("takes an option one part sets as it is, getters and all, and leaves out undefined ones", () => {
    let dark = false;
    const scheme = {
      get dark() {
        return dark;
      },
    };
    const merged = mergeOptions([{ hostColorScheme: scheme, commands: undefined }, { trusted: true }]);
    expect(merged).toEqual({ hostColorScheme: scheme, trusted: true });
    dark = true;
    expect((merged.hostColorScheme as typeof scheme).dark).toBe(true);
  });

  it("concatenates arrays, joins Maps and joins plain objects key by key, at any depth", () => {
    const merged = mergeOptions([
      { productConfiguration: { extensionsGallery: { serviceUrl: "s" } }, commands: [1], messagePorts: new Map([["a", 1]]) },
      { productConfiguration: { webviewContentExternalBaseUrlTemplate: "t", extensionsGallery: { itemUrl: "i" } }, commands: [2], messagePorts: new Map([["b", 2]]) },
    ]);
    expect(merged).toEqual({
      productConfiguration: { extensionsGallery: { serviceUrl: "s", itemUrl: "i" }, webviewContentExternalBaseUrlTemplate: "t" },
      commands: [1, 2],
      messagePorts: new Map([["a", 1], ["b", 2]]),
    });
  });

  it("refuses two parts setting the same option to anything else, naming it", () => {
    expect(() => mergeOptions([{ trusted: true }, { trusted: false }])).toThrow("Two workbench option modules set trusted.");
    expect(() => mergeOptions([{ configurationDefaults: { a: 1 } }, { configurationDefaults: { a: 2 } }])).toThrow("Two workbench option modules set configurationDefaults.a.");
    expect(() => mergeOptions([{ messagePorts: new Map([["x", 1]]) }, { messagePorts: new Map([["x", 2]]) }])).toThrow('Two workbench option modules set messagePorts "x".');
    expect(() => mergeOptions([{ commands: [] }, { commands: {} }])).toThrow("Two workbench option modules set commands.");
  });
});

describe("workbenchOptions", () => {
  const vscode: WorkbenchApi = {
    create: () => ({ dispose() {} }),
    URI: {
      from: (c) => c,
      parse: (value) => ({ scheme: "parsed", path: value }),
      joinPath: (base, ...paths) => ({ ...base, path: [base.path, ...paths].join("/") }),
    },
    Emitter: class<T> {
      readonly event = (_listener: (e: T) => unknown) => ({ dispose() {} });
      fire() {}
    },
    commands: { executeCommand: async () => undefined },
  };
  const context = (devHost?: OptionContext["devHost"]): OptionContext => ({
    vscode,
    db: {} as IDBDatabase,
    folder: devHost ? undefined : "f1/Workspace",
    folderUri: { scheme: "appos-device", path: "/f1/Workspace" },
    devHost,
    takeRun: () => undefined,
  });


  it("are every concern's, as the page started the workbench with before they were split", async () => {
    const options = workbenchOptions(context());
    expect(Object.keys(options).sort()).toEqual([
      "additionalBuiltinExtensions",
      "commands",
      "configurationDefaults",
      "enabledExtensionProposedApi",
      "hostColorScheme",
      "initialColorTheme",
      "languageModelProvider",
      "messagePorts",
      "productConfiguration",
      "secretStorageProvider",
      "webWorkerExtensionHostOrigin",
      "workspaceProvider",
    ]);
    expect(options).toMatchObject({
      additionalBuiltinExtensions: [
        { scheme: "parsed", path: `https://${LABEL}.localhost/runner` },
        { scheme: "parsed", path: `https://${LABEL}.localhost/workspace-fs` },
        { id: "redhat.vscode-yaml" },
      ],
      enabledExtensionProposedApi: ["appos.workspace-fs"],
      productConfiguration: {
        extensionsGallery: { serviceUrl: "https://open-vsx.org/vscode/gallery" },
        webviewContentExternalBaseUrlTemplate: expect.stringContaining("{{uuid}}.vscode-cdn.net"),
      },
      webWorkerExtensionHostOrigin: `https://${LABEL}-companion.localhost`,
      workspaceProvider: { workspace: { folderUri: { path: "/f1/Workspace" } }, trusted: true },
      configurationDefaults: { "chat.disableAIFeatures": true, "workbench.startupEditor": "none" },
      initialColorTheme: { themeType: "light" },
      hostColorScheme: { dark: false },
      languageModelProvider: { vendor: "appos", extensionId: "appos.workspace-fs" },
      secretStorageProvider: { type: "persisted" },
    });
    expect([...(options.messagePorts as Map<string, MessagePort>).keys()]).toEqual(["appos.workspace-fs"]);
    expect((options.commands as { id: string }[]).map((c) => c.id)).toEqual(["appos.devHost.open", "appos.devHost.show", "appos.devHost.close"]);
    (options.messagePorts as Map<string, MessagePort>).get("appos.workspace-fs")?.close();
  });

  it("as the runner's Extension Development Host: no folder, the extension to develop, and none of the dev host's commands", async () => {
    const bridge = new MessageChannel();
    const options = workbenchOptions(context({ extension: "vscode-userdata:/dev/ext", bridge: bridge.port1 }));
    expect(options.commands).toBeUndefined();
    expect(options.developmentOptions).toEqual({ extensions: [{ scheme: "parsed", path: "vscode-userdata:/dev/ext" }] });
    expect(options.workspaceProvider).toMatchObject({ workspace: undefined });
    (options.messagePorts as Map<string, MessagePort>).get("appos.workspace-fs")?.close();
    bridge.port1.close();
  });

  it("start in the page's light or dark and tell the workbench when the shell changes it", () => {
    page.dark = true;
    onTestFinished(() => void (page.dark = false));
    const heard: unknown[] = [];
    const options = workbenchOptions({
      ...context(),
      vscode: {
        ...vscode,
        Emitter: class<T> {
          readonly event = (listener: (e: T) => unknown) => (heard.push(listener), { dispose() {} });
          fire(e: T) {
            for (const listener of heard) (listener as (e: T) => unknown)(e);
          }
        },
      },
    });
    expect(options.initialColorTheme).toEqual({ themeType: "dark" });
    const host = options.hostColorScheme as { dark: boolean; onDidChange(listener: () => void): unknown };
    let changes = 0;
    host.onDidChange(() => changes++);
    page.dark = false;
    for (const listener of page.listeners) listener();
    expect(host.dark).toBe(false);
    expect(changes).toBe(1);
  });

  it("keeps the workbench's secrets in the app origin's store", async () => {
    // fake-indexeddb/auto would put them on the stand-in window.
    vi.stubGlobal("indexedDB", indexedDB);
    vi.stubGlobal("IDBKeyRange", IDBKeyRange);
    const db = await openStore();
    const options = workbenchOptions({ ...context(), db });
    const secrets = options.secretStorageProvider as { set(k: string, v: string): Promise<void>; get(k: string): Promise<string | undefined>; delete(k: string): Promise<void>; keys(): Promise<string[]> };
    await secrets.set("github.auth", "token");
    expect(await secrets.get("github.auth")).toBe("token");
    expect(await secrets.keys()).toEqual(["github.auth"]);
    await secrets.delete("github.auth");
    expect(await secrets.get("github.auth")).toBeUndefined();
    (options.messagePorts as Map<string, MessagePort>).get("appos.workspace-fs")?.close();
    db.close();
  });

  it("opens another of this device's folders as this page on it, and refuses any other", async () => {
    const assign = vi.fn();
    const before = location;
    vi.stubGlobal("location", Object.assign(new URL(`https://${LABEL}.localhost/?folder=x`), { assign }));
    onTestFinished(() => void vi.stubGlobal("location", before));
    const options = workbenchOptions(context());
    const { open } = options.workspaceProvider as { open(w: { folderUri?: { scheme: string; path: string } }): Promise<boolean> };
    expect(await open({ folderUri: { scheme: "file", path: "/etc" } })).toBe(false);
    expect(await open({})).toBe(false);
    expect(await open({ folderUri: { scheme: "appos-device", path: "/f2/Workspace" } })).toBe(true);
    expect(String(assign.mock.calls[0][0])).toBe(`https://${LABEL}.localhost/?folder=f2%2FWorkspace`);
    (options.messagePorts as Map<string, MessagePort>).get("appos.workspace-fs")?.close();
  });
});
