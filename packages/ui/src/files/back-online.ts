/** Resolves once the browser has a network again, as a computer that wakes does after some seconds. Rejects as `signal` aborts. */
export const backOnline = (signal?: AbortSignal | null) =>
  new Promise<void>((back, stop) => {
    addEventListener("online", () => back(), { once: true });
    signal?.addEventListener("abort", () => stop(signal.reason), { once: true });
  });
