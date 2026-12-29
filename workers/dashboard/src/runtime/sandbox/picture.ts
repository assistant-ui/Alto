// A file Alto shows as a picture of itself (inline-frames.ts showFileIn: a card in Library, a widget on Home, a preview beside
// the sidebar, in Search, on a start page or in Info): its app runs, and only draws. Its frame gets what drawing takes
// and nothing else, whichever app it is and whatever the person allowed it before. The rest answers "unavailable",
// here only: nobody is asked, nothing is said to the person, and nothing is kept as a no.
import { firstPartyDids, newApp } from "../../../app-moves";

/** The sandbox flags of such a frame: no pages or tabs of its own, no downloads, no forms. */
export const PICTURE_FLAGS = "allow-scripts allow-same-origin";

/** What such a frame may use of the browser: nothing, and it is told by name to leave the keyboard alone. */
export const PICTURE_ALLOW = "focus-without-user-activation 'none'";
/** What showFileIn says of a file that has none. */
export const NOT_DRAWN = "There is no picture of it. Open it to see it.";
/**
 * Whether files of the app with this DID have a picture: Alto's own apps' for now. Any app's can once a picture's token is
 * a viewer's own and its page reaches only its origin and Alto's cloud. Until then another app's file shows what a card has
 * before its picture, its app's icon.
 */
export const drawn = (did: string): boolean => !!newApp(firstPartyDids(did)[0]!);

/** What such a frame may send. A message of a new kind is refused here until it is on this list. */
const DRAWS: ReadonlySet<string> = new Set([
  // That it starts, has painted, and what went wrong.
  "alto:hello",
  "alto:painted",
  "alto:hold",
  "alto:release",
  "alto:embed-size",
  "alto:blank",
  "alto:log",
  "alto:error-report",
  "alto:perf-report",
  "alto:gone",
  "alto:removed-done",
  // The file, as a viewer at most, and the app's own files by name.
  "alto:backend",
  "alto:live-file",
  "alto:dbat-broker",
  "alto:dbat-build",
  "alto:files-list",
  "alto:files-recent",
  // What its page kept on this device, only to read.
  "alto:keep-ask",
  "alto:keep-key-ask",
]);

export const NOT_IN_PICTURE = { error: "unavailable", message: "Not here: this page is only a picture of the file. Open the file to use it." } as const;

/**
 * What an app does by itself as it opens, with nobody asking: in a page only to see it changes nothing, and no error says
 * so, which would be the app's each time it is drawn. For any file another page shows (runtime/sandbox/messages/sdk-handler.ts cloudRequest), a
 * picture or not. Undefined: not one of these.
 */
export const quietAnswer = (msg: Record<string, unknown>): Record<string, unknown> | undefined => (msg.type === "alto:set-title" ? {} : undefined);
/** And in a picture alone: no newer build is looked for, and there are no connections. */
const quietHere = (msg: Record<string, unknown>) => quietAnswer(msg) ?? (msg.type === "alto:check-update" ? { status: "none" } : msg.type === "alto:connections" && msg.op === "list" ? { connections: [] } : undefined);

/** Whether a picture's message goes on to the shell. One that doesn't is answered here, where its page waits for an answer. */
export function drawsWith(type: string, data: Record<string, unknown>, ports: readonly MessagePort[], post: (message: unknown) => void): boolean {
  if (DRAWS.has(type)) return true;
  const { error: code, message } = NOT_IN_PICTURE;
  if (type === "alto:ai") ports[0]?.postMessage({ error: { code, message } });
  else if (type === "alto:voice") {
    ports[0]?.postMessage({ event: "error", code, message });
    ports[0]?.postMessage({ event: "end" });
  } else if (typeof data.id === "string")
    // What it may do is asked without a question: as before anybody answered, so its page takes it for no kept no.
    post({ type: `${type}:reply`, id: data.id, ...(type === "alto:permission" && !data.request ? { state: "prompt" } : (quietHere({ ...data, type }) ?? NOT_IN_PICTURE)) });
  return false;
}

const quiet = new Set<HTMLIFrameElement>();
let keyboard: Element | null = null;
let looking: ReturnType<typeof setInterval> | undefined;
/** How often it is looked for: no browser says that a page in a frame took the keyboard from another frame. */
const LOOK_MS = 100;
/** `frame`'s page may take the keyboard by itself, inert as its box is: it goes back to where it was. Answers what ends that. */
export function leavesKeyboard(frame: HTMLIFrameElement): () => void {
  quiet.add(frame);
  looking ??= setInterval(() => {
    const at = document.activeElement;
    if (!quiet.has(at as HTMLIFrameElement)) return void (keyboard = at);
    if (keyboard instanceof HTMLElement && keyboard.isConnected && keyboard !== document.body) keyboard.focus({ preventScroll: true });
    else (at as HTMLElement).blur();
  }, LOOK_MS);
  return () => {
    quiet.delete(frame);
    if (quiet.size) return;
    clearInterval(looking);
    looking = undefined;
    keyboard = null;
  };
}
