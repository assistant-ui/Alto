// The runner's Extension Development Host (extensions/runner/extension.ts): a second workbench, this same page in a frame over
// the editor, as a window of its own, running the extension the runner staged. The page opens, reloads and closes the frame for the runner's
// commands (registered in options/dev-host.ts), hands it a port to appOS's AI (appos-bridge.ts) for its language model, and
// sends its extension host's console back to the runner for the Debug Console.
import { createAppOSBridgePort } from "./appos-bridge";
import { DEV_HOST_CLOSE, DEV_HOST_OPEN, DEV_HOST_SHOW, type DevHostEvent } from "../extensions/runner/commands";

/** The frame's query parameter: the extension to run, as a URI. */
const PARAM = "devhost";
/** How the workbench prints its extension host's console here (MainThreadConsole, base/common/console.ts's log()). */
const LABEL = "%c[Extension Host]";

type FrameMessage = { type: "devhost:hello" } | { type: "devhost:output"; level: string; text: string };

export interface DevHost {
  extension: string;
  bridge: MessagePort;
}

/**
 * The dev host's commands, for the page's workbench; `notify` passes what happens in the dev host to the runner. The
 * dev host's language model reaches appOS's AI through a port this page serves.
 */
export function devHostCommands(notify: (event: DevHostEvent) => unknown) {
  let frame: HTMLIFrameElement | undefined;
  window.addEventListener("message", (event: MessageEvent<FrameMessage>) => {
    if (!frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== location.origin) return;
    if (event.data.type === "devhost:hello") frame.contentWindow.postMessage({ type: "devhost:bridge" }, location.origin, [createAppOSBridgePort()]);
    else notify({ type: "output", level: event.data.level, text: event.data.text });
  });
  const close = () => {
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
    pane.style.colorScheme = document.documentElement.dataset.apposColorScheme ?? "";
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

/** In the dev host's frame: the extension to run, and the port to appOS's AI the page hands over. */
export async function devHostOf(): Promise<DevHost | undefined> {
  const extension = new URL(location.href).searchParams.get(PARAM);
  if (!extension || window.parent === window) return undefined;
  // The sandbox sets the shell's light or dark on the page only: this frame follows the page.
  const scheme = window.parent.document.documentElement.dataset.apposColorScheme;
  if (scheme) document.documentElement.dataset.apposColorScheme = scheme;
  forwardConsole();
  const bridge = await new Promise<MessagePort>((resolve) => {
    window.addEventListener("message", (event) => {
      if (event.source === window.parent && event.data?.type === "devhost:bridge") resolve(event.ports[0]);
    });
    window.parent.postMessage({ type: "devhost:hello" } satisfies FrameMessage, location.origin);
  });
  return { extension, bridge };
}
