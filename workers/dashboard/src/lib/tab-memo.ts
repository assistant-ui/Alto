/**
 * A list read once and kept in memory until a write. People run the shell in several tabs, so a write clears it in
 * every tab over a BroadcastChannel (`appos-<name>`). `notify` also fires `appos:<name>-changed` in each tab, which
 * onChange listens for.
 */
export function tabMemo<T>(name: string, read: () => Promise<T[]>) {
  const event = `appos:${name}-changed`;
  let cached: Promise<T[]> | undefined;
  // A read still running when a write lands may hold old records: it answers its callers but is no longer kept.
  const drop = () => {
    cached = undefined;
  };
  const fire = () => {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(event));
  };
  const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(`appos-${name}`);
  channel?.addEventListener("message", (e: MessageEvent<{ notify: boolean }>) => {
    drop();
    if (e.data.notify) fire();
  });
  return {
    async get(): Promise<T[]> {
      if (!cached) {
        const promise: Promise<T[]> = read().catch((error) => {
          if (cached === promise) cached = undefined;
          throw error;
        });
        cached = promise;
      }
      return (await cached).slice();
    },
    /** After a write no one needs telling about: every tab reads afresh next time. */
    invalidate() {
      drop();
      channel?.postMessage({ notify: false });
    },
    /** After a write the UI shows: every tab reads afresh and its onChange listeners run. */
    notify() {
      drop();
      channel?.postMessage({ notify: true });
      fire();
    },
    onChange(fn: () => void): () => void {
      window.addEventListener(event, fn);
      return () => window.removeEventListener(event, fn);
    },
  };
}
