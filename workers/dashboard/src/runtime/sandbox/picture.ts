// A file Alto shows as a picture of itself (showFileIn: a card in Library, a widget on Home, a preview beside
// the sidebar, in Search, on a start page or in Info): its app runs, and only draws. Its frame gets what drawing takes
// and nothing else, whichever app it is and whatever the person allowed it before. The rest answers "unavailable",
// here only: nobody is asked, nothing is said to the person, and nothing is kept as a no.
import { firstPartyDids, newApp } from "../../../app-moves";
import { pressedForKeyboard } from "../permissions/first-open";
import { inPicture, READ_ONLY, sdkRequest } from "./messages/sdk-requests";

/** The sandbox flags of such a frame: no pages or tabs of its own, no downloads, no forms. */
export const PICTURE_FLAGS = "allow-scripts allow-same-origin";

/** A shown file leaves the keyboard where the person put it. */
export const LEAVE_FOCUS = "focus-without-user-activation 'none'";
/** What showFileIn says of a file that has none. */
export const NOT_DRAWN = "There is no picture of it. Open it to see it.";
/**
 * Whether files of the app with this DID have a picture: Alto's own apps' for now. Any app's can once a picture's token is
 * a viewer's own and its page reaches only its origin and Alto's cloud. Until then another app's file shows what a card has
 * before its picture, its app's icon.
 */
export const drawn = (did: string): boolean => !!newApp(firstPartyDids(did)[0]!);

/** What such a frame may send beside the requests an app asks (each row's inPicture). A message of a new kind is refused here until it is on this list. */
const DRAWS: ReadonlySet<string> = new Set([
  // That it has painted, and what went wrong.
  "alto:painted",
  "alto:hold",
  "alto:release",
  "alto:embed-size",
  "alto:focus",
  "alto:blank",
  "alto:log",
  "alto:error-report",
  "alto:perf-report",
  "alto:gone",
  // What its page kept on this device, only to read.
  "alto:keep-ask",
  "alto:keep-key-ask",
]);

/** A file shown in another app also reads its file and tells of its first content and the person's presses. */
const VIEWS = new Set([...DRAWS, "alto:backend", "alto:live-file", "alto:content", "alto:pressed"]);

export const NOT_IN_PICTURE = { error: "unavailable", message: "Not here: this page is only a picture of the file. Open the file to use it." } as const;
const READ_ONLY_REPLY = { error: "read-only", message: READ_ONLY } as const;

/**
 * What an app does by itself as it opens, with nobody asking: in a page only to see it changes nothing, and no error says
 * so, which would be the app's each time it is drawn. For any file another page shows (cloudRequest), a
 * picture or not. Undefined: not one of these.
 */
export const quietAnswer = (msg: Record<string, unknown>): Record<string, unknown> | undefined => (msg.type === "alto:set-title" ? {} : undefined);
/** A shown file has no connections. A picture also stays on its build. */
function quietHere(msg: Record<string, unknown>, picture: boolean) {
  if (!picture && msg.type === "alto:dbat-connect") return { connected: false };
  if (msg.type === "alto:check-update") return { status: "none" };
  if (msg.type === "alto:connections" && msg.op === "list") return { connections: [] };
  return quietAnswer(msg);
}

/** Whether a shown file's message goes on to the shell. Otherwise answer here where its page waits for an answer. */
export function drawsWith(type: string, data: Record<string, unknown>, ports: readonly MessagePort[], post: (message: unknown) => void, picture: boolean): boolean {
  if (picture ? (inPicture(type) ?? DRAWS.has(type)) : (sdkRequest(type)?.readOnly ?? VIEWS.has(type))) return true;
  const refused = picture ? NOT_IN_PICTURE : READ_ONLY_REPLY;
  const { error: code, message } = refused;
  if (type === "alto:ai") ports[0]?.postMessage({ error: { code, message } });
  else if (type === "alto:voice") {
    ports[0]?.postMessage({ event: "error", code, message });
    ports[0]?.postMessage({ event: "end" });
  } else if (typeof data.id === "string") {
    const answer = type === "alto:permission" && !data.request ? { state: "prompt" } : quietHere({ ...data, type }, picture);
    post({ type: `${type}:reply`, id: data.id, ...(answer ?? refused) });
  } else if (!picture && type === "alto:experimental-hosts" && typeof data.line === "string") {
    post({ type, line: data.line, closed: { code, message }, ended: true });
  } else if (!picture && type === "alto:experimental-assistant") {
    const done = data.ask ?? data.making ?? data.copied;
    if (typeof done === "string") post({ type, done, error: { code, message } });
    else if (typeof data.begin === "string") post({ type, begun: data.begin, ok: false });
    else if (data.watch === true) post({ type, front: null });
  }
  return false;
}

const quiet = new Set<HTMLIFrameElement>();
let keyboard: Element | null = null;
let looking: ReturnType<typeof setInterval> | undefined;
let soon: ReturnType<typeof setTimeout> | undefined;
/** A move between frames can come without a focus event. One timer checks them all. */
const LOOK_MS = 32;

function look(event?: FocusEvent) {
  const at = document.activeElement;
  if (at === keyboard) return;
  if (!quiet.has(at as HTMLIFrameElement)) return void (keyboard = at);
  if (event || soon !== undefined) return;
  if (keyboard instanceof HTMLIFrameElement && keyboard.isConnected) {
    const frame = keyboard;
    frame.contentWindow?.focus();
    if (/^https?:/.test(frame.src)) frame.contentWindow?.postMessage({ type: "alto:restore-caret" }, new URL(frame.src).origin);
  } else if (keyboard instanceof HTMLElement && keyboard.isConnected && keyboard !== document.body) keyboard.focus({ preventScroll: true });
  if (document.activeElement === at) (at as HTMLElement).blur();
}

// Let the press that moved focus arrive and the browser finish setting activeElement.
function afterFocus() {
  soon ??= setTimeout(() => {
    soon = undefined;
    look();
  }, 0);
}

/** WebKit can keep the showing frame's element focused. Let it go so activeElement names the window with the keyboard. */
export function keyboardIn(frame: HTMLIFrameElement, event: MessageEvent<{ type: string; key?: boolean }>) {
  if (!quiet.has(frame)) return;
  const webkit = "GestureEvent" in window;
  const at = document.activeElement;
  if (webkit && (event.data.type === "alto:focus" || event.data.key) && at instanceof HTMLIFrameElement && at !== frame) {
    if (!quiet.has(at)) keyboard = at;
    at.blur();
  }
  if (pressedForKeyboard(frame, event)) keyboard = frame;
  else if (event.data.type === "alto:focus") look();
  else if (webkit) afterFocus();
}

/** Keep the keyboard where the person put it while this file is shown. */
export function leavesKeyboard(frame: HTMLIFrameElement): () => void {
  quiet.add(frame);
  frame.addEventListener("focus", afterFocus);
  window.addEventListener("blur", afterFocus);
  document.addEventListener("focusin", look);
  looking ??= setInterval(look, LOOK_MS);
  look();
  return () => {
    frame.removeEventListener("focus", afterFocus);
    quiet.delete(frame);
    if (keyboard === frame) keyboard = null;
    if (quiet.size) return;
    window.removeEventListener("blur", afterFocus);
    document.removeEventListener("focusin", look);
    clearTimeout(soon);
    soon = undefined;
    clearInterval(looking);
    looking = undefined;
    keyboard = null;
  };
}

/**
 * A right-click, or a Mac's Control-click, over a frame that takes no press (`inert`: a picture, or in all tabs an app over
 * its card) is for what is under it, as the press is. WebKit gives it to the frame's page: it looks for that page by itself,
 * in any frame, even a hidden one. It passes over a frame that is cut away, so they all are while it looks. They are back
 * before the next draw: nobody sees it, and their pages hear nothing.
 */
if ("GestureEvent" in globalThis)
  window.addEventListener(
    "mousedown",
    (e) => {
      if (e.button !== 2 && !e.ctrlKey) return;
      const frames = document.querySelectorAll<HTMLElement>("[inert] iframe");
      for (const f of frames) f.style.clipPath = "inset(100%)";
      requestAnimationFrame(() => frames.forEach((f) => (f.style.clipPath = "")));
    },
    true,
  );
