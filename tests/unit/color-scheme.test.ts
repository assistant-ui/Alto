// Light or dark from the shell: the host side (src/lib/color-scheme.ts), the
// sandbox's agent in the app's page (sandbox/src/inject.ts) and the SDK's
// theme (packages/appos-client/src/theme.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { colorSchemeMessage, isColorScheme, resolveColorScheme, watchColorScheme } from "../../src/lib/color-scheme";
import { agentScript } from "../../sandbox/src/inject";

const SHELL = "http://localhost:10031";

/** A matchMedia whose dark preference the test flips. */
function fakeMedia(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return dark;
    },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  return {
    matchMedia: () => query,
    set(next: boolean) {
      dark = next;
      for (const fn of listeners) fn();
    },
    listeners,
  };
}

/** Just enough of a page for the agent and the SDK. */
function fakePage({ dark = false, stored, manual = false }: { dark?: boolean; stored?: string; manual?: boolean } = {}) {
  const media = fakeMedia(dark);
  const classes = new Set<string>();
  const root = {
    dataset: (manual ? { apposTheme: "manual" } : {}) as Record<string, string | undefined>,
    style: {} as Record<string, string>,
    classList: {
      toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
      contains: (c: string) => classes.has(c),
    },
  };
  const storage = new Map<string, string>(stored ? [["appos:color-scheme", stored]] : []);
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const events: unknown[] = [];
  const parent = { postMessage: () => {} };
  const window = {
    parent,
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: (type: string, fn: (e: unknown) => void) =>
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn)),
    dispatchEvent: (e: { type: string; detail?: unknown }) => {
      events.push(e.detail);
      for (const fn of listeners.get(e.type) ?? []) fn(e);
      return true;
    },
  };
  const globals = {
    window,
    document: { documentElement: root },
    location: { ancestorOrigins: [SHELL], pathname: "/", search: "", hash: "" },
    history: { pushState() {}, replaceState() {} },
    sessionStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
    matchMedia: media.matchMedia,
    CustomEvent: class {
      constructor(
        readonly type: string,
        init: { detail?: unknown },
      ) {
        Object.assign(this, init);
      }
    },
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
  };
  const message = (data: unknown, origin = SHELL, source: unknown = parent) =>
    (listeners.get("message") ?? []).forEach((fn) => fn({ data, origin, source }));
  return { globals, root, classes, storage, events, media, message };
}

function runAgent(page: ReturnType<typeof fakePage>) {
  const script = agentScript([SHELL]).slice("<script>".length, -"</script>".length);
  const names = Object.keys(page.globals);
  new Function(...names, script)(...names.map((n) => page.globals[n as keyof typeof page.globals]));
}

describe("color-scheme (host side)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("validates and builds the message", () => {
    expect(isColorScheme("dark")).toBe(true);
    expect(isColorScheme("system")).toBe(false);
    expect(isColorScheme({ toString: () => "dark" })).toBe(false);
    expect(colorSchemeMessage("dark")).toEqual({ type: "appos:color-scheme", scheme: "dark" });
  });

  it("resolves system from this page's media query", () => {
    vi.stubGlobal("matchMedia", fakeMedia(true).matchMedia);
    expect(resolveColorScheme("system")).toBe("dark");
    expect(resolveColorScheme(undefined)).toBe("dark");
    expect(resolveColorScheme("light")).toBe("light");
  });

  it("watches system, and a fixed scheme only once", () => {
    const media = fakeMedia(false);
    vi.stubGlobal("matchMedia", media.matchMedia);
    const seen: string[] = [];
    const stop = watchColorScheme("system", (s) => seen.push(s));
    media.set(true);
    stop();
    media.set(false);
    expect(seen).toEqual(["light", "dark"]);
    expect(media.listeners.size).toBe(0);

    const fixed: string[] = [];
    watchColorScheme("dark", (s) => fixed.push(s))();
    media.set(true);
    expect(fixed).toEqual(["dark"]);
  });
});

describe("the sandbox agent", () => {
  it("applies the kept scheme before the app runs", () => {
    const page = fakePage({ dark: false, stored: "dark" });
    runAgent(page);
    expect(page.classes.has("dark")).toBe(true);
    expect(page.root.style.colorScheme).toBe("dark");
    expect(page.root.dataset.apposColorScheme).toBe("dark");
  });

  it("falls back to the media query with nothing kept", () => {
    const page = fakePage({ dark: true });
    runAgent(page);
    expect(page.root.dataset.apposColorScheme).toBe("dark");
    expect(page.classes.has("dark")).toBe(true);
  });

  it("follows the shell's messages, keeps them, and tells the page", () => {
    const page = fakePage({ stored: "dark" });
    runAgent(page);
    page.message({ type: "appos:color-scheme", scheme: "light" });
    expect(page.classes.has("dark")).toBe(false);
    expect(page.root.style.colorScheme).toBe("light");
    expect(page.storage.get("appos:color-scheme")).toBe("light");
    expect(page.events.at(-1)).toBe("light");
  });

  it("ignores other senders and bad values", () => {
    const page = fakePage({ stored: "light" });
    runAgent(page);
    page.message({ type: "appos:color-scheme", scheme: "dark" }, "https://evil.example");
    page.message({ type: "appos:color-scheme", scheme: "dark" }, SHELL, {});
    page.message({ type: "appos:color-scheme", scheme: "purple" });
    page.message({ type: "appos:color-scheme", scheme: ["dark"] });
    expect(page.root.dataset.apposColorScheme).toBe("light");
    expect(page.storage.get("appos:color-scheme")).toBe("light");
  });

  it("only marks the scheme on a manual page", () => {
    const page = fakePage({ stored: "dark", manual: true });
    runAgent(page);
    expect(page.root.dataset.apposColorScheme).toBe("dark");
    expect(page.classes.has("dark")).toBe(false);
    expect(page.root.style.colorScheme).toBeUndefined();
  });
});

describe("appos-client theme", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function load(page: ReturnType<typeof fakePage>) {
    for (const [k, v] of Object.entries(page.globals)) vi.stubGlobal(k, v);
    return (await import("../../packages/appos-client/src/theme")).theme;
  }

  it("reads the shell's scheme and hears its changes", async () => {
    const page = fakePage({ dark: false, stored: "dark" });
    runAgent(page);
    const theme = await load(page);
    expect(theme.get()).toBe("dark");
    const seen: string[] = [];
    const off = theme.onChange((s) => seen.push(s));
    page.message({ type: "appos:color-scheme", scheme: "light" });
    // The system changing doesn't matter inside a shell.
    page.media.set(true);
    off();
    page.message({ type: "appos:color-scheme", scheme: "dark" });
    expect(seen).toEqual(["light"]);
  });

  it("follows the system outside a shell", async () => {
    const page = fakePage({ dark: false });
    const theme = await load(page);
    expect(theme.get()).toBe("light");
    page.media.set(true);
    expect(page.classes.has("dark")).toBe(true);
    expect(page.root.style.colorScheme).toBe("dark");
  });

  it("autoApply(false) leaves <html> to the app", async () => {
    const page = fakePage({ stored: "light" });
    runAgent(page);
    const theme = await load(page);
    theme.autoApply(false);
    expect(page.root.dataset.apposTheme).toBe("manual");
    page.message({ type: "appos:color-scheme", scheme: "dark" });
    expect(page.classes.has("dark")).toBe(false);
    expect(theme.get()).toBe("dark");
    theme.autoApply(true);
    expect(page.classes.has("dark")).toBe(true);
  });
});
