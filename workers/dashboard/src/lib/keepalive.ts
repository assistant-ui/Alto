// Keepalive requests, which outlive their page, within the browser's budget for them: fetch fails a keepalive request
// when the bodies of the frame's keepalive requests in flight would pass 64 KiB with it (Fetch Standard, 4.6
// "HTTP-network-or-cache fetch", step 10). Chromium and WebKit both do, at exactly that: headers don't count, and each
// frame has a budget of its own, an app's beside the shell's (both seen Dec 28, 2026). So each counts for itself: the
// shell's reports, and in an app's frame what the SDK saves as the page goes (packages/sdk/src/leaving.ts).
// What else a frame's scripts send so, this count can't see: a site that embeds apps (@alto-os/shell) spends the budget
// with its own sendBeacon and keepalive fetches, so the embed resends a refused one itself (packages/shell/src/embed.ts).

/** A frame's keepalive budget: body bytes in flight together. */
const KEEPALIVE_BYTES = 64 * 1024;

/** What this frame's keepalive requests sent through withKeepalive carry now. */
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
