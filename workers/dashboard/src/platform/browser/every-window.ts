/**
 * Says in every window of this browser, this one too, that something the cloud keeps was changed here: what shows it reads
 * again. `on` runs `fn` each time, and answers how to end that.
 */
export function everyWindow(name: string) {
  const event = `alto:${name}`;
  const fire = () => window.dispatchEvent(new Event(event));
  const others = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(event);
  others?.addEventListener("message", fire);
  return {
    tell() {
      fire();
      others?.postMessage(null);
    },
    on(fn: () => void): () => void {
      window.addEventListener(event, fn);
      return () => window.removeEventListener(event, fn);
    },
  };
}
