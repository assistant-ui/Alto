// @vitest-environment happy-dom
// The runner's Extension Development Host (apps/vscode/src/devhost.ts): the pane the page opens, shows and closes for
// the runner's commands, and the frame taking the page's light or dark, at start and on every change, since the
// sandbox tells the page only.
import { afterEach, describe, expect, it } from "vitest";
import { devHostCommands, followScheme } from "../../apps/vscode/src/devhost";
import { DEV_HOST_CLOSE, DEV_HOST_OPEN, DEV_HOST_SHOW, type DevHostEvent } from "../../apps/vscode/extensions/runner/commands";

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.apposColorScheme;
});

describe("the dev host's pane", () => {

  function commands() {
    const events: DevHostEvent[] = [];
    const list = devHostCommands((event) => events.push(event));
    const run = (id: string, arg?: string) => list.find((c) => c.id === id)!.handler(arg as string);
    const pane = () => document.querySelector<HTMLElement>("section.dev-host");
    const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
    return { events, run, pane, button };
  }

  it("opens this page in a frame on the extension, in the page's light or dark, and follows it", () => {
    document.documentElement.dataset.apposColorScheme = "dark";
    const { run, pane } = commands();
    run(DEV_HOST_OPEN, "vscode-userdata:/User/globalStorage/appos.runner/dev/ext");
    const frame = pane()!.querySelector("iframe")!;
    expect(new URL(frame.src).searchParams.get("devhost")).toBe("vscode-userdata:/User/globalStorage/appos.runner/dev/ext");
    expect(frame.title).toBe("Extension Development Host");
    expect(pane()!.style.colorScheme).toBe("dark");
    window.dispatchEvent(new CustomEvent("appos:color-scheme", { detail: "light" }));
    expect(pane()!.style.colorScheme).toBe("light");
  });

  it("steps aside for the editor and comes back, and closes on Close or the runner's stop", () => {
    const { events, run, pane, button } = commands();
    run(DEV_HOST_OPEN, "ext");
    button("Editor").click();
    expect(pane()!.hidden).toBe(true);
    run(DEV_HOST_SHOW);
    expect(pane()!.hidden).toBe(false);
    button("×").click();
    expect(pane()).toBeNull();
    expect(events).toEqual([{ type: "closed" }]);
    run(DEV_HOST_OPEN, "ext");
    run(DEV_HOST_CLOSE);
    expect(pane()).toBeNull();
    expect(events).toEqual([{ type: "closed" }]);
  });

  it("brings an open dev host back rather than opening a second", () => {
    const { run, button } = commands();
    run(DEV_HOST_OPEN, "ext");
    button("Editor").click();
    run(DEV_HOST_OPEN, "ext");
    expect(document.querySelectorAll("section.dev-host")).toHaveLength(1);
    expect(document.querySelector<HTMLElement>("section.dev-host")!.hidden).toBe(false);
  });
});

/** The page around the frame: its scheme on <html>, and the sandbox's event when it changes. */
function page(scheme: string) {
  const target = new EventTarget();
  const dataset: Record<string, string> = { apposColorScheme: scheme };
  const change = (next: string) => {
    dataset.apposColorScheme = next;
    target.dispatchEvent(new CustomEvent("appos:color-scheme", { detail: next }));
  };
  return { window: Object.assign(target, { document: { documentElement: { dataset } } }) as unknown as Window, change };
}

describe("the dev host's light or dark", () => {
  it("starts with the page's and follows each change, telling appos-client's theme once per change", () => {
    const heard: string[] = [];
    window.addEventListener("appos:color-scheme", (event) => heard.push((event as CustomEvent<string>).detail));
    const parent = page("dark");
    followScheme(parent.window);
    expect(document.documentElement.dataset.apposColorScheme).toBe("dark");
    parent.change("light");
    parent.change("light");
    expect(document.documentElement.dataset.apposColorScheme).toBe("light");
    expect(heard).toEqual(["dark", "light"]);
  });
});

describe("the dev host's frame", () => {
  it("asks the page for its bridge, takes the command to run, and passes its extension host's console up", async () => {
    const { devHostOf } = await import("../../apps/vscode/src/devhost");
    const posted: unknown[] = [];
    const parent = Object.assign(new EventTarget(), {
      document: { documentElement: { dataset: { apposColorScheme: "dark" } } },
      postMessage: (message: unknown) => posted.push(message),
    });
    const realParent = Object.getOwnPropertyDescriptor(window, "parent");
    const levels = ["log", "info", "warn", "error", "debug"] as const;
    const saved = levels.map((level) => console[level]);
    Object.defineProperty(window, "parent", { value: parent, configurable: true });
    history.replaceState(null, "", "/?devhost=vscode-userdata%3A%2Fext");
    try {
      const host = devHostOf();
      expect(posted).toEqual([{ type: "devhost:hello" }]);
      const { port1 } = new MessageChannel();
      window.dispatchEvent(new MessageEvent("message", { source: parent as unknown as Window, data: { type: "devhost:bridge", run: "aui.openChat" }, ports: [port1] }));
      expect(await host).toMatchObject({ extension: "vscode-userdata:/ext", run: "aui.openChat", bridge: port1 });
      expect(document.documentElement.dataset.apposColorScheme).toBe("dark");
      console.log("%c[Extension Host]%c built", "color: blue", "", { files: 2 });
      console.log("not the extension host's");
      expect(posted.slice(1)).toEqual([{ type: "devhost:output", level: "log", text: 'built {"files":2}' }]);
    } finally {
      levels.forEach((level, i) => (console[level] = saved[i]));
      if (realParent) Object.defineProperty(window, "parent", realParent);
    }
  });
});
