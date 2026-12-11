import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Bundle } from "wbn";

// The installed-apps store needs DOMParser (for bundle metadata) and window
// events, so it is faked here; dev apps run on fake-indexeddb for real.
const installed: { id: string; name: string; bundle: ArrayBuffer; source: unknown }[] = [];
vi.mock("../../src/lib/apps", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/lib/apps")>();
  const summary = (a: (typeof installed)[number]) => ({
    id: a.id,
    key: "k",
    name: a.name,
    source: a.source,
    size: a.bundle.byteLength,
    addedAt: 0,
  });
  return {
    ...real,
    listApps: async () => installed.map(summary),
    installBundle: async (bundle: ArrayBuffer, source: unknown) => {
      const app = { id: `app-${installed.length + 1}`, name: "Promoted", bundle, source };
      installed.push(app);
      return summary(app);
    },
    replaceBundle: async (id: string, bundle: ArrayBuffer, source: unknown) => {
      const app = installed.find((a) => a.id === id)!;
      Object.assign(app, { bundle, source });
      return summary(app);
    },
    installFromUrl: async (url: string) => {
      const app = { id: "from-url", name: url, bundle: new ArrayBuffer(3), source: url };
      installed.push(app);
      return summary(app);
    },
  };
});

const { parseSignedBundle } = await import("../../src/lib/swbn/integrity");
const { resetDevDb, onDevAppsChanged } = await import("../../src/lib/dev-apps");
const { callTool, createTools, toolList } = await import("../../src/lib/tools");
const { TOOL_DEFS } = await import("../../src/lib/tool-defs");
const { pushLog, markRunning } = await import("../../src/lib/logs");
const { registerWebMcpTools } = await import("../../src/lib/webmcp");

const navigate = vi.fn();
let tools: ReturnType<typeof createTools>;

beforeEach(() => {
  indexedDB = new IDBFactory();
  resetDevDb();
  installed.length = 0;
  navigate.mockReset();
  tools = createTools({ navigate, runningApps: () => [] });
});

async function newApp(name = "Hello", template?: string) {
  return (await tools.create_dev_app({ name, template })) as { id: string; files: string[] };
}

describe("tool definitions", () => {
  it("every def has an implementation and an object schema", () => {
    for (const def of TOOL_DEFS) {
      expect(typeof tools[def.name]).toBe("function");
      expect(def.inputSchema.type).toBe("object");
      for (const r of def.inputSchema.required ?? []) {
        expect(def.inputSchema.properties).toHaveProperty(r);
      }
    }
    expect(TOOL_DEFS.map((t) => t.name)).toEqual([
      "list_apps",
      "create_dev_app",
      "write_file",
      "read_file",
      "list_files",
      "delete_file",
      "open_app",
      "get_app_logs",
      "promote_dev_app",
      "install_app_from_url",
    ]);
  });
});

describe("dev app tools", () => {
  it("creates a dev app from a template and lists it", async () => {
    const app = await newApp();
    expect(app.id).toMatch(/^dev-/);
    expect(app.files).toEqual(["/index.html", "/main.js", "/style.css"]);
    const list = (await tools.list_apps({})) as { dev: { id: string; files: number }[] };
    expect(list.dev).toEqual([expect.objectContaining({ id: app.id, files: 3 })]);
    expect(((await newApp("Empty", "empty")) as { files: string[] }).files).toEqual([]);
  });

  it("writes, reads, lists and deletes files, normalizing paths", async () => {
    const { id } = await newApp("A", "empty");
    const changes: unknown[] = [];
    const off = onDevAppsChanged((c) => changes.push(c));
    const w = (await tools.write_file({ appId: id, path: "src/app.js", content: "x" })) as {
      path: string;
      created: boolean;
    };
    expect(w).toMatchObject({ ok: true, path: "/src/app.js", created: true });
    expect(changes).toContainEqual({ id, path: "/src/app.js", kind: "file" });
    expect(await tools.read_file({ appId: id, path: "/src/app.js" })).toEqual({
      path: "/src/app.js",
      content: "x",
    });
    await tools.write_file({ appId: id, path: "/index.html", content: "<p>hi</p>" });
    expect(await tools.list_files({ appId: id })).toEqual({
      files: [
        { path: "/index.html", size: 9 },
        { path: "/src/app.js", size: 1 },
      ],
    });
    await tools.delete_file({ appId: id, path: "src/app.js" });
    expect((await tools.list_files({ appId: id })) as unknown).toEqual({
      files: [{ path: "/index.html", size: 9 }],
    });
    off();
  });

  it("rejects bad paths and unknown apps with readable errors", async () => {
    const { id } = await newApp();
    expect(await callTool(tools, "write_file", { appId: id, path: "../x", content: "" })).toEqual({
      ok: false,
      error: expect.stringContaining(".."),
    });
    expect(
      await callTool(tools, "write_file", { appId: id, path: "/__appos/sw.js", content: "" }),
    ).toEqual({ ok: false, error: expect.stringContaining("reserved") });
    expect(await callTool(tools, "read_file", { appId: "dev-nope", path: "/a" })).toEqual({
      ok: false,
      error: "No dev app with id dev-nope",
    });
    expect(await callTool(tools, "read_file", { appId: id })).toEqual({
      ok: false,
      error: '"path" must be a non-empty string',
    });
    expect(await callTool(tools, "nope", {})).toEqual({ ok: false, error: "Unknown tool nope" });
  });

  it("open_app routes dev apps to the viewer and installed apps full screen", async () => {
    const { id } = await newApp();
    await tools.open_app({ appId: id });
    expect(navigate).toHaveBeenLastCalledWith(`/dev/${id}`);
    await tools.install_app_from_url({ url: "https://x.example/a.wbn" });
    await tools.open_app({ appId: "from-url" });
    expect(navigate).toHaveBeenLastCalledWith("/apps/from-url");
    expect((await callTool(tools, "open_app", { appId: "missing" })).ok).toBe(false);
  });

  it("get_app_logs returns entries after `since` and hints when not running", async () => {
    const { id } = await newApp();
    expect(await tools.get_app_logs({ appId: id })).toMatchObject({
      running: false,
      logs: [],
      hint: expect.stringContaining("open_app"),
    });
    const a = pushLog(id, { level: "log", text: "one", time: 1 });
    pushLog(id, { level: "error", text: "two", time: 2 });
    const running = createTools({ navigate, runningApps: () => [id] });
    const unmark = markRunning(id);
    const r = (await running.get_app_logs({ appId: id, since: a.seq })) as {
      running: boolean;
      logs: { text: string; level: string }[];
    };
    expect(r.running).toBe(true);
    expect(r.logs.map((l) => [l.level, l.text])).toEqual([["error", "two"]]);
    unmark();
  });

  it("promote_dev_app bundles the files, installs, then updates in place", async () => {
    const { id } = await newApp("Promo", "empty");
    expect((await callTool(tools, "promote_dev_app", { appId: id })).ok).toBe(false); // no index.html
    await tools.write_file({ appId: id, path: "/index.html", content: "<title>Promo</title>v1" });
    await tools.write_file({ appId: id, path: "/app.js", content: "export {}" });
    const first = (await tools.promote_dev_app({ appId: id })) as {
      installedAppId: string;
      updated: boolean;
    };
    expect(first.updated).toBe(false);
    expect(installed).toHaveLength(1);
    // Signed as a did:key with the dev app's release key.
    const signed = parseSignedBundle(new Uint8Array(installed[0].bundle));
    expect(signed.webBundleId).toMatch(/^did:key:z6Mk/);
    const bundle = new Bundle(signed.bundle);
    expect(bundle.primaryURL).toBe("/");
    const body = (u: string) => new TextDecoder().decode(bundle.getResponse(u).body);
    // The page links a manifest named for the dev app, which it had none of.
    expect(body("/")).toBe('<link rel="manifest" href="/manifest.webmanifest"><title>Promo</title>v1');
    expect(JSON.parse(body("/manifest.webmanifest"))).toEqual({ name: "Promo", start_url: "/" });
    expect(bundle.getResponse("/app.js").headers["content-type"]).toMatch(/javascript/);
    expect(installed[0].source).toEqual({ kind: "dev", value: "Promo" });

    await tools.write_file({ appId: id, path: "/index.html", content: "v2" });
    const second = (await tools.promote_dev_app({ appId: id })) as typeof first;
    expect(second).toMatchObject({ installedAppId: first.installedAppId, updated: true });
    expect(installed).toHaveLength(1);
    const again = parseSignedBundle(new Uint8Array(installed[0].bundle));
    expect(again.webBundleId).toBe(signed.webBundleId);
    expect(new TextDecoder().decode(new Bundle(again.bundle).getResponse("/").body)).toBe('<link rel="manifest" href="/manifest.webmanifest">v2');
  });
});

describe("WebMCP registration", () => {
  it("uses registerTool with an abort signal, wrapping execute", async () => {
    const registered: { name: string; execute: (i: Record<string, unknown>) => Promise<unknown> }[] = [];
    let signal: AbortSignal | undefined;
    const mc = {
      registerTool: (tool: (typeof registered)[number], opts?: { signal?: AbortSignal }) => {
        registered.push(tool);
        signal = opts?.signal;
      },
    };
    const { mode, dispose } = registerWebMcpTools(toolList({ navigate }), mc);
    expect(mode).toBe("registerTool");
    expect(registered.map((t) => t.name)).toEqual(TOOL_DEFS.map((t) => t.name));
    const created = (await registered.find((t) => t.name === "create_dev_app")!.execute({
      name: "Via WebMCP",
    })) as { id: string };
    expect(created.id).toMatch(/^dev-/);
    dispose();
    expect(signal?.aborted).toBe(true);
  });

  it("falls back to provideContext, and to nothing", () => {
    const provide = vi.fn();
    expect(registerWebMcpTools(toolList({ navigate }), { provideContext: provide }).mode).toBe(
      "provideContext",
    );
    expect(provide.mock.calls[0][0].tools).toHaveLength(TOOL_DEFS.length);
    expect(registerWebMcpTools(toolList({ navigate }), undefined).mode).toBe("none");
  });
});
