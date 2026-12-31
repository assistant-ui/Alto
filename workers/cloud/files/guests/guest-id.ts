// People without an account: who they are, and what they may have. A guest is an owner like any other, with an id that
// says so (guest_…), known only by the cookie the dashboard Worker keeps for their browser. They have draft files of two
// apps and nothing else: no handle, no file tree, no Home, no sharing (guest.ts keeps the drafts and deletes them).
// No platform imports: the dashboard Worker reads this too.
import { TokenError, signPlatformJwt, verifyPlatformJwt, type SigningKey, type VerifyingKey } from "../../identity/auth/token";
import { randomId } from "../../b64";
import type { InstanceTarget } from "../../routing";

const MB = 1024 * 1024;

/** What people without an account may have, and what they may cost us. */
export const GUEST = {
  /** Drafts one guest has at once. */
  drafts: 3,
  /** The pages one draft has connected at once, sockets and streams: a person's tabs and devices. One more is told to wait (DRAFT_ANSWER.pages). */
  pages: 8,
  /** Their drafts together. */
  bytes: 5 * MB,
  /** A draft may always grow to this, whatever the others hold: opening one writes a little. */
  floorBytes: 256 * 1024,
  /** A draft nobody opened for this long is deleted. */
  keepMs: 24 * 3600_000,
  /** How long a page left open counts as opening it, from when the draft was last changed: a forgotten tab keeps none for good. */
  tabMs: 7 * 24 * 3600_000,
  /** How long the cookie lasts, from the last time a draft of theirs was opened. */
  cookieS: 48 * 3600,
  /** New drafts from one address (ip: IPv4, or an IPv6 /64), and from an IPv6 /48, which one person may hold whole: a class or an office of 100 behind it each make one. What they cost has a limit of its own (GUEST_COST.share). */
  perAddress: { hour: 120, day: 150 },
  perBlock: { hour: 120, day: 150 },
  /** Guests' drafts there may be in all, and from how many on we hear of it. */
  live: 1000,
  alarmAt: 600,
  /** From then on one network has this many at most: whoever means to take every place needs hundreds. */
  perNetworkTight: 10,
  /** So many new ones within an hour, and we hear of it. */
  hourAlarm: 300,
} as const;

/**
 * What guests' drafts may cost us in a day (UTC), all together: under $10, held by the code. In millionths of a dollar, by
 * Cloudflare's prices, read on Dec 27, 2026, a little too high rather than too low:
 *   developers.cloudflare.com/durable-objects/platform/pricing   requests $0.15 a million, 20 WebSocket messages as one;
 *     awake $12.50 a million GB-s, at 128 MB; rows written $1 a million, each index's too; rows read $0.001 a million; kept
 *     $0.20 a GB-month
 *   developers.cloudflare.com/workers/platform/pricing           requests $0.30 a million, CPU $0.02 a million ms
 *   developers.cloudflare.com/dynamic-workers/pricing            $0.002 for each started in a day
 * Not in it, as next to nothing: rows read, and what drafts keep (5 GB at most: $0.03 a day).
 *
 * An app's computing has a price for each message and request (`messageMs` and the rest), and what a clock sees is added:
 * a socket's events where they run (platform.ts #ran), and a request from its call to its answer
 * (app-runner.ts #guestTimed), where waiting counts as computing. Afterwards Cloudflare says what it was (Tail), and if that is
 * more, the rest is paid then, and we hear of it. One that ended with nothing said costs what it held, or all the time
 * since it last said anything, if that is more (account.ts guestUnsaidCpu).
 *
 * A draft spends only what it was given: GuestCount gives, and counts it at once; a draft (app-runner.ts #guestSpend) holds
 * enough for the largest command on its board and asks for more in time; what it still has as it goes to rest it gives back.
 * At `day` nothing more is given: no draft is made, and one that has used up what it holds is only read, until the next day
 * or until others give enough back, for `read` more in all, and can be claimed always. A draft that had `draft` itself, or whose network had its share, stops the same
 * way, alone. So a day costs at worst `day`, and for each of GUEST.live drafts a `start` and a `read`: 6 + 1,000 x 0.003 = $9. Were our own app to fail
 * as it starts, the last such start before a draft closes isn't counted either (account.ts GUEST_READ_MOST): $1 more.
 * And what a draft computed over its price is paid only once it is 5 s, or 60 s for one that lost its app midway (account.ts
 * GUEST_LOST_SLACK_MS): $1 more for 1,000 drafts. These are the amounts for the first days.
 */
export const GUEST_COST = {
  day: 6_000_000,
  alarmAt: 0.6,
  /** Of one network (an IPv4 address, or an IPv6 /48): 10 %. Ten busy minutes are some 8,000: 75 people can draw that long. */
  share: 600_000,
  /** Of that, what one may have from when `tight` of the day is spent, 5 %: a class of 30 for ten minutes, also one that had begun. Spending it all takes ten networks. */
  tight: 0.5,
  shareTight: 300_000,
  draft: 100_000,
  read: 1_000,
  /** Given at a time, over what a draft has to hold. */
  batch: 1_000,
  /** What a draft holds: this, and `perItem` for each thing on its board (a change of one is four rows and the page's own). */
  hold: 1_000,
  perItem: 4,
  /** What is left for a command on any board: a page puts 100 things on it at a time at most, some ten rows each. */
  command: 1_200,
  items: 3_000,
  /** What it holds once a command needed more all the same (things pasted on a board that had few), and then once more. */
  holdMore: 30_000,
  holdMost: 60_000,
  /** The draft's inner object ended with a page connected, and nothing says why: more than so many a day, and we hear of it. So many restarts with no deploy are nobody's to pay. */
  losses: 20,
  /** Making one, and deleting it: some 50 rows. */
  make: 100,
  /** A Dynamic Worker started: the first use of a draft on a day, and each other build its code is loaded under that day (the app's, or the runtime's with a deploy). Paid before it is loaded. */
  start: 2_000,
  /** So many of them a draft may have in a day, then it is closed: a page takes a new one only as it loads again or a deploy cuts it off. */
  starts: 20,
  /**
   * A second awake: 128 MB at $12.50 per million GB-s, twice, for the runner and the app inside it, which are billed each for
   * itself. While a page is only open the runner sleeps, and it is half of this (measured Dec 28, 2026). Counted in full
   * until an hour of drawing is held against Cloudflare's numbers.
   */
  second: 3.2,
  /** A row written, as Cloudflare counts them (its cursor says so), and its part of the platform's own. */
  row: 1.1,
  /** A request: two Workers' and up to four objects' ($1.20 a million), 90 ms of CPU, and the row that keeps this account. */
  request: 4,
  /** A WebSocket message: a twentieth of an object's request. Its computing is `messageMs` and the rest below. */
  message: 0.01,
  /** A ms of computing. A request has `requestMs` in it. */
  cpu: 0.02,
  requestMs: 90,
  /**
   * What a WebSocket message is taken to compute: this, `thingsMs` for each 1,000 things on the board, `kbMs` for each KB
   * of cursors, or `writesKbMs` of any other, which may write, and `rowMs` for each row; a request, over what it has in it, the last two. Paid by the message, as no
   * clock can say: Cloudflare's stands still while code runs. Twice what cursors, changes and notes took on Dec 31, 2026 by
   * Cloudflare's own count, on boards of 20 to 2,000 things. A message that writes may be a text that two people
   * changed, compared letter by letter: 17 ms a KB at worst. If a draft computes more than all this, we hear of it
   * (app-runner.ts platformGuestSeen).
   */
  messageMs: 2.5,
  thingsMs: 1.5,
  kbMs: 1.2,
  writesKbMs: 20,
  rowMs: 1.3,
} as const;

/** An open draft's time awake is paid for so far ahead, again and again (app-runner.ts #guestPays). */
export const GUEST_SLICE_MS = 5 * 60_000;
/** One that may only be read, or not even that, asks again after this, when somebody comes: others give back what they don't use. */
export const GUEST_NO_MS = 5 * 60_000;
/** When the day is over that a draft or the whole ran out of (UTC). */
export const nextDay = (now = Date.now()): number => (Math.floor(now / 86_400_000) + 1) * 86_400_000;
/** `at` as a refused page is told to ask again: some seconds from now at least, whatever its clock says, and at midnight not all of them at once. */
export const askAgainAt = (at: number, now = Date.now()): number => Math.max(at >= nextDay(now) ? at + Math.random() * 30_000 : at, now + 5_000);

/** The apps a guest may have drafts of, each with the class of its files. By DID; an app that moves keeps its place (did-alias.ts). */
export const GUEST_APPS: readonly { did: string; className: string; title: string; home?: true }[] = [
  { did: "did:web:alto-os.com:apps:canvas", className: "Canvas", title: "Untitled" },
  { did: "did:web:alto-os.com:apps:stickies", className: "Stickies", title: "Stickies", home: true },
];

const PREFIX = "guest_";
/** Whether an account's id is a guest's. No sign-in of accounts' ever counts as one (shell-entry.ts #person). */
export const isGuest = (user: string): boolean => user.startsWith(PREFIX);
export const newGuest = (): string => PREFIX + randomId(16);

/** The cookie's value: a token of the platform key's, so checking it reads no object. "alto-" as every token of ours an app must never see (token.ts isPlatformJwt). */
const GUEST_TYPE = "alto-guest+jwt";
/** One older than this is replaced as its guest opens something. */
const RENEW_S = 3600;

export const guestCookie = async (key: SigningKey, guest: string): Promise<string> => (await signPlatformJwt(key, GUEST_TYPE, { iss: "alto-cloud", sub: guest }, GUEST.cookieS)).token;

/** The guest a cookie's value names, and whether it is due to be replaced; undefined for one that isn't good. */
export async function guestOf(value: string | null | undefined, key: VerifyingKey): Promise<{ guest: string; old: boolean } | undefined> {
  if (!value) return undefined;
  try {
    const c = await verifyPlatformJwt(value, [key], GUEST_TYPE, GUEST.cookieS);
    if (c.iss !== "alto-cloud" || typeof c.sub !== "string" || !isGuest(c.sub)) return undefined;
    return { guest: c.sub, old: Date.now() / 1000 - c.iat > RENEW_S };
  } catch (e) {
    if (e instanceof TokenError) return undefined;
    throw e;
  }
}

/** What of a file a guest's app token reaches: the app's own code, and what its page reads of the file. All else is for people with an account. */
export const guestMay = (target: InstanceTarget, method: string): boolean =>
  target.call === undefined || target.call === "_rpc" || (method === "GET" && (target.call === "_info" || target.call === "_profiles" || target.call === "_members"));
