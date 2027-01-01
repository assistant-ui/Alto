// Moving a frame to its app's newer build without losing what the page holds. An update applies in one tab, to the one
// record and sandbox every tab of this browser shares; each other frame of the app then moves by itself, here: at once
// where nobody looks and nothing waits, else at its first quiet moment. What waits, the page's agent says,
// asked again every ASK_MS; offline, the new build may not load, so nothing moves.
import { hasLeft } from "../../runtime/sandbox/leave-frame";

/** What holds a frame on the build it runs: the agent's words ("dropped": text whose field went, never seen sent), work the shell does for it ("call"), no network ("offline"), the app's own "not now" ("app", alto.onRestart), or a page that doesn't say ("unknown"). */
export type Waits = "typing" | "drag" | "text" | "call" | "unsent" | "dropped" | "recording" | "playing" | "picking" | "touched" | "offline" | "app" | "unknown";

/** A page someone looks at is quiet once it wasn't touched for this long. */
const QUIET_MS = 5000;
/** One where the person has the caret or an open menu, once it wasn't touched for this long: what they type next would go nowhere. */
const PLACED_MS = 10 * 60_000;
/** One nobody looks at, once what was typed last had this long to be saved. */
export const AWAY_MS = 2000;
const ASK_MS = 1000;
/** An app that said "not now" is asked again this much later: it may save each time. */
export const APP_ASK_MS = 5000;
/** How long an app may take to save and answer; past it, Alto's own look decides. */
const APP_ANSWER_MS = 10_000;
/** Text, or an app's "not now", that has held an update this long, with no touch since, is told (`held`): the page's agent may have it wrong. */
const HELD_MS = 10 * 60_000;
/** A page that runs answers at once; one served by a sandbox from before this never does. */
export const ANSWER_MS = 1000;
/** How long one nobody looks at has, where no person waits for the answer: it may be computing, and a browser runs those in a hidden window last, so on a busy computer one that is well may need most of it. */
export const HIDDEN_ANSWER_MS = 60_000;
/** How long Update waits for the app to save. */
export const LAST_WORD_MS = 3000;

/** Asks the page in `frame` one thing (`type`, with `more`), which its agent answers; undefined when it doesn't in `ms`. */
function askPage(frame: HTMLIFrameElement, type: string, ms: number, more?: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
  return new Promise((resolve) => {
    // On its way out: there is no page to ask.
    if (hasLeft(frame)) return resolve(undefined);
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
    frame.contentWindow?.postMessage({ type, id, ...more }, origin);
  });
}

/** What a page holds: `waiting`, `owes` and `text` as the page's agent says ("dropped": all it owes is text whose field went); `placed`: the person has the caret or an open menu there, `untouched`: which the app put there itself; `asks`: its app has a say (alto.onRestart). */
export type Use = { idle: number; waiting?: Waits; owes?: "unsent" | "dropped"; text: boolean; placed: boolean; untouched: boolean; asks: boolean };

/** What the page in `frame` holds; undefined when it doesn't say in `ms`. */
export async function askUse(frame: HTMLIFrameElement, ms = ANSWER_MS): Promise<Use | undefined> {
  const d = await askPage(frame, "alto:use", ms);
  // One from before it could say what it owes its host doesn't know: it stays.
  if (typeof d?.owes !== "boolean") return undefined;
  return { idle: Number(d.idle), asks: d.asks === true, text: d.text === true, placed: d.placed === true, untouched: d.untouched === true, ...(d.owes && { owes: d.dropped === true ? "dropped" : "unsent" }), ...(typeof d.waiting === "string" && { waiting: d.waiting as Waits }) };
}

/** How long the new page of an app has to put its own caret back in a field, as one does that keeps what was written; some first read their file. */
const PLACE_BACK_MS = 3000;
const PLACE_ASK_MS = 300;

/**
 * The page in `frame` is new, and the one before had the person's caret: `give` gives it the keyboard, and it has
 * PLACE_BACK_MS to put a caret in a field itself. True: it did, or had one. Till then the letters that come don't reach it,
 * where they would be its shortcuts. `over`: nobody waits for it any more.
 */
export async function placesCaret(frame: HTMLIFrameElement, give: () => void, over: () => boolean): Promise<boolean> {
  const till = Date.now() + PLACE_BACK_MS;
  // One of a sandbox from before this doesn't hold them back (`keys` in its answer), so it isn't given the keyboard.
  if ((await askPage(frame, "alto:use", ANSWER_MS, { keys: PLACE_BACK_MS + PLACE_ASK_MS + ANSWER_MS }))?.keys !== true) return false;
  if (over()) return false;
  give();
  while (!over() && Date.now() < till) {
    await new Promise((go) => setTimeout(go, PLACE_ASK_MS));
    if ((await askUse(frame))?.placed) return true;
  }
  return false;
}

/** Asks the app in `frame` (alto.onRestart), telling it the `ms` this waits (`wait`): a "not now" comes within them though the app is still saving. */
export const askRestart = (frame: HTMLIFrameElement, ms: number) => askPage(frame, "alto:may-restart", ms, { wait: ms });

/** The app's own word (alto.onRestart), after it had a moment to save: true, all is saved; false, not now; undefined, it leaves it to Alto. */
async function askApp(frame: HTMLIFrameElement, ms = APP_ANSWER_MS): Promise<boolean | undefined> {
  const saved = (await askRestart(frame, ms))?.saved;
  return typeof saved === "boolean" ? saved : undefined;
}

/** The person pressed Update: each app in `frames` that wants one gets a moment to save, and they go whatever it says. */
export async function lastWord(frames: HTMLIFrameElement[]): Promise<void> {
  await Promise.all(frames.map(async (f) => (await askUse(f))?.asks && askApp(f, LAST_WORD_MS)));
}

/** What holds a page whatever its app says, and though it owes text besides: a drag, a call, a recording, a sound. It keeps a tab behind awake too (saved-work.ts). */
export const busy = ({ waiting }: Use): Waits | undefined => (waiting === "text" || waiting === "unsent" ? undefined : waiting);
/** What Alto takes for unsaved, which an app that says "all is saved" knows better. It keeps a tab behind awake too. */
export const guess = ({ waiting, owes }: Use): Waits | undefined => waiting ?? owes;

interface Held {
  frames: () => HTMLIFrameElement[];
  working: () => boolean;
  /** How long a page has for an answer, and its app to save, if not ANSWER_MS and APP_ANSWER_MS. */
  answerMs?: number;
}

/** What goes on however long, and says nothing of what else a page holds. */
const STEADY: ReadonlySet<Waits | undefined> = new Set<Waits | undefined>([undefined, "dropped", "playing", "recording"]);

/** One frame: what holds it, whether nothing it holds is unsaved, for sure, and its answer. `holds`: whether its last answer now was that it has something a reload would lose; undefined for none. */
type Frame = { use?: Use; why?: Waits; saved: boolean; holds?: boolean };

/** What holds the frames, each and together, and how long ago the person last touched one. `each`: only what is saved is asked, so a frame that goes on however long keeps no other's app from being asked, and a caret holds nothing. */
async function heldBy(o: Held, quiet: number, each = false): Promise<{ why?: Waits; idle: number; all: Frame[]; saved: boolean }> {
  if (!navigator.onLine) return { why: "offline", idle: 0, all: [], saved: false };
  if (o.working()) return { why: "call", idle: 0, all: [], saved: false };
  const frames = o.frames();
  const look = async (said?: (boolean | undefined)[]): Promise<{ all: Frame[]; why?: Waits; idle: number }> => {
    const all = (await Promise.all(frames.map((f) => askUse(f, o.answerMs)))).map((use, i): Frame => {
      const word = said?.[i];
      if (!use) return { why: "unknown", saved: false, holds: said && word !== true ? word === false || now.all[i]!.holds : undefined };
      const why = busy(use) ?? (word === false ? "app" : word || (use.asks && !said) ? undefined : guess(use)) ?? (use.idle >= (use.placed && !each ? Math.max(quiet, PLACED_MS) : quiet) ? undefined : "touched");
      return { use, why, holds: !!busy(use) || word === false || (word !== true && !!guess(use)), saved: STEADY.has(why) && (word === true || !(use.text || use.owes === "unsent" || isUnsaved(use.waiting))) };
    });
    return { all, why: all.find((f) => f.why)?.why, idle: Math.min(...all.map((f) => f.use?.idle ?? 0)) };
  };
  let now = await look();
  // Nothing else holds them: an app that wants a say is asked, and may save first. Then the pages once more, as the
  // person may have come back meanwhile.
  const ask = now.all.map((f) => !f.why && f.use?.asks);
  if (ask.some(Boolean) && now.all.every((f) => (each ? STEADY.has(f.why) : !f.why))) now = await look(await Promise.all(ask.map((yes, i) => (yes ? askApp(frames[i]!, o.answerMs) : undefined))));
  // Work that began while the pages answered counts too.
  const working = o.working();
  return { ...now, why: now.why ?? (working ? "call" : undefined), saved: !working && now.all.every((f) => f.saved) };
}

/** Whether the person had a place in one, which goes with its page: one the app put there itself, its new page does again. */
const placedIn = (all: Frame[]) => all.some((f) => f.use?.placed && !f.use.untouched);

/** What holds `frames` on what they run: no `why` once none waits and none was touched for `quiet` ms. `placed`: placedIn. `said`: whether each page that was asked holds something; undefined for one that gave no answer. */
export async function blockedBy(o: Held, quiet: number): Promise<{ why?: Waits; placed: boolean; said: [HTMLIFrameElement, boolean | undefined][] }> {
  const frames = o.frames();
  const { why, all } = await heldBy({ ...o, frames: () => frames }, quiet);
  return { why, placed: placedIn(all), said: all.map((f, i) => [frames[i]!, f.holds]) };
}

/**
 * Calls `move`, once, at the first moment none of `frames` holds something a new page wouldn't have. `working`: the
 * shell has work of theirs in flight. `looked`: the person sees them. `reopened`: when they opened the app again on
 * the frame it had: untouched since, it is quiet as one nobody looks at (AWAY_MS). `waits` hears what holds them, till
 * then, and `held`, once, that text or the app's word has held them for HELD_MS without a touch. `move` hears `placed`
 * (placedIn). Answers how to stop.
 */
export function whenQuiet(o: { frames: () => HTMLIFrameElement[]; working: () => boolean; looked: () => boolean; reopened?: () => number | undefined; move: (placed: boolean) => void; waits?: (why: Waits) => void; held?: (why: Waits) => void }): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let told = false;
  /** Since when text or the app's word has held them, with no touch. */
  let since: number | undefined;
  const look = async () => {
    const quiet = Math.min(QUIET_MS, Math.max(AWAY_MS, Date.now() - (o.reopened?.() ?? 0)));
    const { why, idle, all } = await heldBy(o, o.looked() ? quiet : AWAY_MS);
    if (stopped) return;
    const now = Date.now();
    since = why === "text" || why === "app" ? Math.max(since ?? now, now - idle) : undefined;
    if (!told && since !== undefined && now - since >= HELD_MS) {
      told = true;
      o.held?.(why!);
    }
    if (!why) {
      stopped = true;
      return o.move(placedIn(all));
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
    const { all, saved } = await heldBy(o, QUIET_MS, true);
    if (stopped) return;
    // Still at it, saving it, or no answer: the next one says.
    if (saved) return o.end();
    const unsaved = all.map((f) => f.why).find(isUnsaved);
    if (unsaved && Date.now() - since >= o.after) o.say(unsaved);
    timer = setTimeout(() => void look(), unsaved === "app" ? APP_ASK_MS : ASK_MS);
  };
  timer = setTimeout(() => void look(), ASK_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
