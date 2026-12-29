// Heavy work one at a time, across every repository this isolate runs. A Worker has 128 MB, and one isolate runs many
// LiveWorkers: indexing a push's pack holds objects of up to 16 MB and what it makes of them (shared/pack.ts; the pack
// itself is stored as it came, intake.ts), so a few at once, to one repository or to several, pass it. So that work
// waits its turn at this module's gate (every repository in the isolate shares it); a request that would wait too long, or
// behind too many, is answered at once that the server is busy, to try again, instead of piling up.
//
// The gate is held only while there's work, never while waiting on a client: a push's body is read before it takes
// its turn (within HEAVY.bodyMs, never HEAVY.idleMs without a byte, and past its first HEAVY.graceMs at HEAVY.minRate
// on average), in one of a few places for pushes in hand (Slots: their packs go into storage meanwhile). One person
// has one push in hand at a time (the rest of theirs wait for it), and only a few of anyone's requests wait at once, so
// one person's slow pushes fill neither the places nor the queue for everyone else. An answer made as it's sent (a
// clone's pack) is planned in a turn, then sent from one of a few places for answers (`sending`), outside any turn, so
// a client that reads slowly holds up no one; it must be read as a push's body must come (HEAVY.minRate past
// HEAVY.graceMs), and within HEAVY.streamMs in all. A fetch's negotiation is a few KB and is read before any turn; one
// far past that needs one of a few places (`negotiations`) to be read on.
//
// Nothing here relies on its holder letting go: a request whose LiveWorker is aborted (its file deleted, or restarted
// near its subrequest cap) never runs another line, its `finally` included. So each turn and each place is a lease,
// over once it runs out, and a waiter that stopped looking again is passed over.
//
// A waiter looks again every POLL_MS, from a timer of its own request, rather than being woken by the request before
// it: so its work goes on in its own request (and its own LiveWorker's), never from another's code.
import { perSecond } from "./body";

export const HEAVY = {
  /** How long a request may wait its turn (or a place), how many may wait at once, and how many of them one person's. */
  waitMs: 30_000,
  queue: 16,
  queuePerUser: 4,
  /** A turn's lease: work takes seconds (a request has 5 s of CPU), so one held longer was never let go. */
  leaseMs: 30_000,
  /** Pushes in hand at once (their bodies arriving, waiting their turn or taken in), and one person's. */
  pushes: 3,
  pushesPerUser: 1,
  /**
   * How long a push's body may take to arrive, and how long it may go without a byte: as long as a clone's answer may
   * take to be sent (`streamMs`), so a push of GIT_PUSH_MAX (body.ts) comes at under 1 Mbit/s.
   */
  bodyMs: 20 * 60_000,
  idleMs: 10_000,
  /**
   * Past its first `graceMs`, a push's body must come, and an answer sent as it's made be read, at `minRate` bytes a
   * second on average: each byte moved puts its deadline 1/minRate s later. Places are counted, not bytes, so without
   * it a body trickled in a byte every few seconds held a place for all of `bodyMs`, and three people's held every
   * push place. Now one that moves nothing loses its place at `graceMs`, one at half the rate at twice that, and
   * holding a place for `bodyMs` takes some 75 MB. 64 KB/s is 0.5 Mbit/s, half of a poor 1 Mbit/s uplink; a pause,
   * while git packs a large file, is paid for by what came before it.
   */
  minRate: 64 * 1024,
  graceMs: 10_000,
  /**
   * Answers sent as they're made at once, one person's, how long one may go unread before it's cut off, and how long
   * one may take in all: what a clone of assistant-ui holds (312 MB of packs, 380,000 objects) at about 2 Mbit/s.
   */
  streams: 4,
  streamsPerUser: 2,
  streamIdleMs: 30_000,
  streamMs: 20 * 60_000,
  /**
   * A fetch's negotiation past `negotiationSmall` bytes (git's are a few KB a round; it may be up to 8 MB) is held in one
   * of `negotiations` places, `negotiationsPerUser` a person's; without one it's refused busy at once. A negotiation
   * may take `negotiationMs` to arrive, so two people sending slowly hold the places for that long at most.
   */
  negotiationSmall: 64 * 1024,
  negotiations: 2,
  negotiationsPerUser: 1,
  negotiationMs: 10_000,
};

/** A place held: gives it back; `renew(ms)` starts its lease again, `ms` long (or as long as its places' leases are). */
export type Place = (() => void) & { renew(ms?: number): void };

const POLL_MS = 25;
/** A waiter not seen looking again for this long has stopped (a request's CPU can hold every other off for 5 s). */
const STALE_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Lease {
  user: string;
  until: number;
}

class Gate {
  #hold?: Lease;
  /** Who's waiting, first come first, and when each last looked. */
  #queue: { user: string; seen: number }[] = [];

  #held(): Lease | undefined {
    if (this.#hold && Date.now() > this.#hold.until) this.#hold = undefined;
    return this.#hold;
  }

  /** Waiters at the front who stopped looking, passed over. */
  #prune(now: number) {
    while (this.#queue.length && now - this.#queue[0].seen > STALE_MS) this.#queue.shift();
  }

  /**
   * A turn, once it's `user`'s: a function that lets it go (once; again, or past its lease, does nothing). Undefined
   * if it doesn't come within `waitMs`, or `queue` others wait already, or `queuePerUser` of `user`'s requests do.
   */
  async enter(user: string): Promise<(() => void) | undefined> {
    this.#prune(Date.now());
    if (!this.#held() && !this.#queue.length) return this.#take(user);
    if (this.#queue.length >= HEAVY.queue || this.#queue.filter((w) => w.user === user).length >= HEAVY.queuePerUser) return undefined;
    const me = { user, seen: Date.now() };
    this.#queue.push(me);
    const until = me.seen + HEAVY.waitMs;
    for (;;) {
      await sleep(POLL_MS);
      const now = (me.seen = Date.now());
      this.#prune(now);
      if (this.#queue[0] === me && !this.#held()) {
        this.#queue.shift();
        return this.#take(user);
      }
      if (now >= until) {
        const at = this.#queue.indexOf(me);
        if (at >= 0) this.#queue.splice(at, 1);
        return undefined;
      }
    }
  }

  #take(user: string): () => void {
    const hold = { user, until: Date.now() + HEAVY.leaseMs };
    this.#hold = hold;
    return () => {
      if (this.#hold === hold) this.#hold = undefined;
    };
  }
}

/**
 * Places for work in hand: at most `most` at once and `perUser` of one person's, each a lease of `leaseMs`. One who
 * can't have one yet waits up to `waitMs` (at most `waitingPerUser` of one person's requests at a time); a place
 * goes to whoever may have it first, so one person's waiting requests never hold up another's.
 */
class Slots {
  #held = new Set<Lease>();
  /** Who's waiting, and when each last looked (one that stopped is no longer counted). */
  #waiting = new Set<{ user: string; seen: number }>();

  constructor(private limits: { most: number; perUser: number; leaseMs: number; waitMs: number; waitingPerUser: number }) {}

  #prune() {
    const now = Date.now();
    for (const l of this.#held) if (now > l.until) this.#held.delete(l);
    for (const w of this.#waiting) if (now - w.seen > STALE_MS) this.#waiting.delete(w);
  }

  /** A place for `user` now, if one may be had. */
  #grab(user: string): Place | undefined {
    this.#prune();
    const { most, perUser, leaseMs } = this.limits;
    if (this.#held.size >= most || [...this.#held].filter((l) => l.user === user).length >= perUser) return undefined;
    const lease = { user, until: Date.now() + leaseMs };
    this.#held.add(lease);
    return Object.assign(() => void this.#held.delete(lease), { renew: (ms = leaseMs) => void (lease.until = Date.now() + ms) });
  }

  /** A place for `user` now, without waiting for one; undefined if there's none. */
  now(user: string): Place | undefined {
    return this.#grab(user);
  }

  /** A place for `user`, a function that gives it back (and renews its lease); undefined if none comes in time. */
  async take(user: string): Promise<Place | undefined> {
    const now = this.#grab(user);
    if (now) return now;
    const { waitMs, waitingPerUser } = this.limits;
    if ([...this.#waiting].filter((w) => w.user === user).length >= waitingPerUser) return undefined;
    const me = { user, seen: Date.now() };
    this.#waiting.add(me);
    try {
      for (const until = me.seen + waitMs; (me.seen = Date.now()) < until; ) {
        await sleep(POLL_MS);
        me.seen = Date.now();
        const got = this.#grab(user);
        if (got) return got;
      }
      return undefined;
    } finally {
      this.#waiting.delete(me);
    }
  }
}

/** The isolate's gate for heavy work. */
const heavy = new Gate();

/**
 * The isolate's places for pushes in hand. Each lasts as long as what's left of its push may: as each part of its body
 * is waited for, it's renewed to the most that wait may last (body.ts, Deadline.onWait), then its wait for a turn and
 * its turn. So one whose LiveWorker is aborted as its body comes (its file deleted) is free again within
 * HEAVY.idleMs + waitMs + leaseMs (70 s) of its last byte, sooner as it falls behind HEAVY.minRate, where it was held
 * HEAVY.bodyMs + waitMs + leaseMs (21 minutes) from when it was taken; and never later than that.
 */
export const pushes = new Slots({
  most: HEAVY.pushes,
  perUser: HEAVY.pushesPerUser,
  leaseMs: HEAVY.idleMs + HEAVY.waitMs + HEAVY.leaseMs,
  waitMs: HEAVY.waitMs,
  waitingPerUser: HEAVY.queuePerUser,
});

/**
 * The isolate's places for answers being sent as they're made (a clone's pack): each holds what was planned for it
 * (some 30 bytes an object, fetch.ts) and a few parts, and its lease is renewed each time its client reads, so long as
 * it's read at HEAVY.minRate and within HEAVY.streamMs (sentAsMade).
 */
const sending = new Slots({
  most: HEAVY.streams,
  perUser: HEAVY.streamsPerUser,
  leaseMs: HEAVY.streamIdleMs,
  waitMs: HEAVY.waitMs,
  waitingPerUser: HEAVY.queuePerUser,
});

/**
 * The isolate's places for fetches' negotiations past HEAVY.negotiationSmall bytes, taken as the body passes it (never
 * waited for), and held until the answer is planned: so they hold at most a few times 8 MB at once.
 */
export const negotiations = new Slots({
  most: HEAVY.negotiations,
  perUser: HEAVY.negotiationsPerUser,
  leaseMs: HEAVY.negotiationMs + 2 * HEAVY.waitMs + HEAVY.leaseMs,
  waitMs: 0,
  waitingPerUser: 0,
});

/** What a request that didn't get its turn is told. */
export const BUSY = "Forge is busy with another push or clone here: try again in a moment.";

/** No turn came in time. */
export class NoTurn extends Error {
  constructor() {
    super(BUSY);
  }
}

/** `fn` in `user`'s turn at the gate; NoTurn if none comes in time. */
export async function inTurn<T>(user: string, fn: () => Promise<T>): Promise<T> {
  const release = await heavy.enter(user);
  if (!release) throw new NoTurn();
  try {
    return await fn();
  } finally {
    release();
  }
}

export const busy = () => Response.json({ error: "busy", message: BUSY }, { status: 503, headers: { "cache-control": "no-store", "retry-after": "5" } });

/** `user`'s `work` in its turn at the isolate's gate for heavy work; `refused` if its turn doesn't come. */
export async function heavily(user: string, work: () => Promise<Response>, refused: () => Response | Promise<Response> = busy): Promise<Response> {
  const release = await heavy.enter(user);
  if (!release) return refused();
  try {
    return await work();
  } finally {
    release();
  }
}

/**
 * `user`'s answer made as it's sent (a clone's pack, a bundle): what's planned is worked out in its turn at the gate,
 * the rest in one of the isolate's places for answers being sent (`sending`), never in a turn, so a client
 * that reads slowly holds up no one. The place is a lease each read renews: an answer not read for
 * HEAVY.streamIdleMs (or whose LiveWorker was aborted), read slower than HEAVY.minRate past its first HEAVY.graceMs,
 * or not read whole within HEAVY.streamMs, is cut off and its place freed. `refused` if there's no place or turn.
 */
export async function sentAsMade(user: string, work: () => Promise<Response>, refused: () => Response | Promise<Response> = busy): Promise<Response> {
  const place = await sending.take(user);
  if (!place) return refused();
  let res: Response;
  try {
    res = await heavily(user, work, refused);
  } catch (e) {
    place();
    throw e;
  }
  if (!res.body) {
    place();
    return res;
  }
  const reader = res.body.getReader();
  let out: ReadableStreamDefaultController<Uint8Array> | undefined;
  let finished = false;
  let cut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = Date.now();
  /** Bytes the client has read: each puts its deadline 1/HEAVY.minRate s later. */
  let sent = 0;
  const done = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    place();
  };
  const cutOff = (why: string) => {
    if (finished) return;
    done();
    cut = true;
    out?.error(new Error(why));
    reader.cancel("too slow").catch(() => {});
  };
  /**
   * The client read: its place renewed, and it has HEAVY.streamIdleMs to read again, or less if it falls behind
   * HEAVY.minRate or HEAVY.streamMs before that; false if it's past either now (and cut off).
   */
  const read = () => {
    place.renew();
    clearTimeout(timer);
    const total = start + HEAVY.streamMs;
    const rated = start + HEAVY.graceMs + (sent * 1000) / HEAVY.minRate;
    const left = Math.min(total, rated) - Date.now();
    const why =
      left > HEAVY.streamIdleMs
        ? "This answer wasn't read for too long."
        : rated < total
          ? `This answer was read slower than ${perSecond(HEAVY.minRate)}.`
          : `This answer took more than ${HEAVY.streamMs / 1000} s to send.`;
    if (left <= 0) return (cutOff(why), false);
    timer = setTimeout(() => cutOff(why), Math.min(left, HEAVY.streamIdleMs));
    return true;
  };
  read();
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        out = controller;
      },
      async pull(controller) {
        if (!read()) return;
        try {
          const { done: end, value } = await reader.read();
          // Cut off while it was made: the stream has failed already.
          if (cut) return;
          if (end) {
            done();
            controller.close();
          } else {
            sent += value.byteLength;
            controller.enqueue(value);
          }
        } catch (e) {
          if (cut) return;
          done();
          controller.error(e);
        }
      },
      cancel(reason) {
        done();
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: res.status, headers: res.headers });
}
