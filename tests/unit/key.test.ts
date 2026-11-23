// appos:key (app page → shell): the sandbox's agent (sandbox/src/inject.ts) tells the shell of a keydown with ⌘ or
// Ctrl held that the app didn't take, after the app's own handlers had their turn; never plain typing, AltGr, a
// modifier alone, a repeat or a key during composition.
import { describe, expect, it } from "vitest";
import { agentScript } from "../../sandbox/src/inject";

const SHELL = "http://localhost:10031";
const APP = "http://k1.localhost:10032";

type Key = { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean; isComposing?: boolean; isTrusted?: boolean; altGraph?: boolean };

function fakePage() {
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const posted: Record<string, unknown>[] = [];
  const parent = { postMessage: (data: Record<string, unknown>, target: string) => posted.push({ ...data, target }) };
  const location = { ancestorOrigins: [SHELL], origin: APP, href: `${APP}/`, pathname: "/", search: "", hash: "" };
  const window = {
    parent,
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  const globals = {
    window,
    document: { documentElement: { dataset: {}, style: {}, classList: { toggle() {} } } },
    location,
    history: { pushState() {}, replaceState() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    CustomEvent: class {
      constructor(readonly type: string) {}
    },
    PopStateEvent: class {},
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
  };
  const script = agentScript([SHELL]).slice("<script>".length, -"</script>".length);
  const names = Object.keys(globals);
  new Function(...names, script)(...names.map((n) => globals[n as keyof typeof globals]));
  /** A keydown through the agent's listener, then the app's (`take`: it calls preventDefault). */
  const press = (k: Key, take = false) => {
    const e = {
      type: "keydown",
      code: "",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      isTrusted: true,
      defaultPrevented: false,
      getModifierState: (m: string) => m === "AltGraph" && !!k.altGraph,
      ...k,
    };
    for (const fn of listeners.get("keydown") ?? []) fn(e);
    // An app handler registered on window after the agent's (its scripts run later).
    if (take) e.defaultPrevented = true;
  };
  const keys = () => posted.filter((p) => p.type === "appos:key");
  return { press, keys };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe("appos:key in the sandbox agent", () => {
  it("posts a ⌘ or Ctrl key the app didn't take, to the shell's origin only", async () => {
    const page = fakePage();
    page.press({ key: "[", code: "BracketLeft", metaKey: true });
    page.press({ key: "K", code: "KeyK", metaKey: true, shiftKey: true });
    page.press({ key: "p", code: "KeyP", ctrlKey: true, altKey: true });
    await tick();
    expect(page.keys()).toEqual([
      { type: "appos:key", key: "[", code: "BracketLeft", meta: true, ctrl: false, alt: false, shift: false, target: SHELL },
      { type: "appos:key", key: "K", code: "KeyK", meta: true, ctrl: false, alt: false, shift: true, target: SHELL },
      { type: "appos:key", key: "p", code: "KeyP", meta: false, ctrl: true, alt: true, shift: false, target: SHELL },
    ]);
  });

  it("says nothing for a key the app took, even when its handler ran after the agent's", async () => {
    const page = fakePage();
    page.press({ key: "z", code: "KeyZ", metaKey: true }, true);
    await tick();
    expect(page.keys()).toEqual([]);
  });

  it("never plain typing, ⌥ alone, AltGr, a modifier alone, a repeat, composition or a synthetic key", async () => {
    const page = fakePage();
    page.press({ key: "a", code: "KeyA" });
    page.press({ key: "A", code: "KeyA", shiftKey: true });
    page.press({ key: "@", code: "KeyL", altKey: true });
    page.press({ key: "@", code: "KeyQ", ctrlKey: true, altKey: true, altGraph: true });
    page.press({ key: "Meta", code: "MetaLeft", metaKey: true });
    page.press({ key: "Shift", code: "ShiftLeft", metaKey: true, shiftKey: true });
    page.press({ key: "]", code: "BracketRight", metaKey: true, repeat: true });
    page.press({ key: "k", code: "KeyK", metaKey: true, isComposing: true });
    page.press({ key: "k", code: "KeyK", metaKey: true, isTrusted: false });
    await tick();
    expect(page.keys()).toEqual([]);
  });
});
