// Moving a frame to its app's newer build without losing what the page holds. An update applies in one tab, to the one
// record and sandbox every tab of this browser shares; each other frame of the app then moves by itself, here: at once
// where nobody looks and nothing waits, else at its first quiet moment. What waits, the page's agent says
// (workers/sandbox/src/in-use.ts), asked again every ASK_MS; offline, the new build may not load, so nothing moves.

/** What holds a frame on the build it runs: the agent's words ("dropped": text whose field went, never seen sent), work the shell does for it ("call"), no network ("offline"), the app's own "not now" ("app", alto.onRestart), or a page that doesn't say ("unknown"). */
export type Waits = "typing" | "drag" | "text" | "call" | "unsent" | "dropped" | "recording" | "playing" | "touched" | "offline" | "app" | "unknown";

/** A page someone looks at is quiet once it wasn't touched for this long. */
const QUIET_MS = 5000;
/** One nobody looks at, once what was typed last had this long to be saved. */
const AWAY_MS = 2000;
const ASK_MS = 1000;
/** An app that said "not now" is asked again this much later: it may save each time. */
const APP_ASK_MS = 5000;
/** How long an app may take to save and answer; past it, Alto's own look decides. */
const APP_ANSWER_MS = 10_000;
/** Text, or an app's "not now", that has held an update this long, with no touch since, is told (`held`): the page's agent may have it wrong. */
const HELD_MS = 10 * 60_000;
/** A page that runs answers at once; one served by a sandbox from before this never does. */
const ANSWER_MS = 1000;
/** How long Update waits for the app to save. */
const LAST_WORD_MS = 3000;

/** Asks the page in `frame` one thing (`type`), which its agent answers; undefined when it doesn't in `ms`. */
function askPage(frame: HTMLIFrameElement, type: string, ms: number): Promise<Record<string, unknown> | undefined> {
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    let origin: string;
    try {
      origin = new URL(frame.src).origin;
    } catch {
      return resolve(undefined);
    }
    const done = (answer?: Record<string, unknown>) => {
      clearTimeout(timer);
      window.removeEventListener("message", heard);
      resolve(answer);
    };
    const heard = (e: MessageEvent) => {
      const d = e.data as Record<string, unknown> | null;
      if (e.source === frame.contentWindow && e.origin === origin && d?.type === `${type}:reply` && d.id === id) done(d);
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("message", heard);
    frame.contentWindow?.postMessage({ type, id }, origin);
  });
}

/** What a page holds: `waiting`, `owes` and `text` as in-use.ts says ("dropped": all it owes is text whose field went); `asks`: its app has a say (alto.onRestart). */
type Use = { idle: number; waiting?: Waits; owes?: "unsent" | "dropped"; text: boolean; asks: boolean };

/** What the page in `frame` holds; undefined when it doesn't say. */
async function askUse(frame: HTMLIFrameElement): Promise<Use | undefined> {
  const d = await askPage(frame, "alto:use", ANSWER_MS);
  // One from before it could say what it owes its host doesn't know: it stays.
  if (typeof d?.owes !== "boolean") return undefined;
  return { idle: Number(d.idle), asks: d.asks === true, text: d.text === true, ...(d.owes && { owes: d.dropped === true ? "dropped" : "unsent" }), ...(typeof d.waiting === "string" && { waiting: d.waiting as Waits }) };
}

/** The app's own word (alto.onRestart), after it had a moment to save: true, all is saved; false, not now; undefined, it leaves it to Alto. */
async function askApp(frame: HTMLIFrameElement, ms = APP_ANSWER_MS): Promise<boolean | undefined> {
  const saved = (await askPage(frame, "alto:may-restart", ms))?.saved;
  return typeof saved === "boolean" ? saved : undefined;
}

/** The person pressed Update: each app in `frames` that wants one gets a moment to save, and they go whatever it says. */
export async function lastWord(frames: HTMLIFrameElement[]): Promise<void> {
  await Promise.all(frames.map(async (f) => (await askUse(f))?.asks && askApp(f, LAST_WORD_MS)));
}

/** What holds a page whatever its app says, and though it owes text besides: a drag, a call, a recording. */
const busy = ({ waiting }: Use): Waits | undefined => (waiting === "text" || waiting === "unsent" ? undefined : waiting);
/** What Alto takes for unsaved, which an app that says "all is saved" knows better. */
const guess = ({ waiting, owes }: Use): Waits | undefined => waiting ?? owes;

interface Held {
  frames: () => HTMLIFrameElement[];
  working: () => boolean;
}

/** What holds the frames, and how long ago the person last touched one. */
async function heldBy(o: Held, quiet: number): Promise<{ why?: Waits; idle: number; uses?: (Use | undefined)[] }> {
  if (!navigator.onLine) return { why: "offline", idle: 0 };
  if (o.working()) return { why: "call", idle: 0 };
  const frames = o.frames();
  const look = async (said: (boolean | undefined)[]) => {
    const uses = await Promise.all(frames.map(askUse));
    const why = uses.map((use, i): Waits | undefined => (!use ? "unknown" : (busy(use) ?? (said[i] === false ? "app" : said[i] || (use.asks && !said.length) ? undefined : guess(use)) ?? (use.idle >= quiet ? undefined : "touched")))).find(Boolean);
    return { uses, why, idle: Math.min(...uses.map((use) => use?.idle ?? 0)) };
  };
  let now = await look([]);
  // Nothing else holds them: an app that wants a say is asked, and may save first. Then the pages once more, as the
  // person may have come back meanwhile.
  if (!now.why && now.uses.some((use) => use?.asks)) now = await look(await Promise.all(now.uses.map((use, i) => (use?.asks ? askApp(frames[i]!) : undefined))));
  // Work that began while the pages answered counts too.
  return { ...now, why: now.why ?? (o.working() ? "call" : undefined) };
}

/** What holds `frames` on what they run: undefined once none waits and none was touched for `quiet` ms. */
export const blockedBy = async (o: Held, quiet: number): Promise<Waits | undefined> => (await heldBy(o, quiet)).why;

/**
 * Calls `move`, once, at the first moment none of `frames` holds something a new page wouldn't have. `working`: the
 * shell has work of theirs in flight. `looked`: the person sees them. `waits` hears what holds them, till then, and
 * `held`, once, that text or the app's word has held them for HELD_MS without a touch. Answers how to stop.
 */
export function whenQuiet(o: { frames: () => HTMLIFrameElement[]; working: () => boolean; looked: () => boolean; move: () => void; waits?: (why: Waits) => void; held?: (why: Waits) => void }): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let told = false;
  /** Since when text or the app's word has held them, with no touch. */
  let since: number | undefined;
  const look = async () => {
    const { why, idle } = await heldBy(o, o.looked() ? QUIET_MS : AWAY_MS);
    if (stopped) return;
    const now = Date.now();
    since = why === "text" || why === "app" ? Math.max(since ?? now, now - idle) : undefined;
    if (!told && since !== undefined && now - since >= HELD_MS) {
      told = true;
      o.held?.(why!);
    }
    if (!why) {
      stopped = true;
      return o.move();
    }
    o.waits?.(why);
    timer = setTimeout(() => void look(), why === "app" ? APP_ASK_MS : ASK_MS);
  };
  void look();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Not known to be saved: text shown in a field ("text"), or on its way with no field that shows it ("unsent"), or what the app says isn't ("app"). */
export type Unsaved = "text" | "unsent" | "app";
export const isUnsaved = (why: Waits | undefined): why is Unsaved => why === "text" || why === "unsent" || why === "app";

/** Whether an answer of the pages' says that nothing of theirs is unsaved. */
function saved(why: Waits | undefined, uses: (Use | undefined)[] = []): boolean {
  switch (why) {
    case undefined:
    case "dropped":
      return true;
    // It goes on however long: what they hold besides says.
    case "playing":
    case "recording":
      return uses.every((use) => use && !use.text && use.owes !== "unsent");
    case "text":
    case "unsent":
    case "app":
    // Still at it, saving it, or no answer: the next one says.
    case "typing":
    case "drag":
    case "call":
    case "offline":
    case "touched":
    case "unknown":
      return false;
  }
}

/**
 * Asks `frames` every ASK_MS, from a moment they held something not known to be saved, for as long as they do. `say` hears
 * which, each time, once it has lasted `after` ms; `end`, once, that they hold none any more. Answers how to stop.
 */
export function whileUnsaved(o: Held & { after: number; say: (why: Unsaved) => void; end: () => void }): () => void {
  const since = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const look = async () => {
    // An app is asked only while nobody uses its page: till then "touched" says nothing of what is saved.
    const { why, uses } = await heldBy(o, QUIET_MS);
    if (stopped) return;
    if (saved(why, uses)) return o.end();
    if (isUnsaved(why) && Date.now() - since >= o.after) o.say(why);
    timer = setTimeout(() => void look(), why === "app" ? APP_ASK_MS : ASK_MS);
  };
  timer = setTimeout(() => void look(), ASK_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
