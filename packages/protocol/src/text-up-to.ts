/** An answer's text, at most `max` bytes of it as they arrive (its length may not be declared); undefined past that. `signal`: stops an answer that never ends, which throws. */
export async function textUpTo(res: Response, max: number, signal?: AbortSignal): Promise<string | undefined> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = "";
  // Cancelled, a read that waits says it is done: the signal tells that from an end.
  const stop = () => void reader.cancel().catch(() => {});
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  for (let n = 0; ; ) {
    signal?.throwIfAborted();
    const { value, done } = await reader.read();
    signal?.throwIfAborted();
    if (done) {
      signal?.removeEventListener("abort", stop);
      return text + dec.decode();
    }
    if ((n += value.length) > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    text += dec.decode(value, { stream: true });
  }
}
