// Letting go of an app for a moment, in every tab and window of this browser. An app that moves to another DID
// (did-moves.ts) runs on another origin after, and its old copy hands its data over only while no page of it is open
// (workers/sandbox/src/carry.ts). A person who keeps an app open all day would never move, so each frame of it says
// here how it goes and comes back: a tab's pane (AppView), a page another app shows and a widget on Home (inline-frames.ts).
//
//   freeEverywhere(app)   asks whether each frame of it is one nobody would miss, and takes nothing: before anything is
//                         fetched for the move. A frame is, once nothing in it waits (build-moves.ts, in-use.ts) and
//                         nobody looks at it, or nobody touched it for LOOKED_MS.
//   letGo(app)            the frames go. Each is asked again, and goes in the turn its answer comes, never on an older
//                         one. False when one stayed: the caller then lets the move's lock go (did-moves.ts moveLock),
//                         and tries again later.
//
// Either counts the tabs that run the app (logs.ts framesLock) and wants a word from each: silence is a frame in use.
// Each frame that went comes back on its own page, as the app then is, once the move's lock is let go, done or not.
import { blockedBy, type Waits } from "./build-moves";
import { framesLock, framesOf } from "../../lib/logs";

/** A frame of an app here, as it goes and comes back. */
export interface Held {
  appId: string;
  /** Whether it runs now: an app's pane may show an error, or be gone already. */
  running(): boolean;
  /** What build-moves.ts asks of it, or none for one that only shows a file (a widget). */
  use?: { frames: () => HTMLIFrameElement[]; working: () => boolean; looked: () => boolean };
  /** Hears, each time it is asked, what holds it here; undefined when nothing does. */
  held?(why: Waits | undefined): void;
  /** Takes the frame away at once, in this turn. `placed`: the person had the caret or an open menu in it (build-moves.ts). */
  pause(placed: boolean): void;
  resume(): void;
}

/** One nobody looks at goes once what was typed last had this long to be saved. */
const AWAY_MS = 2000;
/** One on a screen goes only after nobody touched it for this long: someone may be reading it, or showing it. */
const LOOKED_MS = 10 * 60 * 1000;
/** How long the other tabs have to answer: a page answers its shell within a second, a hidden tab's clock ticks once a second. */
const ANSWER_MS = 4000;

const held = new Set<Held>();

/** Names a frame here, until the answer is called. */
export function holds(frame: Held): () => void {
  held.add(frame);
  return () => void held.delete(frame);
}

const runningHere = (appId: string) => [...held].filter((h) => h.appId === appId && h.running());

const blockedNow = (h: Held) => h.use && blockedBy(h.use, h.use.looked() ? LOOKED_MS : AWAY_MS);

/** Whether each frame of the app in this tab is free; with `go`, each that is goes as it says so. False: one stayed. */
async function here(appId: string, go: boolean): Promise<boolean> {
  const mine = runningHere(appId);
  if (framesOf(appId) > mine.length) return false;
  const gone: Held[] = [];
  const free = await Promise.all(
    mine.map(async (h) => {
      const { why, placed = false } = (await blockedNow(h)) ?? {};
      h.held?.(why);
      if (why) return false;
      if (go && h.running()) {
        h.pause(placed);
        gone.push(h);
      }
      return true;
    }),
  );
  if (gone.length) {
    void import("../../lib/did-moves")
      .then(({ moveLock }) => navigator.locks.request(moveLock(appId), { mode: "shared" }, () => {}))
      .finally(() => {
        for (const h of gone) if (held.has(h)) h.resume();
      });
  }
  // One that started meanwhile wasn't asked (with `go`, it waits on the move's lock).
  return free.every(Boolean) && runningHere(appId).length <= (go ? 0 : mine.length);
}

type Word = { ask: string; app: string; go: boolean } | { answer: string; free: boolean };
const words = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-let-go");
words?.addEventListener("message", ({ data }: MessageEvent<Word>) => {
  if (!("ask" in data) || !framesOf(data.app)) return;
  void here(data.app, data.go).then((free) => words.postMessage({ answer: data.ask, free } satisfies Word));
});

/** What every tab that runs the app says, this one too: true once each said its frames are free (or, with `go`, went). */
async function everywhere(appId: string, go: boolean): Promise<boolean> {
  const running = ((await navigator.locks.query()).held ?? []).filter((l) => l.name === framesLock(appId)).length;
  const others = Math.max(0, running - (framesOf(appId) ? 1 : 0));
  if (others && !words) return false;
  const answers = new Promise<boolean>((resolve) => {
    if (!others) return resolve(true);
    const ask = crypto.randomUUID();
    let left = others;
    const end = (free: boolean) => {
      clearTimeout(timer);
      words!.removeEventListener("message", heard);
      resolve(free);
    };
    const heard = ({ data }: MessageEvent<Word>) => {
      if (!("answer" in data) || data.answer !== ask) return;
      if (!data.free) end(false);
      else if (!--left) end(true);
    };
    const timer = setTimeout(() => end(false), ANSWER_MS);
    words!.addEventListener("message", heard);
    words!.postMessage({ ask, app: appId, go } satisfies Word);
  });
  const [mine, theirs] = await Promise.all([here(appId, go), answers]);
  return mine && theirs;
}

/** Whether no frame of the app, in any tab or window, is one somebody would miss. Takes nothing. */
export const freeEverywhere = (appId: string): Promise<boolean> => everywhere(appId, false);

/** Every frame of the app goes, in every tab and window, for the move whose lock the caller holds. False: one is in use after all, and stayed. Their pages end a moment later. */
export const letGo = (appId: string): Promise<boolean> => everywhere(appId, true);
