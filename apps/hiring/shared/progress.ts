// Where a candidate stands, in four places: screening, the first call, the second call, decided. `standing` derives it from
// what happened (Candidate.happened) and from what is kept of them anyway (their stage, note, invite and rejection):
// the place, one line in words, whose turn it is, and since when. Nothing of it is typed by hand, and only since when they
// are at the first call is kept (Candidate.firstAt).
import type { Candidate, HiringSettings } from "./hiring";

export const HAPPENED = ["asked", "answered", "ready", "first", "second", "invited", "requested", "booked", "cancelled", "over", "missed", "later", "offer"] as const;
/**
 * Something that happened with a candidate, at a time.
 *   asked      they were asked a question, to screen them; also after an invite, while no time is picked. Where one is, for
 *              another time
 *   answered   they answered it
 *   ready      the agent has no more to ask: a person decides, whether they answered or not
 *   first      they are at the first call. Back from the second, since they came to it; if they never were, since the move
 *   second     they are at the second: a person said yes after the first
 *   invited    they were invited to the call they are at, and pick a time
 *   requested  they picked a time, which a person has to confirm
 *   booked     the call is at a time. Again with another one: it was moved
 *   cancelled  the call is off, and no time is set
 *   over       the call took place
 *   missed     its time went by without it
 *   later      a person decides about them later
 *   offer      they got what comes after the second call. Comes with that stage by itself
 * `start`, `end`: of a requested or booked call. `ref`: what it is known by where it is from (an item, a booking).
 * `told`: the time it was told with, where that was still to come: `at` is when it was told then.
 */
export type Happened = { at: string; what: (typeof HAPPENED)[number]; start?: string; end?: string; ref?: string; told?: string };
/** The most that is kept of one candidate. */
export const MAX_HAPPENED = 100;

const sameEvent = (a: Happened, b: Happened) => (a.told ?? a.at) === (b.told ?? b.at) && a.what === b.what && a.ref === b.ref && a.start === b.start && a.end === b.end;
/** What happened, by its time, each once. */
export function withHappened(list: readonly Happened[] | undefined, more: readonly Happened[]): Happened[] {
  const all = [...(list ?? [])];
  for (const h of more) if (!all.some((x) => sameEvent(x, h))) all.push(h);
  return all.sort((a, b) => a.at.localeCompare(b.at) || HAPPENED.indexOf(a.what) - HAPPENED.indexOf(b.what) || (a.ref ?? "").localeCompare(b.ref ?? "") || (a.start ?? "").localeCompare(b.start ?? "")).slice(-MAX_HAPPENED);
}

/** None later than `now` (ISO): one told with a time to come would hold off every move until then. That time stays with it, so that it is known when it is told again. */
export const notAhead = (more: readonly Happened[], now: string): Happened[] => more.map((h) => (Date.parse(h.at) <= Date.parse(now) ? h : { ...h, at: now, told: h.told ?? h.at }));

/** What happened, once they are moved to `stage`. An offer is kept as something that happened, so that it shows in what comes after. Taken back to an open stage, it was none. */
export function afterMove(c: Pick<Candidate, "stage" | "stageAt" | "happened">, stage: Candidate["stage"], at: string): Happened[] | undefined {
  const back = c.stage === "offer" && stage !== "rejected" && stage !== "archived";
  const left = back ? c.happened?.filter((h) => h.what !== "offer" || h.at !== c.stageAt) : c.happened;
  return stage === "offer" ? withHappened(left, [{ at, what: "offer" }]) : left?.length ? left : undefined;
}

export type Place = "screening" | "first" | "second" | "decided";
export const PLACES: readonly Place[] = ["screening", "first", "second", "decided"];
/** Whose turn it is: a person's here, the agent's, the candidate's, or nobody's, as it goes by itself or is done. */
export type Turn = "you" | "agent" | "them" | "none";
/** What a person can press for: a yes or no after screening or a call, or a no that can be stopped. */
export type Press = "screened" | "called" | "no";
export type Standing = { place: Place; turn: Turn; line: string; /** Since when it is as the line says. */ since: string; /** Since when they are at this place. */ at: string; press?: Press; /** They put it off: it waits for them, but not on top. */ later?: true };

type Call = { n: 1 | 2; /** When they last came to it (since when they are at the first: Candidate.firstAt). */ at?: string; invited?: string; requested?: Happened; booked?: Happened; cancelled?: string; /** It took place: since when that is known, and when it was. */ over?: string; had?: string; missed?: string; later?: string; /** They were asked for another time, and haven't answered. */ asked?: string };
type Booking = Happened | undefined;
/** Whether a cancellation is of this booking. One that was moved leaves its old booking behind, whose cancellation is no news. */
const callsOff = (cancelled: Happened, booking: Booking) => !cancelled.ref || !booking?.ref || cancelled.ref === booking.ref;
/** When a booking's time is over: without one, as it was told. */
const overAt = (h: Happened) => Date.parse(h.end ?? h.start ?? h.at);
/**
 * What each event takes back of the call it is about. Nothing else takes anything back, however late it comes.
 *
 *   an invite, a time   start the call anew: all that was before it. A call that took place by then is one they had (reached)
 *   a cancellation      the time, if it is of that one. Never a call that took place
 *   it took place       that it was off, or to be moved
 *   it didn't           the time, and that it took place: who says so knows
 *   an answer           the question
 *   the rest            nothing. To come to another call, or back, leaves each call as it was
 */
type Part = Exclude<keyof Call, "n" | "at" | "invited">;
const ALL: readonly Part[] = ["requested", "booked", "cancelled", "over", "had", "missed", "later", "asked"];
const TAKES_BACK: Partial<Record<Happened["what"], readonly Part[]>> = {
  invited: ALL,
  requested: ALL,
  booked: ALL,
  cancelled: ["requested", "booked", "missed", "later", "asked"],
  over: ["cancelled", "missed", "asked"],
  missed: ALL,
  answered: ["asked"],
};
/** When the call was that took place: as they say, else the time it had, unless that was still to come. */
const spokenOf = ({ booked, requested }: Call, h: Happened) => {
  const start = (booked ?? requested)?.start;
  return h.start ?? (start && Date.parse(start) <= Date.parse(h.at) ? start : h.at);
};
/** The call, once this happened with it. */
function afterEvent(c: Call, h: Happened): Call {
  const is = c.booked ?? c.requested;
  // Of a call that took place nothing is left to cancel.
  if (h.what === "cancelled" && (c.over || !callsOff(h, is))) return c;
  const left = { ...c, ...Object.fromEntries((TAKES_BACK[h.what] ?? []).map((part) => [part, undefined])) };
  if (h.what === "first" || h.what === "second") return { ...left, at: h.at };
  if (h.what === "requested" || h.what === "booked") return { ...left, [h.what]: h };
  if (h.what === "over") return { ...left, over: h.at, had: spokenOf(c, h) };
  if (h.what === "invited" || h.what === "cancelled" || h.what === "missed" || h.what === "later") return { ...left, [h.what]: h.at };
  return h.what === "asked" && is ? { ...left, asked: h.at } : left;
}
/** The call they are at, as what happened left it. Brought back to the first, they have there what they had. */
export function callOf(happened: readonly Happened[] | undefined): Call {
  const calls: Record<1 | 2, Call> = { 1: { n: 1 }, 2: { n: 2 } };
  let n: 1 | 2 = 1;
  for (const h of happened ?? []) {
    if (h.what === "first" || h.what === "second") n = h.what === "first" ? 1 : 2;
    calls[n] = afterEvent(calls[n], h);
  }
  return calls[n];
}
/** Whether a question brings them from the first call back to screening: while no time is picked. */
const backByAsking = (before: readonly Happened[]) => {
  const call = callOf(before);
  return call.n === 1 && !call.booked && !call.requested && !call.over;
};
/** When they came to the first call, as far as what happened up to their stage tells it. The invite or call their stage dates from found them at screening: what was before it counts no more. */
function toldFirst({ stageAt, happened = [] }: Pick<Candidate, "stageAt" | "happened">): string | undefined {
  let at: string | undefined;
  happened.forEach((h, i) => {
    if (h.what === "second" || Date.parse(h.at) > Date.parse(stageAt)) return;
    const before = happened.slice(0, i);
    if (h.what === "asked" ? backByAsking(before) : pastScreening(h) && Date.parse(h.at) === Date.parse(stageAt)) at = undefined;
    if (h.what === "first" || (pastScreening(h) && callOf(before).n === 1)) at ??= h.at;
  });
  return at;
}
/**
 * Candidate.firstAt, as it is now: set when they come to the first call, kept through the second and a decision, and
 * cleared by screening alone. One kept from before there was any gets the best that is known.
 */
export function atFirst(c: Pick<Candidate, "stage" | "stageAt" | "firstAt" | "happened">): string | null {
  if (c.stage === "new" || c.stage === "screened") return null;
  const at = c.firstAt === undefined ? toldFirst(c) : c.firstAt;
  if (c.stage !== "interviewing") return at ?? null;
  // They came with their stage, or, where that brought them straight to the second call, with the move back from it. One told late may be earlier.
  const moves = (c.happened ?? []).filter((h) => h.what === "first" || h.what === "second");
  const straight = moves.findLast((h) => Date.parse(h.at) <= Date.parse(c.stageAt))?.what === "second";
  const came = straight ? moves.find((h) => h.what === "first" && Date.parse(h.at) > Date.parse(c.stageAt))?.at : c.stageAt;
  return (at && !(came && Date.parse(came) < Date.parse(at)) ? at : came) ?? null;
}
/** Since when they are at the call they are at. */
const atSince = (c: Pick<Candidate, "stageAt" | "firstAt">, call: Call) => (call.n === 1 ? c.firstAt : call.at) ?? c.stageAt;
/** The move to the second call, where nothing of that call stands since: no invite, no time and no call. It can be taken back then. */
export function bareSecond(happened: readonly Happened[] | undefined): Happened | undefined {
  const moves = (happened ?? []).findLastIndex((h) => h.what === "first" || h.what === "second");
  const since = happened?.slice(Math.max(moves, 0)) ?? [];
  const call = callOf(since);
  const had = since.some((h) => h.what === "over");
  return moves < 0 || call.n === 1 || call.invited || call.requested || call.booked || had ? undefined : happened![moves];
}
/**
 * What takes the move to the second call back, once the invite that brought them there, asked for at `asked`, is off: they
 * are at the first still, and what was told meanwhile was about the second. Nothing where something of the second stands
 * since, or where a person put them at it, before the invite or since. It moves no stage.
 */
export function movedBack(c: Pick<Candidate, "stage" | "stageAt" | "happened">, asked: number, now: number): Happened[] {
  const put = c.stage === "interviewing" && Date.parse(c.stageAt) > asked;
  return !put && Date.parse(bareSecond(c.happened)?.at ?? "") === asked ? [{ at: new Date(now).toISOString(), what: "first" }] : [];
}
/** The round they came to last, when that was the second: an invite from before it was to the first. */
const secondSince = (happened: readonly Happened[] | undefined) => {
  const last = happened?.findLast((h) => h.what === "first" || h.what === "second");
  return last?.what === "second" ? last.at : undefined;
};
const PAST_SCREENING: ReadonlySet<Happened["what"]> = new Set(["second", "invited", "requested", "booked", "over"]);
/** Whether it can only happen with somebody who is past screening. Back at the first call says no more than that they are not at the second: it moves nobody. */
const pastScreening = (h: Happened) => PAST_SCREENING.has(h.what);

/**
 * What of a candidate is another once this happened, too: an invite or a call brings them from screening to the first call;
 * a question sent after an invite, while no time is picked, brings them back to screening, and the invite is off. A move
 * since then stays. The invite to the first call is history once they are at the second.
 */
export function afterIt(c: Pick<Candidate, "stage" | "stageAt" | "interview" | "happened">, more: readonly Happened[]): Pick<Candidate, "stage" | "stageAt" | "interview" | "happened"> {
  const happened = withHappened(c.happened, more);
  let { stage, stageAt, interview } = c;
  happened.forEach((h, i) => {
    if (!more.some((x) => sameEvent(x, h)) || Date.parse(h.at) < Date.parse(stageAt)) return;
    if (pastScreening(h) && (stage === "new" || stage === "screened")) [stage, stageAt] = ["interviewing", h.at];
    else if (h.what === "asked" && stage === "interviewing" && backByAsking(happened.slice(0, i))) [stage, stageAt, interview] = ["screened", h.at, undefined];
  });
  const second = secondSince(happened);
  if (second && interview && Date.parse(second) > Date.parse(interview.at)) interview = undefined;
  return { stage, stageAt, interview, happened };
}

/** How far somebody came: the furthest place, and the calls they had, oldest first. */
export type Reached = { place: "screening" | "first" | "second" | "offer"; calls: { place: "first" | "second"; at: string }[] };
/** A call took place where somebody said so, or where its time went by before the decision and nothing says that it didn't. What takes that back stands in TAKES_BACK alone. */
export function reached({ stage, stageAt, happened, rejection }: Pick<Candidate, "stage" | "stageAt" | "happened" | "rejection">, now: number): Reached {
  const decided = stage === "rejected" || stage === "archived" || stage === "offer" ? Date.parse(rejection?.at ?? rejection?.requestedAt ?? stageAt) : now;
  const had: Reached["calls"] = [];
  const sameTime = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < DAY / 2;
  const add = (n: 1 | 2, at: string | undefined) => {
    const place = n === 1 ? "first" : "second";
    if (at && !had.some((c) => c.place === place && sameTime(c.at, at))) had.push({ place, at });
  };
  /** When the call took place, if it did by then. */
  const took = ({ had: at, booked }: Call, by: number) => at ?? (booked && overAt(booked) <= Math.min(by, decided) ? (booked.start ?? booked.end) : undefined);
  const calls: Record<1 | 2, Call> = { 1: { n: 1 }, 2: { n: 2 } };
  let n: 1 | 2 = 1;
  for (const h of happened ?? []) {
    if (h.what === "first" || h.what === "second") n = h.what === "first" ? 1 : 2;
    const c = calls[n];
    // Another time or an invite starts the call anew, and one on another day is another: what took place before is kept. An invite says that a time nobody spoke of since was none.
    if (h.what === "requested" || h.what === "booked") add(n, took(c, Date.parse(h.at)));
    else if (h.what === "invited" || (h.what === "over" && c.had && !sameTime(c.had, spokenOf(c, h)))) add(n, c.had);
    calls[n] = afterEvent(c, h);
  }
  for (const c of Object.values(calls)) add(c.n, took(c, decided));
  had.sort((a, b) => a.at.localeCompare(b.at));
  const offer = stage === "offer" || happened?.some((h) => h.what === "offer");
  return { place: offer ? "offer" : had.some((c) => c.place === "second") ? "second" : had.length ? "first" : "screening", calls: had };
}

const DAY = 86_400_000;
/** Put off, they come back on top after this long. */
export const LATER_MS = DAY;
/** "3 hours ago". */
export function agoWords(iso: string, now: number) {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"} ago`;
  return min < 1 ? "just now" : min < 60 ? n(min, "minute") : min < 36 * 60 ? n(Math.round(min / 60), "hour") : n(Math.round(min / 1440), "day");
}
const said = (iso: string, o: Intl.DateTimeFormatOptions, timeZone?: string) => new Intl.DateTimeFormat("en-US", { ...o, timeZone }).format(Date.parse(iso));
/** "2:30 PM", "11 PM". A narrow space comes before PM, which no one types or finds. */
const hourWords = (iso: string, timeZone?: string) => said(iso, { hour: "numeric", minute: "2-digit" }, timeZone).replace(/\u202f/g, " ").replace(":00 ", " ");
const dayWords = (iso: string, timeZone?: string) => said(iso, { month: "short", day: "numeric" }, timeZone);
/** "2:30 PM" today, "tomorrow, 2:30 PM", "Friday, 2:30 PM", "Jan 12, 2:30 PM". */
export function timeWords(iso: string, now: number, timeZone?: string) {
  const time = hourWords(iso, timeZone);
  const date = (t: number) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t));
  const days = Math.round((date(Date.parse(iso)) - date(now)) / DAY);
  return days === 0 ? time : days === 1 ? `tomorrow, ${time}` : days > 1 && days < 7 ? `${said(iso, { weekday: "long" }, timeZone)}, ${time}` : `${dayWords(iso, timeZone)}, ${time}`;
}

/** Their invite, while it waits to go out. */
export const inviteWaits = (c: Pick<Candidate, "interview">) => (c.interview && !c.interview.sentAt ? c.interview : undefined);

const DEFAULTS = [{ name: "First call" }, { name: "Second call" }];
/** The two calls as this file names them. */
export const callsOf = ({ calls }: Pick<HiringSettings, "calls">): { name: string; minutes?: number }[] => DEFAULTS.map((d, i) => calls?.[i] ?? d);
/** What a yes after the second call is, in one or two words. */
export const offerWord = ({ offer }: Pick<HiringSettings, "offer">) => offer ?? "Offer";
export function placeName(place: Place, settings: Pick<HiringSettings, "calls">) {
  return place === "screening" ? "Screening" : place === "decided" ? "Decided" : callsOf(settings)[place === "first" ? 0 : 1]!.name;
}

/** "after the first call, Dec 28", "after screening". */
export function reachedWords(r: Reached, settings: Pick<HiringSettings, "calls" | "offer">, timeZone?: string): string {
  if (r.place === "offer") return `after ${offerWord(settings).toLowerCase()}`;
  const last = r.calls.at(-1);
  if (!last) return "after screening";
  const name = placeName(last.place, settings).toLowerCase();
  return `after ${/call$/.test(name) ? "the " : ""}${name}, ${dayWords(last.at, timeZone)}`;
}

type Who = Pick<Candidate, "stage" | "stageAt" | "firstAt" | "summary" | "screenRequestedAt" | "rejection" | "interview" | "happened" | "receivedAt"> & { stopAt?: string; inviteAsked?: { at: string }; inviteAskedAt?: string };
/** Where they stand, now. `timeZone`: whose clock a time is said by, the reader's own unless it is given. `dates`: no "2 days ago" or "tomorrow", for a place where the words stay. */
export function standing(c: Who, settings: Pick<HiringSettings, "agent" | "calls" | "offer" | "sorts">, now: number, { timeZone, dates }: { timeZone?: string; dates?: boolean } = {}): Standing {
  const s = stands(c, settings, now, timeZone, dates);
  const call = callOf(c.happened);
  const at = s.place === "screening" ? c.receivedAt : s.place === "decided" ? (c.stage === "interviewing" || c.stage === "new" || c.stage === "screened" ? s.since : c.stageAt) : atSince(c, call);
  return { ...s, at };
}
function stands(c: Who, settings: Pick<HiringSettings, "agent" | "calls" | "offer" | "sorts">, now: number, timeZone: string | undefined, dates = false): Omit<Standing, "at"> {
  const agent = settings.agent ?? "your agent";
  const ago = (iso: string) => (dates ? `on ${dayWords(iso, timeZone)}` : agoWords(iso, now));
  const when = (iso: string) => (dates ? `${dayWords(iso, timeZone)}, ${hourWords(iso, timeZone)}` : timeWords(iso, now, timeZone));
  const past = (h: Happened) => overAt(h) <= now;
  const closed = (line: string, since: string): Omit<Standing, "at"> => ({ place: "decided", turn: "none", line, since });

  if (c.stage === "offer") return closed(offerWord(settings).toLowerCase(), c.stageAt);
  if (c.stage === "archived" || c.stage === "rejected") {
    const far = reached(c, now);
    const since = (c.stage === "rejected" && c.rejection?.sentAt) || c.stageAt;
    return closed(far.place === "offer" ? `${offerWord(settings).toLowerCase()} ended` : `${c.stage === "rejected" ? "no" : "archived"} ${reachedWords(far, settings, timeZone)}`, since);
  }
  const no = c.rejection;
  if (no && !no.sentAt && (no.outbox || no.requestedAt)) {
    const since = no.requestedAt ?? no.at ?? c.stageAt;
    if (c.stopAt) return { place: "decided", turn: "agent", line: `${agent} stops the no`, since: c.stopAt };
    if (!no.outbox) return { place: "decided", turn: "agent", line: `${agent} gets the no ready`, since };
    if (!no.goesAt) return { place: "decided", turn: "you", line: "the no waits for your OK in the Outbox", since };
    return { place: "decided", turn: "none", line: Date.parse(no.goesAt) <= now ? "the no goes out now" : `no goes out ${/^\d/.test(when(no.goesAt)) ? "at " : ""}${when(no.goesAt)}`, since, press: "no" };
  }

  const invite = inviteWaits(c);
  const asked = c.inviteAskedAt ?? c.inviteAsked?.at;
  const inviting = (place: Place): Omit<Standing, "at"> | undefined =>
    (invite || asked) && c.stopAt ? { place, turn: "agent", line: `${agent} stops the invite`, since: c.stopAt } : invite?.goesAt ? { place, turn: "none", line: "the invite goes out now", since: invite.at } : invite ? { place, turn: "you", line: "the invite waits for your OK in the Outbox", since: invite.at } : asked ? { place, turn: "agent", line: `${agent} gets the invite ready`, since: asked } : undefined;

  if (c.stage === "new" || c.stage === "screened") {
    const place = "screening";
    const last = (...whats: Happened["what"][]) => c.happened?.findLast((h) => whats.includes(h.what));
    const talk = last("asked", "answered", "ready");
    const newer = (iso: string | undefined, than: string) => !!iso && Date.parse(iso) > Date.parse(than);
    const is = inviting(place);
    if (is) return is;
    if (c.screenRequestedAt) return { place, turn: "agent", line: `${agent} is looking again`, since: c.screenRequestedAt };
    if (talk?.what === "asked") return { place, turn: "them", line: `asked for proof ${ago(talk.at)}`, since: talk.at };
    if (talk?.what === "answered" && !newer(c.summary?.at, talk.at)) return { place, turn: "agent", line: `they answered, ${agent} is looking`, since: talk.at };
    const later = last("later");
    // Where the agent sorts them, a note alone brings nobody to the person: what makes them strong does, or that the agent says so.
    const theirs = talk?.what === "ready" || !!later || (!!c.summary && (!settings.sorts || !!c.summary.proof));
    if (!theirs) return { place, turn: "agent", line: `${agent} is looking`, since: c.receivedAt };
    const told = c.summary && !newer(talk?.at, c.summary.at) ? c.summary.at : talk?.at;
    if (later && (!told || newer(later.at, told)) && now - Date.parse(later.at) < LATER_MS) return { place, turn: "you", line: "you decide later", since: later.at, press: "screened", later: true };
    return { place, turn: "you", line: "ready for you", since: told ?? later!.at, press: "screened" };
  }

  const call = callOf(c.happened);
  const place: Place = call.n === 1 ? "first" : "second";
  const question = call.n === 1 ? "next round?" : `${offerWord(settings).toLowerCase()} or no?`;
  const at = atSince(c, call);
  const later = call.later && now - Date.parse(call.later) < LATER_MS ? call.later : undefined;
  // Until they answer, also once the time they had is over.
  if (call.asked && !call.over) return { place, turn: "them", line: `asked for another time ${ago(call.asked)}`, since: call.asked };
  if (call.booked && !past(call.booked) && !call.over) return { place, turn: "none", line: when(call.booked.start ?? call.booked.at), since: call.booked.at };
  if (call.over || call.booked) {
    const since = call.over ?? call.booked!.end ?? call.booked!.start ?? call.booked!.at;
    if (later) return { place, turn: "you", line: "call done, you decide later", since: later, press: "called", later: true };
    // By the clock alone, nobody knows that it took place.
    return { place, turn: "you", line: `${call.over ? "call done" : "the call's time is over"}: ${question}`, since, press: "called" };
  }
  if (call.requested && !past(call.requested)) return { place, turn: "you", line: `${when(call.requested.start ?? call.requested.at)}: confirm the time`, since: call.requested.at };
  const is = inviting(place);
  if (is) return is;
  if (call.missed) return { place, turn: "them", line: "the call didn't happen, no new time yet", since: call.missed };
  if (call.cancelled) return { place, turn: "them", line: "cancelled, no new time yet", since: call.cancelled };
  const invited = call.invited ?? (call.n === 1 ? c.interview?.sentAt : undefined);
  if (invited) return { place, turn: "them", line: `invited ${ago(invited)}, no time picked yet`, since: invited };
  // Nothing tells of an invite or a call: whoever knows says it.
  if (later) return { place, turn: "you", line: "no call is known, you decide later", since: later, press: "called", later: true };
  return { place, turn: "you", line: `no call is known: ${question}`, since: at, press: "called" };
}

/** Where somebody can be put by hand. */
export const SPOTS = ["screening", "first", "second", "offer", "rejected", "archived"] as const;
export type Spot = (typeof SPOTS)[number];
export const spotOf = (c: Pick<Candidate, "stage" | "happened">): Spot => (c.stage === "new" || c.stage === "screened" ? "screening" : c.stage === "interviewing" ? (callOf(c.happened).n === 1 ? "first" : "second") : c.stage);
export const spotName = (spot: Spot, settings: Pick<HiringSettings, "calls" | "offer">) => (spot === "offer" ? offerWord(settings) : spot === "rejected" ? "Rejected, no message" : spot === "archived" ? "Archived" : placeName(spot, settings));

/** Those who wait for a person first, then who waits longest; what is decided, the newest first. */
export function byTurn(a: Standing, b: Standing) {
  const rank = (s: Standing) => (s.turn === "you" && !s.later ? 0 : s.press === "no" ? 1 : 2);
  const wait = a.since.localeCompare(b.since);
  return rank(a) - rank(b) || (a.place === "decided" && rank(a) === 2 ? -wait : wait);
}
