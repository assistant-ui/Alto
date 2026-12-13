// The runner's Extension Development Host (extensions/runner/extension.ts): a second workbench, this same page in a frame over
// the editor, as a window of its own, running the extension the runner staged. The page opens, reloads and closes the frame for the runner's
// commands (registered in options/dev-host.ts), hands it a port to appOS's AI (appos-bridge.ts) for its language model, and
// sends its extension host's console back to the runner for the Debug Console.
import { createAppOSBridgePort } from "./appos-bridge";
import { onSchemeChange, scheme } from "./scheme";
import { DEV_HOST_CLOSE, DEV_HOST_OPEN, DEV_HOST_SHOW, type DevHostEvent } from "../extensions/runner/commands";

/** The frame's query parameter: the extension to run, as a URI. */
const PARAM = "devhost";
/** How the workbench prints its extension host's console here (MainThreadConsole, base/common/console.ts's log()). */
const LABEL = "%c[Extension Host]";

type FrameMessage = { type: "devhost:hello" } | { type: "devhost:output"; level: string; text: string };

export interface DevHost {
  extension: string;
  bridge: MessagePort;
  /** A command to run once the dev host is up (an embed's seed `run`). */
  run?: string;
}

/**
 * The dev host's commands, for the page's workbench; `notify` passes what happens in the dev host to the runner. The
 * dev host's language model reaches appOS's AI through a port this page serves. `takeRun` gives the next dev host a
 * command to run, once.
 */
export function devHostCommands(notify: (event: DevHostEvent) => unknown, takeRun: () => string | undefined = () => undefined) {
  let frame: HTMLIFrameElement | undefined;
  // The bridge of the dev host now running: a reload (a new hello) or a close stops the one before, and its calls.
  let stopBridge: (() => void) | undefined;
  onSchemeChange(() => frame?.parentElement?.style.setProperty("color-scheme", scheme()));
  window.addEventListener("message", (event: MessageEvent<FrameMessage>) => {
    if (!frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== location.origin) return;
    if (event.data.type === "devhost:hello") {
      stopBridge?.();
      const bridge = createAppOSBridgePort();
      stopBridge = bridge.stop;
      frame.contentWindow.postMessage({ type: "devhost:bridge", run: takeRun() }, location.origin, [bridge.port]);
    }
    else notify({ type: "output", level: event.data.level, text: event.data.text });
  });
  const close = () => {
    stopBridge?.();
    stopBridge = undefined;
    frame?.parentElement?.remove();
    frame = undefined;
  };
  const show = () => frame?.parentElement?.removeAttribute("hidden");
  const button = (text: string, title: string, onclick: () => void) => Object.assign(document.createElement("button"), { textContent: text, title, onclick });
  const open = (extension: string) => {
    if (frame) {
      show();
      return frame.contentWindow?.location.reload();
    }
    const url = new URL("/", location.href);
    url.searchParams.set(PARAM, extension);
    const pane = document.createElement("section");
    pane.className = "dev-host";
    // The frame's own prefers-color-scheme is its element's color-scheme, kept as this page's (scheme.ts).
    pane.style.colorScheme = scheme();
    const title = document.createElement("header");
    title.append(
      Object.assign(document.createElement("span"), { textContent: "Extension Development Host" }),
      // The runner's status bar item brings it back.
      button("Editor", "Show the editor", () => pane.setAttribute("hidden", "")),
      button("×", "Close", () => {
        close();
        notify({ type: "closed" });
      }),
    );
    frame = document.createElement("iframe");
    frame.title = "Extension Development Host";
    frame.src = url.href;
    pane.append(title, frame);
    document.body.append(pane);
  };
  return [
    { id: DEV_HOST_OPEN, handler: open },
    { id: DEV_HOST_SHOW, handler: show },
    { id: DEV_HOST_CLOSE, handler: close },
  ];
}

/** Sends each line the workbench prints from its extension host to the page around this frame. */
function forwardConsole() {
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const print = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      print(...args);
      const [format] = args;
      if (typeof format !== "string" || !format.startsWith(LABEL)) return;
      // Each %c takes a style argument.
      const styles = format.split("%c").length - 1;
      const message = format.replaceAll("%c", "").replace(/^\[Extension Host\]%?\s*/, "");
      const rest = args.slice(1 + styles).map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)));
      window.parent.postMessage({ type: "devhost:output", level, text: [message, ...rest].join(" ") } satisfies FrameMessage, location.origin);
    };
  }
}

/** How long a framed page waits for the Code page around it to answer its hello. */
const HELLO_MS = 5_000;

/** Whether the frame around this page is of its own origin (a dev host's is: the Code page). */
function sameOriginParent(): boolean {
  try {
    return window.parent.location.origin === location.origin;
  } catch {
    return false;
  }
}

/** In the dev host's frame: the extension to run, the port to appOS's AI the page hands over, and a command to run. */
export async function devHostOf(): Promise<DevHost | undefined> {
  const extension = new URL(location.href).searchParams.get(PARAM);
  if (!extension || window.parent === window || !sameOriginParent()) return undefined;
  return new Promise<DevHost | undefined>((resolve) => {
    // Only the Code page's own devHostCommands answers; framed by anything else, this is a plain workbench.
    const timer = setTimeout(() => resolve(undefined), HELLO_MS);
    window.addEventListener("message", (event: MessageEvent<{ type?: string; run?: string }>) => {
      if (event.source !== window.parent || event.data?.type !== "devhost:bridge") return;
      clearTimeout(timer);
      forwardConsole();
      resolve({ extension, bridge: event.ports[0], run: event.data.run });
    });
    window.parent.postMessage({ type: "devhost:hello" } satisfies FrameMessage, location.origin);
  });
}
