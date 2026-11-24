// A stream attach (a LiveWorker's /sw/stream) that gets no answer is given up after DIAL_MS, so Statewire redials at
// once instead of waiting out its own 30 s: a host that restarted leaves the connection the browser reuses dead,
// and a new dial opens a fresh one. Only the wait for the response head is limited; the stream after it isn't.

export const DIAL_MS = 6_000;

export const isAttach = (path: string) => /\/sw\/stream(?:[?#]|$)/.test(path);

/** `signal` plus a limit on the dial: call `answered()` once the head is in. */
export function dialLimit(signal: AbortSignal | undefined, path: string, ms = DIAL_MS) {
  if (!isAttach(path)) return { signal, answered() {} };
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(new Error("no answer")), ms);
  return {
    signal: signal ? AbortSignal.any([signal, limit.signal]) : limit.signal,
    answered: () => clearTimeout(timer),
  };
}
