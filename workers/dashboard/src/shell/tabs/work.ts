// Work in flight that a page reload would cut off: an app's AI call, voice or dialog (holdAwake), a file or bundle on
// its way up, and text that is typed and only in the page: not saved yet, or held back until the person answers
// (Developer's editor). A dashboard upgrade waits for it. Activity, which work starting is too, as is an app's
// frame waking or opening, takes back this tab's agreement to an upgrade.

let count = 0;
const listeners = new Set<() => void>();

/** Something here started that a reload would cut into: an app frame waking or opening, or work (startWork). */
export function noteActivity(): void {
  for (const fn of listeners) fn();
}

/** Counts work from now until the returned function is called (once). */
export function startWork(): () => void {
  count++;
  noteActivity();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    count--;
  };
}

export const workInFlight = (): boolean => count > 0;

let holds = 0;
let texts = 0;
let decided = false;
/** Alto's own page goes now, whatever it holds (a sign-out that asked already, the next person's start): the browser asks nobody. */
export const leaveDecided = (): void => void (decided = true);
// A listener the window gets later can't stop one it has: at the window they run in the order they came, capturing or not.
const ask = (e: BeforeUnloadEvent) => void (decided || e.preventDefault());

/** Work (startWork) that is lost with the page, a file on its way up say: until the returned function is called (once), the browser asks before the tab closes or loads again. */
export function holdPage(): () => void {
  const endWork = startWork();
  if (!holds) window.addEventListener("beforeunload", ask);
  holds++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holds--;
    if (!holds) window.removeEventListener("beforeunload", ask);
    endWork();
  };
}

/** Text that is typed and only in the page: it holds the page (holdPage), and a sign-out asks about it (textHeld). */
export function holdText(): () => void {
  const letGo = holdPage();
  texts++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    texts--;
    letGo();
  };
}

export const textHeld = (): boolean => texts > 0;

/** Calls `fn` on each activity (noteActivity). */
export function onActivity(fn: () => void): void {
  listeners.add(fn);
}
