import { describe, expect, it } from "vitest";
import { agentScript, injectIntoHtml } from "../../sandbox/src/inject";

const SHELL = "http://localhost:10031";
const APP = "http://k1.localhost:10032";

/** Runs the agent in a page on APP with these ancestors: whether it stopped the page, and how many messages it posted. */
function runAgent(ancestorOrigins: string[]) {
  let stopped = false;
  let posted = 0;
  const globals = {
    window: { parent: { postMessage: () => posted++ }, stop: () => (stopped = true), addEventListener() {}, dispatchEvent: () => true },
    document: { documentElement: { dataset: {}, style: {}, classList: { toggle() {} }, replaceChildren() {} } },
    location: { ancestorOrigins, origin: APP, href: `${APP}/`, pathname: "/", search: "", hash: "" },
    history: { pushState() {}, replaceState() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    CustomEvent: class {},
    PopStateEvent: class {},
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
  };
  const names = Object.keys(globals);
  const script = agentScript([SHELL]).slice("<script>".length, -"</script>".length);
  try {
    new Function(...names, script)(...names.map((n) => globals[n as keyof typeof globals]));
  } catch {
    // The agent throws after stopping the page.
  }
  return { stopped, posted };
}

const S = "<script>x</script>";

describe("injectIntoHtml", () => {
  it("goes first in <head>", () => {
    expect(injectIntoHtml('<!doctype html><html><head lang="x"><title>T</title>', S)).toBe(
      `<!doctype html><html><head lang="x">${S}<title>T</title>`,
    );
  });
  it("falls back to after <html>, the doctype, or the start", () => {
    expect(injectIntoHtml("<html><body>a", S)).toBe(`<html>${S}<body>a`);
    expect(injectIntoHtml("<!DOCTYPE html><p>a", S)).toBe(`<!DOCTYPE html>${S}<p>a`);
    expect(injectIntoHtml("<p>a", S)).toBe(`${S}<p>a`);
  });
  it("does not match <header>", () => {
    expect(injectIntoHtml("<header>h</header>", S)).toBe(`${S}<header>h</header>`);
  });
});

describe("agentScript", () => {
  it("is a self-contained inline script with the parents baked in", () => {
    const s = agentScript(["http://localhost:10031"]);
    expect(s.startsWith("<script>(")).toBe(true);
    expect(s).toContain('["http://localhost:10031"]');
    expect(s).toContain("appos:log");
    // Parses as JavaScript.
    expect(() => new Function(s.slice(8, -9))).not.toThrow();
  });
});

describe("the agent under app frames", () => {
  it("stops a page with another app above it", () => {
    expect(runAgent(["http://other.localhost:10032", SHELL]).stopped).toBe(true);
  });

  it("lets a frame of the app's own page run (VS Code's Extension Development Host), and says nothing to the page around it", () => {
    expect(runAgent([APP, SHELL])).toEqual({ stopped: false, posted: 0 });
    // The page itself reports its location to the shell.
    expect(runAgent([SHELL])).toEqual({ stopped: false, posted: 1 });
  });
});
