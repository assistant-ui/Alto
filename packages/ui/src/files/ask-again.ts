const TRIES = 4;

/** Whether an answer is the server's last word: a refusal of its own, or one that no other try changes. */
const final = ({ status }: Response) => status < 500 || status === 501 || status === 507;

/**
 * What the server answers, asked again while the connection or the server fails: its ok answer, one that is its last word
 * (`stands`), or the last try's. Rejects where that got none, and as `signal` aborts. Without a network a try says
 * nothing of the server: they start over once there is one, as on a computer that wakes.
 */
export async function askAgain(ask: () => Promise<Response>, signal?: AbortSignal | null, stands = final): Promise<Response> {
  for (let tries = 1; ; tries++) {
    try {
      const res = await ask();
      if (res.ok || stands(res) || tries === TRIES) return res;
    } catch (e) {
      if (signal?.aborted) throw e;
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
