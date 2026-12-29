import { loadAccount } from "../account/session";

/** This tab, when it last loaded again for a refusal: a second one so soon would go on for ever. */
const AGAIN = "alto:arrived-again";

/**
 * Has the Worker look at the sign-in as it would before a page (workers/dashboard/worker.ts arrived), which this page may
 * not have waited for: whether they may have the shell, and the broker's cookie. Asked once it is known who is signed in,
 * so after the one renewal their own requests waited for. Refused, the page loads again and is the gate's. No answer
 * changes nothing: the next page asks.
 */
export async function tellArrived(): Promise<void> {
  if ((await loadAccount()).status !== "signed-in") return;
  const res = await fetch("/api/auth/arrived", { cache: "no-store" });
  if (!res.ok || !((await res.json()) as { refused?: boolean }).refused) return;
  const last = Number(sessionStorage.getItem(AGAIN));
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem(AGAIN, String(Date.now()));
  location.reload();
}
