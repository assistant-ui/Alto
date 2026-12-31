// Whether the work in apps' pages is saved, asked as they are about to go: at a sign-out, as the person closes a tab, and
// before one behind sleeps. One look per page, which all of them read (the wait is all a caller chooses). Apart from
// build-moves.ts, so that an app by itself doesn't start with it.
import { ANSWER_MS, LAST_WORD_MS, askRestart, askUse, busy } from "./build-moves";
import { hasLeft } from "../../runtime/sandbox/leave-frame";

/**
 * What a page holds as it is about to go. `notNow`: its app says so (alto.onRestart's false), after `ms` to save.
 * `unsent`: the page sent something that no host has taken yet, whatever its app says. `known`: false where the page, or
 * an app that has a say, didn't answer (no answer, a late one, an error). `busy`: its app has a say and gave none in `ms`,
 * on a page that answered just before: it is still at it, saving as likely as not. `inUse`: it plays, records or has a
 * call running (all that build-moves.ts's busy names), whatever is saved: only sleep waits for that.
 */
export interface PageWork {
  notNow: boolean;
  unsent: boolean;
  known: boolean;
  busy: boolean;
  inUse: boolean;
}

/** PageWork of the page in `frame`, whose app has `ms` to save and answer. */
export async function workOfPage(frame: HTMLIFrameElement, ms: number): Promise<PageWork> {
  // No page is there: it was sent away, or never got one.
  if (hasLeft(frame) || !frame.src) return { notNow: false, unsent: false, known: true, busy: false, inUse: false };
  const first = await askUse(frame);
  const word = first?.asks ? await askRestart(frame, ms) : undefined;
  // What it sent as it saved. One whose app didn't answer isn't asked again.
  const now = word ? await askUse(frame) : first;
  const use = now ?? first;
  return { notNow: word?.saved === false, unsent: use?.owes === "unsent" || use?.waiting === "unsent", known: !!now && (!first?.asks || (!!word && word.threw !== true)), busy: !!first?.asks && !word, inUse: !!use && !!busy(use) };
}

/** What is known of the work somewhere: all of it is saved, some of it isn't, or nobody there said (no answer, a late one, an error). */
export type Work = "saved" | "unsaved" | "unknown";
/** Of several places together: saved only where each of them said so. */
export const workOf = (all: readonly Work[]): Work => (all.includes("unsaved") ? "unsaved" : all.every((w) => w === "saved") ? "saved" : "unknown");
/** The longest workIn takes: a page's answer, its app's moment to save, and the page once more. */
export const WORK_MS = ANSWER_MS + LAST_WORD_MS + ANSWER_MS;

/** Whether what the pages in `frames` hold is saved, once each app that has a say (alto.onRestart) had a moment to save it: what it holds back itself, or what a page sent that no host has taken yet, isn't. */
export const workIn = async (frames: HTMLIFrameElement[]): Promise<Work> =>
  workOf((await Promise.all(frames.map((f) => workOfPage(f, LAST_WORD_MS)))).map((w) => (w.notNow || w.unsent ? "unsaved" : w.known ? "saved" : "unknown")));
