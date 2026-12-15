// One resource of the person's appOS account at /api/cloud/<prefix> (their AI, their connections): its calls, and its
// summary, read once per page and again when asked, with listeners for each new read. Null signed out, or when the
// read failed: a failed read isn't kept, so the next ask (after RETRY_MS, so a burst of asks is one read) tries again.
import { loadAccount } from "./cloud";

export const signedIn = async (): Promise<boolean> => (await loadAccount()).status === "signed-in";

const RETRY_MS = 3_000;

export function accountResource<T>(prefix: string) {
  const call = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`/api/cloud/${prefix}${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: init.body ? { "content-type": "application/json" } : undefined,
    });
  let cached: T | null | undefined;
  let failedAt = 0;
  const listeners = new Set<() => void>();
  return {
    call,
    onChanged(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Changes the kept answer to match a write the account took, so it shows before (or without) the next read. */
    patch(fn: (t: T) => void): void {
      if (!cached) return;
      fn(cached);
      listeners.forEach((f) => f());
    },
    async load(force = false): Promise<T | null> {
      if (cached !== undefined && !force) return cached;
      if (!(await signedIn())) return (cached = null);
      if (!force && Date.now() - failedAt < RETRY_MS) return null;
      const res = await call("").catch(() => undefined);
      const body = res?.ok ? ((await res.json().catch(() => undefined)) as T | undefined) : undefined;
      // Failed: not kept, and no listener told (each would read again, and again). A forced read's old answer is
      // dropped too: it was forced because it may be stale.
      if (body === undefined) {
        failedAt = Date.now();
        if (force) cached = undefined;
        return null;
      }
      cached = body;
      listeners.forEach((fn) => fn());
      return cached;
    },
  };
}
