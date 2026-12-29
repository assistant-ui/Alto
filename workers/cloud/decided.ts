// Which of two decisions about an app's permission stands (AiAccount, ConnectionsAccount, Inbox): the later click, by
// real time, whichever arrives last; the no when their order can't be told.
//
// One device's decisions are told apart by its own clock, which orders its clicks whatever each request took. Two
// devices' are compared on the cloud's clock: the device sends the click's time and its clock as it sends, and only the
// difference counts (decidedAt), so a clock that is wrong changes nothing. What stays unknown is how
// long the request was on its way, at most DOUBT_MS (the shell gives up on one after that): closer than that, taking
// access away beats giving it, and of two limits the lower wins. A device never makes a decision newer than its click. A page from before devices were
// named (Dec 22, 2026) sends the time alone: against those, the later one stands, as it always did.

/** The device a decision was made on and the click's time on its clock; none from an older page. Whatever keeps it is named in the privacy policy (workers/dashboard/explore/legal/privacy.md), with how long. */
export interface By {
  device: string;
  clock: number;
  /** When the cloud heard of it. */
  got?: number;
}
/** The oldest a decision may say it is (decidedAt): one older counts as this old. So a time held longer than this decides nothing, and goes. */
export const DECIDED_AGE_MAX_MS = 30 * 24 * 3600_000;
/** How long the device is kept from when the decision came: it tells apart clicks one device sends one after another, which come within seconds, however long ago it made them. */
const BY_KEPT_MS = 3600_000;
/** Also the longest the shell waits for a decision's request (workers/dashboard/src/account/account-resource.ts): the two are one rule. */
export const DOUBT_MS = 10_000;

/**
 * When the person made the grant change a PUT …/apps carries, on the cloud's clock. Two rules decide which stands
 * (stands), and each needs its own answer: one device's changes go in the order of its clicks (decidedBy, a number
 * that only grows), and different devices' by the time of the click, this, with the no winning while the two are too
 * close to tell. The device sends when it was made (?at=) and its clock as it sends (?now=), both on its own clock, so
 * only their difference counts, its age, and a device's clock that runs ahead or behind changes nothing. The age is
 * held to 0..DECIDED_AGE_MAX_MS. One with neither (an older page) is now.
 */
export function decidedAt(request: Request, now = Date.now()): number {
  const q = new URL(request.url).searchParams;
  const at = Number(q.get("at"));
  const sent = Number(q.get("now"));
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(sent) || at <= 0 || sent <= 0) return now;
  return now - Math.min(Math.max(sent - at, 0), DECIDED_AGE_MAX_MS);
}

/** The device a change was made on (?device=) and the click's place on its clock (?seq=), for stands; none from an older page. */
export function decidedBy(request: Request): By | undefined {
  const q = new URL(request.url).searchParams;
  const device = q.get("device") ?? "";
  const clock = Number(q.get("seq"));
  return /^[\w-]{8,64}$/.test(device) && Number.isSafeInteger(clock) && clock > 0 ? { device, clock } : undefined;
}

interface Decision {
  /** When it was made, on the cloud's clock (decidedAt). */
  at: number;
  by?: By;
}

/** `stricter`: above 0 where `next` allows less than `held`, below 0 where it allows more, 0 where that's the same. */
export function stands(next: Decision, held: Decision, stricter: number): boolean {
  if (next.by && next.by.device === held.by?.device) return next.by.clock > held.by.clock || (next.by.clock === held.by.clock && stricter > 0);
  if (next.by && held.by && stricter !== 0 && Math.abs(next.at - held.at) <= DOUBT_MS) return stricter > 0;
  return next.at > held.at;
}

/** What each app's decision was: `at` as it always was kept, and beside it who made it. */
export interface Ledger {
  at: Record<string, number>;
  by: Record<string, By>;
}

/**
 * Whether `did`'s decision `next` stands over the one in `ledger`; noted if so. What is held with no time is from before
 * times were kept: older than any that has one, never "not decided" where a time beside it says when (AiAccount).
 */
export function decide(ledger: Ledger, did: string, next: Decision, stricter: number): boolean {
  if (!stands(next, { at: ledger.at[did] ?? 0, by: ledger.by[did] }, stricter)) return false;
  ledger.at[did] = next.at;
  if (next.by) ledger.by[did] = { ...next.by, got: Date.now() };
  else delete ledger.by[did];
  return true;
}

/** Which device it was isn't kept any more, only that one was named: a no close to a yes still wins (stands). */
const FORGOTTEN: By = { device: "", clock: 0 };

/** Drops what is held for nothing now, also of an app that was reset: which device, after BY_KEPT_MS, and all of it after DECIDED_AGE_MAX_MS. Answers when there is more to drop. */
export function forget(ledger: Ledger, now: number): number | undefined {
  let next = Infinity;
  for (const did of new Set([...Object.keys(ledger.at), ...Object.keys(ledger.by)])) {
    const by = ledger.by[did]?.device ? (ledger.by[did]!.got ?? 0) + BY_KEPT_MS : Infinity;
    const at = (ledger.at[did] ?? 0) + DECIDED_AGE_MAX_MS;
    if (now >= by) ledger.by[did] = FORGOTTEN;
    else next = Math.min(next, by);
    if (now < at) next = Math.min(next, at);
    else {
      delete ledger.at[did];
      // Its device may have come a moment ago, and more of its clicks behind it.
      if (!ledger.by[did]?.device) delete ledger.by[did];
    }
  }
  return next === Infinity ? undefined : next;
}

/** Wakes a Durable Object at `at` at the latest: undefined for no need to. */
export async function wakeBy(storage: { getAlarm(): Promise<number | null>; setAlarm(at: number): Promise<void> }, at: number | undefined): Promise<void> {
  if (at === undefined) return;
  const set = await storage.getAlarm();
  if (set === null || set > at) await storage.setAlarm(at);
}

/** How much stricter a grant is than the one held (none and a no allow the same: nothing). */
export const stricterGrant = (next: { allowed: boolean } | null | undefined, held: { allowed: boolean } | null | undefined): number => Number(!!held?.allowed) - Number(!!next?.allowed);
