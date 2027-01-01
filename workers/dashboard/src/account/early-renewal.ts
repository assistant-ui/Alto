import { accountNow, onAccountChanged, onSignIn, signOutUnderWay } from "./session";

/** The Worker renews in the last 150 to 60 seconds of a sign-in's ten minutes (earlyDue). */
const AIM_MS = 120_000;
const SPREAD_MS = 30_000;
const AGAIN_MS = 30_000;

let timer: ReturnType<typeof setTimeout> | undefined;
let asking: AbortController | undefined;

const mayAsk = () => document.visibilityState === "visible" && accountNow().status === "signed-in" && !signOutUnderWay();
const spread = (ms: number) => (Math.random() - 0.5) * ms;

/** When to ask next, by how long the sign-in was good for at the last ask. */
const waitFor = (left: number | undefined) =>
  left === undefined ? 2 * AGAIN_MS
  // Asked in time and not renewed: whatever asks after its end does that, as without this.
  : left <= AIM_MS + SPREAD_MS ? left + AGAIN_MS
  : left - AIM_MS + spread(SPREAD_MS);

function askIn(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void (timer = undefined, mayAsk() && alone(ask)), ms);
}

/** One window at a time: whoever comes after the one that renewed hears that there is time. */
const alone = (run: () => Promise<void>): Promise<unknown> =>
  navigator.locks ? navigator.locks.request("alto:early-renewal", { ifAvailable: true }, (lock) => (lock ? run() : askIn(AGAIN_MS))) : run();

async function ask() {
  let left: number | undefined;
  const mine = (asking = new AbortController());
  try {
    const res = await fetch("/api/auth/renew", { method: "POST", cache: "no-store", signal: mine.signal });
    const said = res.ok ? ((await res.json()) as { left?: unknown }).left : undefined;
    if (typeof said === "number") left = said;
  } catch {
    // No connection, or cut off by a sign-out: nothing here waits for it.
  } finally {
    asking = undefined;
  }
  // After a sign-out the next read of who is signed in begins anew.
  if (!mine.signal.aborted) askIn(waitFor(left));
}

/**
 * Renews the sign-in of a page that is seen about two minutes before its ten are over, so that no request waits for that.
 * A hidden page asks nothing; seen again, it asks a few seconds later. A sign-out, here or in another tab, ends an ask
 * under way before it goes out itself, so that no answer brings cookies after the sign-out took them away.
 */
export function watchEarlyRenewal(): void {
  const soon = () => void (mayAsk() && !timer && !asking && askIn(10_000 + spread(10_000)));
  onSignIn((now) => now === "signing-out" && (clearTimeout(timer), (timer = undefined), asking?.abort()));
  onAccountChanged(soon);
  document.addEventListener("visibilitychange", soon);
  soon();
}
