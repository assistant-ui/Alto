// Work in flight that a page reload would cut off: an app's AI call, voice or dialog (holdAwake), a bundle
// upload, and text that is typed and only in the page: not saved yet, or held back until the person answers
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

/** Calls `fn` on each activity (noteActivity). */
export function onActivity(fn: () => void): void {
  listeners.add(fn);
}
