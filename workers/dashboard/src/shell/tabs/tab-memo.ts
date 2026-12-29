/**
 * A list read once and kept in memory until a write. People run the shell in several tabs, so a write clears it in
 * every tab over a BroadcastChannel (`alto-<name>`). `notify` also fires `alto:<name>-changed` in each tab, which onChange listens for.
 */
export function tabMemo<T>(name: string, read: () => Promise<T[]>) {
  const event = `alto:${name}-changed`;
  let cached: Promise<T[]> | undefined;
  // A newer read still supersedes an older one after it failed or was itself invalidated.
  let latest: Promise<T[]>;
  let last: T[] | undefined;
  // A read still running when a write lands may hold old records: it is no longer kept, and its callers get the read that took its place, if there is one.
  const drop = () => {
    cached = undefined;
  };
  const fire = () => {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(event));
  };
  const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(`alto-${name}`);
  channel?.addEventListener("message", (e: MessageEvent<{ notify: boolean }>) => {
    drop();
    if (e.data.notify) fire();
  });
  async function get(): Promise<T[]> {
    if (!cached) {
      const promise: Promise<T[]> = read().catch((error) => {
        if (cached === promise) cached = undefined;
        throw error;
      });
      cached = latest = promise;
    }
    let reading = cached;
    for (;;) {
      try {
        const items = await reading;
        if (cached === reading) last = items;
        if (latest === reading) return items.slice();
      } catch (error) {
        if (latest === reading) throw error;
      }
      reading = latest;
    }
  }
  return {
    get,
    /** The list as last read, for what shows at once and reads it again. */
    last: (): T[] | undefined => last,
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
    /** Who may see what of it changed, in this tab alone: its listeners run. */
    tell: fire,
    onChange(fn: () => void): () => void {
      window.addEventListener(event, fn);
      return () => window.removeEventListener(event, fn);
    },
  };
}
