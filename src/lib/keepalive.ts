// Keepalive requests, which outlive their page, within the page's budget for them: fetch fails a keepalive request
// when the bodies of the page's keepalive requests in flight would pass 64 KiB with it (Fetch Standard, 4.6
// "HTTP-network-or-cache fetch", step 10). Chromium and WebKit both do (tests/e2e/error-report-close.spec.ts). The
// budget is the whole page's: a site that embeds apps (@assistant-ui/appos-host) spends it with its own sendBeacon and keepalive
// fetches, which this count can't see, so the embed resends a refused one itself (packages/appos-host/src/embed.ts).

/** The page's keepalive budget: body bytes in flight together. */
export const KEEPALIVE_BYTES = 64 * 1024;

/** What this page's keepalive requests sent through withKeepalive carry now. */
let inFlight = 0;

/**
 * Sends `body` with `send`, which calls fetch at once: as a keepalive request while the page's keepalive requests in
 * flight leave room for it, otherwise as a plain one, which a closing page may lose but an open page sends like any.
 */
export function withKeepalive<T>(body: string, send: (keepalive: boolean) => Promise<T>): Promise<T> {
  const bytes = new TextEncoder().encode(body).length;
  if (inFlight + bytes > KEEPALIVE_BYTES) return send(false);
  inFlight += bytes;
  return new Promise<T>((resolve) => resolve(send(true))).finally(() => (inFlight -= bytes));
}
