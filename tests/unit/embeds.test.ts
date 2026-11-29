// Another app's page in an app (src/lib/embeds.ts, appos.embed): which pages an app offers (appos.embeddable), what a
// selection and a slot's box may be, and the SDK's selection both ways. The shell's frames: tests/e2e/app-embed.spec.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEmbeddable } from "../../src/lib/swbn/manifest";
import { embeddable, readRect, readSelection } from "../../src/lib/embeds";

describe("appos.embeddable", () => {
  it("keeps paths on the app's origin, once each", () => {
    expect(parseEmbeddable(["/composer", "/composer", "/a/b"])).toEqual(["/composer", "/a/b"]);
  });
  it("drops what isn't one of its pages", () => {
    expect(parseEmbeddable(["composer", "//evil.example/x", "/\\x", "/__appos/boot.html", "/a?b", "/a#b", "/a b", 3, null])).toBeUndefined();
    expect(parseEmbeddable("/composer")).toBeUndefined();
  });
  it("is what a page's path is checked against, its query aside", () => {
    const app = { embeddable: ["/composer"] };
    expect(embeddable(app, "/composer")).toBe(true);
    expect(embeddable(app, "/composer?thread=X")).toBe(true);
    expect(embeddable(app, "/board")).toBe(false);
    expect(embeddable(app, "//composer")).toBe(false);
    expect(embeddable({}, "/composer")).toBe(false);
  });
});

describe("a selection", () => {
  it("is an address and words, with its lines when they make sense", () => {
    expect(readSelection({ address: "a.md", lines: [2, 3], text: "x" })).toEqual({ address: "a.md", lines: [2, 3], text: "x" });
    expect(readSelection({ address: "a.md", lines: [3, 2], text: "x" })).toEqual({ address: "a.md", text: "x" });
    expect(readSelection({ address: "a.md", lines: [0, 2], text: "x" })).toEqual({ address: "a.md", text: "x" });
  });
  it("is nothing without words or an address", () => {
    for (const bad of [null, "x", { address: "a", text: "  " }, { address: "", text: "x" }, { address: "a\nb", text: "x" }, { text: "x" }]) expect(readSelection(bad)).toBeNull();
  });
  it("carries at most 20,000 characters", () => {
    expect(readSelection({ address: "a", text: "x".repeat(30_000) })!.text).toHaveLength(20_000);
  });
});

describe("a slot's box", () => {
  it("is four finite numbers, its size not negative", () => {
    expect(readRect({ x: -4, y: 10, width: 300, height: 0 })).toEqual({ x: -4, y: 10, width: 300, height: 0 });
    for (const bad of [null, { x: 0, y: 0, width: -1, height: 1 }, { x: Number.NaN, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 1e9, height: 1 }]) expect(readRect(bad)).toBeNull();
  });
});

const SHELL = "http://localhost:10031";

/** A frame under a shell that answers appos:hello with `hello`; `deliver` sends it a message from the shell. */
function fakeFrame(hello: Record<string, unknown>) {
  const listeners = new Set<(e: unknown) => void>();
  const posted: Record<string, unknown>[] = [];
  const parent = {
    postMessage(data: Record<string, unknown>) {
      posted.push(data);
      if (data.type === "appos:hello") queueMicrotask(() => deliver({ type: "appos:hello:reply", id: data.id, ...hello }));
    },
  };
  const deliver = (data: unknown) => {
    for (const fn of [...listeners]) fn({ source: parent, origin: SHELL, data });
  };
  // Only messages come (the page's DOMContentLoaded and the like never do here).
  const win: Record<string, unknown> = {
    addEventListener: (type: string, fn: (e: unknown) => void) => type === "message" && listeners.add(fn),
    removeEventListener: (_: string, fn: (e: unknown) => void) => listeners.delete(fn),
  };
  win.parent = parent;
  for (const [k, v] of Object.entries({
    window: win,
    addEventListener: win.addEventListener,
    removeEventListener: win.removeEventListener,
    location: { ancestorOrigins: [SHELL], hash: "", search: "", pathname: "/", href: "http://k1.localhost:10032/" },
    document: { title: "Test", referrer: "", documentElement: { dataset: { apposColorScheme: "light" }, style: {}, classList: { toggle() {} } } },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }))
    vi.stubGlobal(k, v);
  return { posted, deliver };
}

const load = async () => (await import("../../packages/appos-client/src/index")).appos;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the SDK's selection", () => {
  it("tells the shell what is selected, in its shape, or that nothing is", async () => {
    const frame = fakeFrame({ did: "did:key:a", version: "1", hash: "h" });
    const appos = await load();
    appos.setSelection({ address: "notes/plan.md", lines: [2, 3], text: "two\nthree", extra: 1 } as never);
    appos.setSelection(null);
    expect(frame.posted).toEqual([
      { type: "appos:selection", selection: { address: "notes/plan.md", lines: [2, 3], text: "two\nthree" } },
      { type: "appos:selection", selection: null },
    ]);
    expect(() => appos.setSelection({ text: "x" } as never)).toThrow(TypeError);
  });

  it("is heard by a page another app shows: now, then as it changes", async () => {
    const app = { did: "did:key:host", name: "Blueprints" };
    const frame = fakeFrame({ did: "did:key:b", version: "1", hash: "h", embedded: { app }, selection: { address: "a.md", text: "first", app } });
    const appos = await load();
    const heard: unknown[] = [];
    appos.onSelection((s) => heard.push(s && s.text));
    await vi.waitFor(() => expect(heard).toEqual(["first"]));
    frame.deliver({ type: "appos:selection", selection: { address: "a.md", text: "second", app } });
    frame.deliver({ type: "appos:selection", selection: null });
    expect(heard).toEqual(["first", "second", null]);
  });

  it("says nothing to a page no app shows", async () => {
    fakeFrame({ did: "did:key:b", version: "1", hash: "h" });
    const appos = await load();
    const heard: unknown[] = [];
    appos.onSelection((s) => heard.push(s));
    await appos.ready();
    expect(heard).toEqual([]);
  });
});
