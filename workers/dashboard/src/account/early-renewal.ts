import { accountNow, onAccountChanged, onSignIn, signOutUnderWay } from "./session";

/** Any request of a sign-in's last minute renews it and waits for that (aui-auth's REFRESH_MARGIN_MS): this page's own comes first. */
const AIM_MS = 58_000;
const AGAIN_MS = 60_000;
const SOON_MS = 10_000;

let timer: ReturnType<typeof setTimeout> | undefined;
let asking: AbortController | undefined;

const mayAsk = () => document.visibilityState === "visible" && accountNow().status === "signed-in" && !signOutUnderWay();

function askIn(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void (timer = undefined, mayAsk() && alone()), ms);
}

/** One window at a time, as all aim at the same moment: the others ask when the sign-in is new. */
const alone = (): Promise<unknown> =>
  navigator.locks ? navigator.locks.request("alto:early-renewal", { ifAvailable: true }, (lock) => (lock ? ask() : askIn(SOON_MS))) : ask();

async function ask() {
  let left: number | undefined;
  const mine = (asking = new AbortController());
  try {
    const res = await fetch("/api/auth/session", { cache: "no-store", signal: mine.signal });
    const { expiresAt } = (await res.json()) as { expiresAt?: unknown };
    // By the server's clock: this device's own may be off.
    const now = Date.parse(res.headers.get("date") ?? "");
    if (typeof expiresAt === "number" && now) left = expiresAt - now;
  } catch {
    // No connection, or cut off by a sign-out: nothing here waits for it.
  } finally {
    asking = undefined;
  }
  // After a sign-out the next read of who is signed in begins anew.
  if (!mine.signal.aborted) askIn(left !== undefined && left > AIM_MS ? left - AIM_MS : AGAIN_MS);
}

/**
 * Renews the sign-in of a page that is seen in the last minute of its ten, by asking who is signed in, so that no other
 * request waits for that. A hidden page asks nothing; seen again, it asks a few seconds later. A sign-out, here or in
 * another tab, ends an ask under way before it goes out itself, so that no answer brings cookies after the sign-out took
 * them away.
 */
export function watchEarlyRenewal(): void {
  const soon = () => void (mayAsk() && !timer && !asking && askIn(SOON_MS));
  onSignIn((now) => now === "signing-out" && (clearTimeout(timer), (timer = undefined), asking?.abort()));
  onAccountChanged(soon);
  document.addEventListener("visibilitychange", soon);
  soon();
}
