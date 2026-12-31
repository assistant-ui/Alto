// Something that waited for the person, an invite or a file to take over, was answered, on Home or from its notice: Home
// and the notifications read again what waits, in every window of this browser. One signal, so that nobody misses a kind.
const ANSWERED = "alto:answered";
const fire = () => window.dispatchEvent(new Event(ANSWERED));
const others = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(ANSWERED);
others?.addEventListener("message", fire);

export function tellAnswered(): void {
  fire();
  others?.postMessage(null);
}

/** Runs `fn` each time, until what this answers is called. */
export function onAnswered(fn: () => void): () => void {
  window.addEventListener(ANSWERED, fn);
  return () => window.removeEventListener(ANSWERED, fn);
}
