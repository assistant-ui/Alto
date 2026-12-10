// appos-client's optional shell additions: appos.setBadge(count) (appos:badge, no reply),
// appos.reportError(code, error) (appos:error-report, no reply) and appos.markSpace() (the hello's markSpace, 0 when absent).
import { afterEach, describe, expect, it, vi } from "vitest";

const SHELL = "http://localhost:10031";

/** A frame under a shell that answers appos:hello with `hello`, and keeps what the SDK posts. */
function fakeFrame(hello: Record<string, unknown> | undefined, { top = false } = {}) {
  const listeners = new Set<(e: unknown) => void>();
  const posted: { data: Record<string, unknown>; origin: string }[] = [];
  const parent = {
    postMessage(data: Record<string, unknown>, origin: string) {
      posted.push({ data, origin });
      if (data.type === "appos:hello" && hello)
        queueMicrotask(() => {
          for (const fn of listeners) fn({ source: parent, origin: SHELL, data: { type: "appos:hello:reply", id: data.id, ...hello } });
        });
    },
  };
  const win: Record<string, unknown> = {
    addEventListener: (_: string, fn: (e: unknown) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (e: unknown) => void) => listeners.delete(fn),
  };
  win.parent = top ? win : parent;
  const globals = {
    window: win,
    addEventListener: win.addEventListener,
    removeEventListener: win.removeEventListener,
    location: { ancestorOrigins: [SHELL], hash: "", search: "", pathname: "/", href: "http://k1.localhost:10032/" },
    document: { title: "Test", referrer: "", documentElement: { dataset: {}, style: {}, classList: { toggle() {} } } },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  return { globals, posted };
}

async function load(frame: ReturnType<typeof fakeFrame>) {
  for (const [k, v] of Object.entries(frame.globals)) vi.stubGlobal(k, v);
  return (await import("../../packages/appos-client/src/index")).appos;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("appos.reportError", () => {
  it("sends the shell an appos:error-report as the sandbox's are: code, the error's words, the page's path", async () => {
    const frame = fakeFrame(undefined);
    const appos = await load(frame);
    expect(appos.reportError("runs-didnt-load", new TypeError("HTTP 403"))).toBeUndefined();
    appos.reportError("file-didnt-open", "Not shared with you.");
    appos.reportError("no-words");
    expect(frame.posted).toEqual([
      { data: { type: "appos:error-report", report: { code: "runs-didnt-load", message: "TypeError: HTTP 403", route: "/" } }, origin: SHELL },
      { data: { type: "appos:error-report", report: { code: "file-didnt-open", message: "Not shared with you.", route: "/" } }, origin: SHELL },
      { data: { type: "appos:error-report", report: { code: "no-words", message: "", route: "/" } }, origin: SHELL },
    ]);
  });

  it("does nothing outside a shell", async () => {
    const frame = fakeFrame(undefined, { top: true });
    const appos = await load(frame);
    appos.reportError("x", "y");
    expect(frame.posted).toEqual([]);
  });
});

describe("appos.setBadge", () => {
  it("tells the shell the count, to its origin, and waits for nothing", async () => {
    const frame = fakeFrame(undefined);
    const appos = await load(frame);
    expect(appos.setBadge(3)).toBeUndefined();
    appos.setBadge(0);
    expect(frame.posted).toEqual([
      { data: { type: "appos:badge", count: 3 }, origin: SHELL },
      { data: { type: "appos:badge", count: 0 }, origin: SHELL },
    ]);
  });

  it("takes only a whole number, 0 or more", async () => {
    const frame = fakeFrame(undefined);
    const appos = await load(frame);
    for (const bad of [-1, 1.5, Number.NaN, Infinity, 2 ** 60, "3", null, undefined]) {
      expect(() => appos.setBadge(bad as number)).toThrow(RangeError);
    }
    expect(frame.posted).toEqual([]);
  });

  it("does nothing outside a shell", async () => {
    const frame = fakeFrame(undefined, { top: true });
    const appos = await load(frame);
    appos.setBadge(2);
    expect(frame.posted).toEqual([]);
  });
});

describe("appos.markSpace", () => {
  it("is the hello's markSpace", async () => {
    const appos = await load(fakeFrame({ did: "did:key:z", version: "1", hash: "h", markSpace: 44 }));
    expect(await appos.markSpace()).toBe(44);
  });

  it("is 0 when the shell sends none, or something that isn't a size", async () => {
    for (const markSpace of [undefined, -8, Number.NaN, "44", null]) {
      vi.resetModules();
      const appos = await load(fakeFrame({ did: "did:key:z", version: "1", hash: "h", ...(markSpace === undefined ? {} : { markSpace }) }));
      expect(await appos.markSpace()).toBe(0);
    }
  });

  it("is 0 outside a shell, without asking", async () => {
    const frame = fakeFrame(undefined, { top: true });
    const appos = await load(frame);
    expect(await appos.markSpace()).toBe(0);
    expect(frame.posted).toEqual([]);
  });
});
