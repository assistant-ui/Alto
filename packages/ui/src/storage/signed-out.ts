// When somebody last pressed Sign out in this browser, in the app's own storage: Alto's erase page notes it as it clears what
// was left here (workers/sandbox/src/erase-page.ts), and whatever keeps something for a person asks it at each write,
// whatever the page has heard. What is kept says since when its page had it (`from`), beside when it was written: a
// clean-up goes by both.
import { KEPT, NOBODY, OWN, SIGNED_OUT, UNSENT } from "./kept-names.ts";

/** A clean-up counts what a page keeps as it goes, so its time may be this much later than now. One later still was noted while the clock was wrong. */
const AHEAD_MS = 15_000;
/** What was kept of a draft is older than anybody's by then (kept.ts KEEP_DAYS). */
const NOTED_MS = 30 * 24 * 3600_000;
const nameOf = (file?: string) => (file === undefined ? SIGNED_OUT : `${SIGNED_OUT}:${file}`);
const inTime = (at: number) => (at <= Date.now() + AHEAD_MS ? at : Date.now());

/** When what was here was last cleared as somebody signed out, or what pages of the draft `file` kept was; 0: never. */
export function signedOutAt(file?: string): number {
  try {
    const noted = Number(localStorage.getItem(nameOf(file)));
    const at = inTime(noted);
    if (at !== noted) localStorage.setItem(nameOf(file), String(at));
    return at;
  } catch {
    // Storage is blocked: nothing is kept either.
    return 0;
  }
}

/** Notes it, for the erase page alone. It never goes back. Drafts' notes of a month ago go. */
export function noteSignedOut(at: number, file?: string): void {
  try {
    localStorage.setItem(nameOf(file), String(Math.max(signedOutAt(file), inTime(at))));
    for (const key of Object.keys(localStorage)) if (key.startsWith(`${SIGNED_OUT}:`) && Date.now() - Number(localStorage.getItem(key)) > NOTED_MS) localStorage.removeItem(key);
  } catch {
    // Full or blocked.
  }
}

/** Whatever is here from before its clean-up goes, whenever it was written. */
function sweep(): void {
  let keys: string[] = [];
  try {
    keys = Object.keys(localStorage);
  } catch {
    // Storage is blocked.
  }
  for (const key of keys) {
    const personal = key.startsWith(KEPT + OWN) && !key.startsWith(KEPT + NOBODY);
    const at = personal ? signedOutAt() : key.startsWith(UNSENT) ? signedOutAt(key.slice(UNSENT.length, key.lastIndexOf(":"))) : 0;
    try {
      if (at && (JSON.parse(localStorage.getItem(key)!) as { from?: number }).from! <= at) localStorage.removeItem(key);
    } catch {
      // Not written whole.
    }
  }
}

sweep();
/** Now, and after what is noted: that may be a moment ahead, and what a page has from here on is never of before it. */
export const afterNote = (file?: string): number => Math.max(Date.now(), signedOutAt(file) + 1);
let from = afterNote();
let listens = false;
/** Since when what this page has may be kept: since it began, or since Alto last said that its person is signed in. */
export const heldFrom = (): number => from;
/** Whether somebody signed out since then: this page keeps nothing more on the device. */
export const signedOutSince = (): boolean => signedOutAt() > from;
const hears = new Set<() => void>();
/**
 * Has the page follow what the shell says, for heldFrom (it says so to a page of that person alone), and what is noted: a
 * browser may show a page another's note only a moment after it is there, so what was written by then goes. `gone` then
 * clears what is kept elsewhere than in localStorage.
 */
export function followSignOut(gone?: () => void): void {
  if (gone) hears.add(gone);
  if (listens || typeof window === "undefined") return;
  listens = true;
  addEventListener("message", (e: MessageEvent<{ type?: unknown } | null>) => {
    if (e.source === window.parent && e.data?.type === "alto:signed-in") from = afterNote();
  });
  addEventListener("storage", (e) => {
    if (!(e as StorageEvent).key?.startsWith(SIGNED_OUT)) return;
    sweep();
    if (signedOutSince()) for (const fn of hears) fn();
  });
}
