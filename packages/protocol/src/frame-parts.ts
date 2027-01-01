// A page's Statewire frame over HTTP that is longer than the one request a host takes: in parts, which the file puts
// together again (@alto-os/sdk's statewire-serve.ts frameParts).

/** The longest body a request to a file carries, in the cloud and on a host. */
export const MOST_BODY = 1024 * 1024;

/** What a file knows a connection's requests in parts by: its id, and which of them it is, as a try takes the place of the one before. */
export interface Tries {
  page: string;
  last: number;
}
export const tries = (): Tries => ({ page: crypto.randomUUID(), last: 0 });

/**
 * Statewire puts commands that wait together in a frame of at most MOST_BODY, and a larger command in one of its own, up
 * to 8 MB. That one goes in parts: all but the last to /sw/part, where the file keeps them until the last comes to `sub`
 * itself and the host answers for the whole frame. `ask` makes one POST below the file.
 */
export async function inParts(sub: string, body: string, own: Tries, ask: (sub: string, body: string | Uint8Array<ArrayBuffer>) => Promise<Response>): Promise<Response> {
  const bytes = new TextEncoder().encode(body);
  // Past Statewire's own limit no host takes it, in parts or whole.
  if (bytes.byteLength <= MOST_BODY || bytes.byteLength > 8 * MOST_BODY) return ask(sub, body);
  const as = `page=${own.page}&try=${++own.last}`;
  const last = Math.ceil(bytes.byteLength / MOST_BODY) - 1;
  const part = (n: number) => bytes.slice(n * MOST_BODY, (n + 1) * MOST_BODY);
  const kept = await Promise.all(Array.from({ length: last }, (_, n) => ask(`/sw/part?${as}&n=${n}`, part(n))));
  const refused = kept.find((res) => !res.ok);
  // A backend from before it knew /sw/part, or a body it won't carry: refused here as too big, as one request is.
  if (refused) return refused.status === 404 || refused.status === 413 ? ask(sub, body) : refused;
  return ask(`${sub}?${as}&parts=${last}`, part(last));
}
