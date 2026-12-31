// A listener on a caller's AbortSignal that goes when it is no longer needed: when the call it is for has ended, and with
// the page. Safari keeps a signal that follows another (AbortSignal.any, a Request's) or a clock (AbortSignal.timeout)
// for as long as it has an abort listener, and with the listener everything it reaches: a page whose frame was taken
// away stayed in memory whole, about 70 MB each time an app's frame was replaced. No export of the package.

const listening = new Set<() => void>();
/** The page has gone for good: a call it sends last listens for nothing. */
let left = false;

/** Runs `then` once as `signal` aborts. Returns the undo, for the call's own end. */
export function onAbort(signal: AbortSignal | null | undefined, then: () => void): () => void {
  if (!signal || left) return () => {};
  const off = () => {
    listening.delete(off);
    signal.removeEventListener("abort", aborted);
  };
  const aborted = () => (off(), then());
  listening.add(off);
  signal.addEventListener("abort", aborted);
  return off;
}

// Calls still open as the page goes for good (one kept for Back goes on where it was). After the app's own pagehide
// listeners, so what they cancel still reaches the shell: added as the event captures, this one is the last to hear it.
// Not at unload: Safari fires none that is added here.
if (typeof window !== "undefined") {
  const gone = () => {
    left = true;
    for (const off of [...listening]) off();
  };
  addEventListener("pagehide", (e) => void ((e as PageTransitionEvent).persisted || addEventListener("pagehide", gone, { once: true })), true);
}
