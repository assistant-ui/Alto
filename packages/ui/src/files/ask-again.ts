const TRIES = 4;

/** Whether an answer's status is the server's last word: a refusal of its own, or one that no other try changes. */
const final = (status: number) => status < 500 || status === 501 || status === 507;

/**
 * What `work` resolves to, tried again while the connection or the server fails. Throws what the last try did, or one
 * whose status (`statusOf`; none where no answer came) is the server's last word (`stands`), and as `signal` aborts.
 * Without a network a try says nothing of the server: they start over once there is one, as on a computer that wakes.
 */
export async function tryAgain<T>(work: () => Promise<T>, statusOf: (e: unknown) => number | undefined, signal?: AbortSignal | null, stands = final): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await work();
    } catch (e) {
      const status = statusOf(e);
      if (signal?.aborted || (status !== undefined && stands(status))) throw e;
      if (status === undefined && !navigator.onLine) {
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
export const askAgain = (ask: () => Promise<Response>, signal?: AbortSignal | null, stands?: (status: number) => boolean): Promise<Response> =>
  tryAgain(
    async () => {
      const res = await ask();
      return res.ok ? res : Promise.reject(res);
    },
    (e) => (e instanceof Response ? e.status : undefined),
    signal,
    stands,
  ).catch((e: unknown) => (e instanceof Response ? e : Promise.reject(e)));
