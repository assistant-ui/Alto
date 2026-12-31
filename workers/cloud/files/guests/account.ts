import { randomId } from "../../b64";
import { GUEST_COST, GUEST_SLICE_MS } from "./guest-id";
import { GUEST_SPARE_ROWS } from "../../runtime";

/** What a guest's draft cost on a day (UTC), and has left of what it was given (GUEST_COST). "reading": nobody writes to it now; "closed": nor reads it. */
export interface GuestAccount {
  day: number;
  state: "open" | "reading" | "closed";
  spent: number;
  left: number;
  /** `spent` as it was last given more. */
  asked: number;
  /** The rows it ever changed: no fewer than there are things on its board. */
  items: number;
  /** The rows of the day as Cloudflare bills them, to hold against its own numbers (guest-rest). */
  rows?: number;
  /** One command needed more than that: what it holds for the next, today. */
  more?: number;
  /** How often its facet ended today with a page connected and nobody said why. */
  lost?: number;
  /** How often today its facet was taken from under its page with nothing running (guestTaken). */
  taken?: number;
  /** How often today it ended with its runner's isolate, and no deploy says why. */
  restarted?: number;
  /** When it was last told there is nothing more for it: what reading it may cost is counted since the first time. */
  no?: number;
  /** The ms of computing it paid for today, and what Cloudflare says it was (guestShort). */
  cpu?: number;
  real?: number;
  /** The ms it had paid too little for, and paid then. */
  short?: number;
  /** It was full once, and that was noted. */
  full?: boolean;
  /** Until when its time awake is paid for (epoch ms). */
  paid?: number;
  /** The build its code was last loaded under, the runtime's text in it (app-runner.ts #facetWith), and how many it had today: each is one more started Dynamic Worker (GUEST_COST.start). */
  build?: string;
  builds?: number;
  /** The facet that is counted, and what it had counted when last heard. None: the runner ended the last one itself. */
  facet?: GuestFacet;
}
/** All of it is kept: the runner sleeps while a page is open, and forgets what it only remembered. */
interface GuestFacet {
  nth: number;
  at: number;
  writes: number;
  heard: number;
  billed: number;
  /** `busy` counts elapsed ms for socket events plus the estimated ms for each KB of message data. `said` marks the end of the period covered by the last report. */
  busy?: number;
  said?: number;
  /** The sockets pages have open on it, as it says (#tellOpen). */
  sockets: number;
  /** A call into it failed as if it had ended itself ("cut"), or with another error: it may have gone with it. */
  gone?: "cut" | "failed";
  /** The runner's isolate then: another one means a deploy or Cloudflare ended them both. */
  isolate: string;
  /** The cloud's version then, by Cloudflare's own id: another one means a deploy did. */
  version?: string;
}
/** This isolate's name, given at its first use: none can be made as a Worker starts. */
let isolateName: string | undefined;
const isolate = () => (isolateName ??= randomId(6));

/** The rows pages write as they come to read a draft (one each, once a day), and a viewer's refused commands. */
export const GUEST_READING_ROWS = 500;
/** With what is left to spare past every limit. */
export const GUEST_READ_MOST = GUEST_READING_ROWS + GUEST_SPARE_ROWS;
/** A facet found gone sooner than this after its start didn't go for being idle: Cloudflare ends those after some 15 s. */
const GUEST_YOUNG_MS = 10_000;

const guestNeed = (a: GuestAccount) => Math.max(GUEST_COST.command, Math.min(a.items, GUEST_COST.items) * GUEST_COST.perItem + 100, a.more ?? 0);
export function guestBudget(a: GuestAccount) {
  const need = guestNeed(a);
  const least = Math.max(0, need - a.left) + GUEST_COST.batch;
  const mine = GUEST_COST.draft - a.spent - Math.max(0, a.left);
  return { need, hold: need + GUEST_COST.hold, least, mine, over: mine < least || (a.builds ?? 0) > GUEST_COST.starts };
}

export function guestRequest(a: GuestAccount, start: number, extra: number) {
  const { hold, least, mine, over } = guestBudget(a);
  const want = Math.ceil(Math.max(GUEST_COST.batch, hold - a.left + extra + Math.min(20_000, 2 * (a.spent - a.asked)) + GUEST_COST.batch));
  return { want: start + Math.min(want, mine), least: over ? Infinity : start + least };
}

/** The ms `messages` of a draft's sockets are taken to compute, their KB aside (the facet adds those as they come). */
export const guestMessagesMs = (a: GuestAccount, messages: number): number => messages * (GUEST_COST.messageMs + (Math.min(a.items, GUEST_COST.items) / 1000) * GUEST_COST.thingsMs);

/** What isn't yet worth a word: a call or a start is paid as one, whatever it takes, and small times are told by the half second. */
const GUEST_CPU_SLACK_MS = 2_000;
/** What was paid and not yet heard of as a day ends is good for the next one, up to this. */
const GUEST_CPU_CARRY_MS = 60_000;
export const guestCarried = (a: GuestAccount): number => Math.min(GUEST_CPU_CARRY_MS, Math.max(0, (a.cpu ?? 0) - (a.real ?? 0)));
/** The ms a draft paid too little for, by what Cloudflare said it computed. */
export function guestShort(a: GuestAccount): number {
  const short = (a.real ?? 0) - (a.cpu ?? 0);
  return short > GUEST_CPU_SLACK_MS ? short : 0;
}

/** Total rows allowed since the facet started, and how many must remain to begin a command. */
export function guestRows(a: GuestAccount | undefined): [number, number] {
  const billed = a?.facet?.billed ?? 0;
  if (!a || a.state !== "open") return [billed + (a?.state === "reading" ? GUEST_READING_ROWS : 0), 1];
  return [billed + Math.max(0, Math.floor(a.left / GUEST_COST.row) - GUEST_SPARE_ROWS), Math.ceil(guestNeed(a) / GUEST_COST.row)];
}

export function guestFacet(nth: number, version: string | undefined): GuestFacet {
  return { nth, at: Date.now(), writes: 0, heard: 0, billed: 0, sockets: 0, isolate: isolate(), ...(version ? { version } : {}) };
}

/** Before a new build's code arrives, only a previous facet lost in this isolate could have written. */
export function guestUnheard(was: GuestFacet | undefined): boolean {
  return !!was && (!!was.gone || was.sockets > 0) && was.isolate === isolate();
}

type Exit = { kind: "large"; rows?: number } | { kind: "restarted"; deploy: boolean } | { kind: "unreported" };

/** What the facet before left in the app's isolate for the next one: the ms it had counted, since when an event ran in it, and, whoever ended it, which it was and the rows it was billed. */
export interface GuestEnded {
  busy: number;
  since?: number;
  nth?: number;
  rows?: number;
  writes?: number;
  heard?: number;
}
/**
 * Whether a facet that ended with a page connected was taken from outside: no event of a socket ran in it, and its isolate
 * was kept, so what it had counted is known to the row (`ended`, the same facet's). A call that ran in it then is timed by
 * the runner, which made it.
 */
export const guestTaken = (was: GuestFacet | undefined, ended: GuestEnded | undefined): boolean =>
  !!was && !!ended && ended.nth === was.nth && ended.rows !== undefined && ended.since === undefined;
/**
 * What a facet that ended in the middle of something may have computed and not said. `ended`: what it left for the next one,
 * whoever ended it, the ms it had counted and since when an event ran. Without that: one thread, for all the time since it
 * last said anything, and no longer than was paid for.
 */
export function guestUnsaidCpu(was: GuestFacet | undefined, ended?: GuestEnded): number {
  if (!was) return 0;
  const said = was.said ?? was.at;
  const flat = (from: number) => Math.min(Math.max(0, Date.now() - from), GUEST_SLICE_MS) * GUEST_COST.cpu;
  if (!ended) return flat(said);
  return Math.max(0, ended.busy - (was.busy ?? 0)) * GUEST_COST.cpu + (ended.since === undefined ? 0 : flat(Math.max(ended.since, said)));
}

/**
 * `version`: the cloud's now. What is known comes first: a facet that ended itself did it for a command that needed more,
 * whatever restarted since. A deploy ends every draft's facet, which is nobody's doing, however many a day has: free, but
 * for the Dynamic Worker it starts where the runtime's text is another (GuestAccount.build).
 */
export function guestExit(a: GuestAccount, was: GuestFacet | undefined, overran: number | undefined, version: string | undefined): Exit | undefined {
  if (overran !== undefined) return { kind: "large", rows: Math.max(0, overran - (was?.billed ?? 0)) };
  if (!was) return;
  if (was.gone === "cut") return { kind: "large" };
  const restarted = was.isolate !== isolate();
  if (restarted) {
    if (version && was.version && was.version !== version) return { kind: "restarted", deploy: true };
    a.restarted = (a.restarted ?? 0) + 1;
    if (a.restarted <= GUEST_COST.losses) return { kind: "restarted", deploy: false };
  }
  if (Date.now() - was.at < GUEST_YOUNG_MS) return { kind: "large" };
  if (restarted || guestUnheard(was)) return { kind: "unreported" };
}
