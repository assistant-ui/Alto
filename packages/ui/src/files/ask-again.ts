const TRIES = 4;

/** Whether an answer's status is the server's last word: a refusal of its own, or one that no other try changes. */
const final = (status: number) => status < 500 || status === 501 || status === 507;

/**
 * What `work` resolves to, tried again while the connection or the server fails. Throws what the last try did, or what a
 * server `decided`, and as `signal` aborts. Without a network a try says nothing of the server: they start over once
 * there is one, as on a computer that wakes.
 */
export async function tryAgain<T>(work: () => Promise<T>, decided: (e: unknown) => boolean, signal?: AbortSignal | null): Promise<T> {
  for (let tries = 1; ; tries++) {
    signal?.throwIfAborted();
    try {
      return await work();
    } catch (e) {
      if (signal?.aborted || decided(e)) throw e;
      if (!navigator.onLine) {
        await new Promise<void>((back, stop) => {
          addEventListener("online", () => back(), { once: true });
          signal?.addEventListener("abort", () => stop(signal.reason), { once: true });
        });
        tries = 0;
        continue;
      }
      if (tries === TRIES) throw e;
    }
    await new Promise((done) => setTimeout(done, 250 * 2 ** tries));
  }
}

/** tryAgain for a request: its ok answer, the one that stands, or the last. Rejects where that got none. */
export const askAgain = (ask: () => Promise<Response>, signal?: AbortSignal | null, stands = final): Promise<Response> =>
  tryAgain(
    async () => {
      const res = await ask();
      return res.ok ? res : Promise.reject(res);
    },
    (e) => e instanceof Response && stands(e.status),
    signal,
  ).catch((e: unknown) => (e instanceof Response ? e : Promise.reject(e)));
