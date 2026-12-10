// Light or dark from the shell: the host side (src/lib/color-scheme.ts) sets
// the iframe's CSS color-scheme, appos-host's embed keeps it live, and the
// app's page sees it as plain prefers-color-scheme. Nothing of appOS's runs
// for it there: the sandbox's agent (sandbox/src/inject.ts) leaves <html>
// alone. The browsers' side is tests/e2e/embed-color-scheme.spec.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { isColorScheme, resolveColorScheme, watchColorScheme } from "../../src/lib/color-scheme";
import { agentScript } from "../../sandbox/src/inject";
import { embedApp } from "../../packages/appos-host/src/embed";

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

afterEach(() => vi.unstubAllGlobals());

describe("color-scheme (host side)", () => {
  it("validates a scheme", () => {
    expect(isColorScheme("dark")).toBe(true);
    expect(isColorScheme("system")).toBe(false);
    expect(isColorScheme({ toString: () => "dark" })).toBe(false);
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

describe("an embed's frame", () => {
  /** Just enough of a page for embedApp: the frame never answers, so only its color-scheme matters here. */
  function fakeFrame(dark: boolean) {
    const media = fakeMedia(dark);
    const posted: unknown[] = [];
    const listen = { addEventListener() {}, removeEventListener() {} };
    vi.stubGlobal("matchMedia", media.matchMedia);
    vi.stubGlobal("window", listen);
    vi.stubGlobal("document", { ...listen, visibilityState: "visible" });
    vi.stubGlobal("location", { origin: "https://site.example", href: "https://site.example/" });
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const iframe = {
      style: {} as Record<string, string>,
      contentWindow: { postMessage: (m: unknown) => posted.push(m) },
      setAttribute() {},
      removeAttribute() {},
    } as unknown as HTMLIFrameElement & { style: Record<string, string> };
    return { iframe, media, posted };
  }

  it("sets the iframe's color-scheme, and changes it live", () => {
    const { iframe, posted } = fakeFrame(false);
    const embed = embedApp(iframe, { src: "https://site.example/app.swbn", colorScheme: "dark" });
    expect(iframe.style.colorScheme).toBe("dark");
    embed.update({ colorScheme: "light" });
    expect(iframe.style.colorScheme).toBe("light");
    embed.update({ colorScheme: "dark" });
    expect(iframe.style.colorScheme).toBe("dark");
    embed.destroy();
    expect(posted.filter((m) => (m as { type?: string }).type === "appos:color-scheme")).toEqual([]);
  });

  it("follows this page's media query for system, until another choice or destroy", () => {
    const { iframe, media } = fakeFrame(true);
    const embed = embedApp(iframe, { src: "https://site.example/app.swbn" });
    expect(iframe.style.colorScheme).toBe("dark");
    media.set(false);
    expect(iframe.style.colorScheme).toBe("light");
    embed.update({ colorScheme: "dark" });
    media.set(true);
    media.set(false);
    expect(iframe.style.colorScheme).toBe("dark");
    expect(media.listeners.size).toBe(0);
    embed.update({ colorScheme: "system" });
    expect(iframe.style.colorScheme).toBe("light");
    embed.destroy();
    expect(media.listeners.size).toBe(0);
  });
});

describe("the sandbox agent", () => {
  it("leaves <html> alone, and ignores the old appos:color-scheme message", () => {
    const listeners = new Map<string, ((e: unknown) => void)[]>();
    const parent = { postMessage() {} };
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string>, className: "" };
    const globals = {
      window: {
        parent,
        addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
        removeEventListener() {},
        dispatchEvent: () => true,
      },
      document: { documentElement: root, addEventListener() {} },
      location: { ancestorOrigins: [SHELL], pathname: "/", search: "", hash: "" },
      history: { pushState() {}, replaceState() {} },
      sessionStorage: { getItem: () => null, setItem() {} },
      matchMedia: fakeMedia(true).matchMedia,
      console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    };
    const script = agentScript([SHELL]).slice("<script>".length, -"</script>".length);
    const names = Object.keys(globals);
    new Function(...names, script)(...names.map((n) => globals[n as keyof typeof globals]));
    for (const fn of listeners.get("message") ?? []) fn({ data: { type: "appos:color-scheme", scheme: "dark" }, origin: SHELL, source: parent });
    expect(root).toEqual({ dataset: {}, style: {}, className: "" });
  });
});
