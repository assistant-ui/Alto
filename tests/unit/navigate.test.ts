// appos:navigate (shell → app page): the sandbox's agent (sandbox/src/inject.ts) moves
// the page with pushState and a popstate, reports the new location once, and
// ignores what isn't a path on the app's own origin or a path it is already on.
import { describe, expect, it } from "vitest";
import { agentScript } from "../../sandbox/src/inject";

const SHELL = "http://localhost:10031";
const APP = "http://k1.localhost:10032";

/** A page whose URL moves with history, and whose posts to the shell are kept. */
function fakePage(start = "/") {
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const posted: { type?: string; path?: string }[] = [];
  const parent = { postMessage: (data: { type?: string; path?: string }) => posted.push(data) };
  const pops: unknown[] = [];
  const location = {
    ancestorOrigins: [SHELL],
    origin: APP,
    href: "",
    pathname: "",
    search: "",
    hash: "",
  };
  const setUrl = (to: string) => {
    const u = new URL(to, location.href || `${APP}/`);
    if (u.origin !== APP) throw new Error("SecurityError: another origin");
    Object.assign(location, { href: u.href, pathname: u.pathname, search: u.search, hash: u.hash });
  };
  setUrl(start);
  const pushes: string[] = [];
  const window = {
    parent,
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: () => {},
    dispatchEvent: (e: { type: string }) => {
      if (e.type === "popstate") pops.push(e);
      for (const fn of listeners.get(e.type) ?? []) fn(e);
      return true;
    },
  };
  const history = {
    pushState(_state: unknown, _title: string, url: string) {
      pushes.push(url);
      setUrl(url);
    },
    replaceState(_state: unknown, _title: string, url: string) {
      setUrl(url);
    },
  };
  const globals = {
    window,
    document: { documentElement: { dataset: {}, style: {}, classList: { toggle() {} } } },
    location,
    history,
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    CustomEvent: class {
      constructor(readonly type: string) {}
    },
    PopStateEvent: class {
      constructor(
        readonly type: string,
        readonly init: { state: unknown },
      ) {}
    },
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
  };
  const message = (data: unknown, origin = SHELL, source: unknown = parent) =>
    (listeners.get("message") ?? []).forEach((fn) => fn({ data, origin, source }));
  const locations = () => posted.filter((p) => p.type === "appos:location").map((p) => p.path);
  return { globals, location, history, listeners, pushes, pops, message, locations };
}

function runAgent(page: ReturnType<typeof fakePage>) {
  const script = agentScript([SHELL]).slice("<script>".length, -"</script>".length);
  const names = Object.keys(page.globals);
  new Function(...names, script)(...names.map((n) => page.globals[n as keyof typeof page.globals]));
}

describe("appos:navigate in the sandbox agent", () => {
  it("pushes the path, fires one popstate and reports the location once", () => {
    const page = fakePage("/");
    runAgent(page);
    expect(page.locations()).toEqual(["/"]);
    let routerSaw: string | undefined;
    page.globals.window.addEventListener("popstate", () => (routerSaw = page.location.pathname + page.location.search));
    page.message({ type: "appos:navigate", path: "/board?item=LIFE-12" });
    expect(page.location.pathname + page.location.search).toBe("/board?item=LIFE-12");
    expect(page.pushes).toEqual(["/board?item=LIFE-12"]);
    expect(page.pops).toHaveLength(1);
    expect((page.pops[0] as { init: { state: unknown } }).init.state).toBeNull();
    expect(routerSaw).toBe("/board?item=LIFE-12");
    expect(page.locations()).toEqual(["/", "/board?item=LIFE-12"]);
  });

  it("keeps a hash, and reports it", () => {
    const page = fakePage("/");
    runAgent(page);
    page.message({ type: "appos:navigate", path: "/doc#part-2" });
    expect(page.location.hash).toBe("#part-2");
    expect(page.locations()).toEqual(["/", "/doc#part-2"]);
  });

  it("does nothing when the page is already there (an app that also handles it moves once)", () => {
    const page = fakePage("/board?item=LIFE-12#top");
    runAgent(page);
    page.message({ type: "appos:navigate", path: "/board?item=LIFE-12" });
    page.message({ type: "appos:navigate", path: "/board?item=LIFE-12#top" });
    expect(page.pushes).toEqual([]);
    expect(page.pops).toHaveLength(0);
    expect(page.locations()).toEqual(["/board?item=LIFE-12#top"]);
    // The app's own handler, run after the agent's, sees it is there and doesn't move again.
    page.message({ type: "appos:navigate", path: "/inbox" });
    page.message({ type: "appos:navigate", path: "/inbox" });
    expect(page.pushes).toEqual(["/inbox"]);
    expect(page.locations()).toEqual(["/board?item=LIFE-12#top", "/inbox"]);
  });

  it("a report back to the shell never loops: the location message moves nothing", () => {
    const page = fakePage("/");
    runAgent(page);
    page.message({ type: "appos:navigate", path: "/a" });
    page.message({ type: "appos:location", path: "/b" });
    expect(page.pushes).toEqual(["/a"]);
    expect(page.locations()).toEqual(["/", "/a"]);
  });

  it("ignores anything but a path on the app's origin", () => {
    const page = fakePage("/");
    runAgent(page);
    for (const path of [
      "https://evil.example/x",
      "http://k1.localhost:10032/x",
      "//evil.example/x",
      "/\\evil.example/x",
      "/\t/evil.example",
      "javascript:alert(1)",
      "x",
      "",
      "?item=1",
      "#top",
      "/__appos/boot.html",
      42,
      null,
      ["/a"],
      { toString: () => "/a" },
    ]) {
      page.message({ type: "appos:navigate", path });
    }
    page.message({ type: "appos:navigate" });
    expect(page.pushes).toEqual([]);
    expect(page.pops).toHaveLength(0);
    expect(page.location.pathname).toBe("/");
    expect(page.locations()).toEqual(["/"]);
  });

  it("only from the frame's own parent, on its origin", () => {
    const page = fakePage("/");
    runAgent(page);
    page.message({ type: "appos:navigate", path: "/a" }, "https://evil.example");
    page.message({ type: "appos:navigate", path: "/a" }, SHELL, {});
    expect(page.pushes).toEqual([]);
  });

  it("app pages under an embedder take it too", () => {
    const page = fakePage("/");
    page.location.ancestorOrigins = ["https://site.example"];
    const script = agentScript([SHELL]).slice("<script>".length, -"</script>".length);
    const names = Object.keys(page.globals);
    new Function(...names, script)(...names.map((n) => page.globals[n as keyof typeof page.globals]));
    page.message({ type: "appos:navigate", path: "/a" }, "https://site.example");
    expect(page.pushes).toEqual(["/a"]);
  });
});
