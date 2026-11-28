// Heavy work one at a time, across every repository this isolate runs. A Worker has 128 MB, and one isolate runs many
// LiveWorkers: each push's pack is held whole while it is taken in (backend/body.ts, GIT_PUSH_MAX), with what indexing
// it makes, so a few at once, to one repository or to several, pass it. So that work waits
// its turn at this module's gate (every repository in the isolate shares it); a request that would wait too long, or
// behind too many, is answered at once that the server is busy, to try again, instead of piling up.
//
// The gate is held only while there's work, never while waiting on a client: a push's body is read before it takes
// its turn (within HEAVY.bodyMs, never HEAVY.idleMs without a byte, and past its first HEAVY.graceMs at HEAVY.minRate
// on average), in one of a few places for pushes in hand (Slots: their bodies are what's held meanwhile). One person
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
   * Of those, pushes past GIT_PUSH_SMALL (backend/body.ts) at once: one, taken as its body passes it (never waited
   * for), and held until it's taken in; without it, a push that large is refused busy. Once it's taken, the rest of the
   * body must come within `largeBodyMs` (12 MB more in 30 s is 400 KB/s), so a slow sender holds it briefly.
   */
  largePushes: 1,
  largeBodyMs: 30_000,
  /** How long a push's body may take to arrive, and how long it may go without a byte. */
  bodyMs: 120_000,
  idleMs: 10_000,
  /**
   * Past its first `graceMs`, a push's body must come, and an answer sent as it's made be read, at `minRate` bytes a
   * second on average: each byte moved puts its deadline 1/minRate s later. Places are counted, not bytes, so without
   * it a body trickled in a byte every few seconds held a place for all of `bodyMs`, and three people's held every
   * push place. Now one that moves nothing loses its place at `graceMs`, one at half the rate at twice that, and
   * holding a place for `bodyMs` takes some 7 MB. 64 KB/s is 0.5 Mbit/s, half of a poor 1 Mbit/s uplink (a 12 MB push
   * needs 100 KB/s to come within `bodyMs` already); a pause, while git packs a large file, is paid for by what came
   * before it.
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

/** The clock and the wait the gate uses: the runtime's, or a test's. */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}
const runtime: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

interface Lease {
  user: string;
  until: number;
}

export class Gate {
  #hold?: Lease;
  /** Who's waiting, first come first, and when each last looked. */
  #queue: { user: string; seen: number }[] = [];

  constructor(
    private limits: typeof HEAVY,
    private clock: Clock = runtime,
  ) {}

  /** Whether a turn is held now (a lease run out isn't). */
  get busy(): boolean {
    return this.#held() !== undefined;
  }

  #held(): Lease | undefined {
    if (this.#hold && this.clock.now() > this.#hold.until) this.#hold = undefined;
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
    this.#prune(this.clock.now());
    if (!this.#held() && !this.#queue.length) return this.#take(user);
    if (this.#queue.length >= this.limits.queue || this.#queue.filter((w) => w.user === user).length >= this.limits.queuePerUser) return undefined;
    const me = { user, seen: this.clock.now() };
    this.#queue.push(me);
    const until = me.seen + this.limits.waitMs;
    for (;;) {
      await this.clock.sleep(POLL_MS);
      const now = (me.seen = this.clock.now());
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
    const hold = { user, until: this.clock.now() + this.limits.leaseMs };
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
export class Slots {
  #held = new Set<Lease>();
  /** Who's waiting, and when each last looked (one that stopped is no longer counted). */
  #waiting = new Set<{ user: string; seen: number }>();

  constructor(
    private limits: () => { most: number; perUser: number; leaseMs: number; waitMs: number; waitingPerUser: number },
    private clock: Clock = runtime,
  ) {}

  /** How many are held now. */
  get size(): number {
    this.#prune();
    return this.#held.size;
  }

  #prune() {
    const now = this.clock.now();
    for (const l of this.#held) if (now > l.until) this.#held.delete(l);
    for (const w of this.#waiting) if (now - w.seen > STALE_MS) this.#waiting.delete(w);
  }

  /** A place for `user` now, if one may be had. */
  #grab(user: string): Place | undefined {
    this.#prune();
    const { most, perUser, leaseMs } = this.limits();
    if (this.#held.size >= most || [...this.#held].filter((l) => l.user === user).length >= perUser) return undefined;
    const lease = { user, until: this.clock.now() + leaseMs };
    this.#held.add(lease);
    return Object.assign(() => void this.#held.delete(lease), { renew: (ms = this.limits().leaseMs) => void (lease.until = this.clock.now() + ms) });
  }

  /** A place for `user` now, without waiting for one; undefined if there's none. */
  now(user: string): Place | undefined {
    return this.#grab(user);
  }

  /** A place for `user`, a function that gives it back (and renews its lease); undefined if none comes in time. */
  async take(user: string): Promise<Place | undefined> {
    const now = this.#grab(user);
    if (now) return now;
    const { waitMs, waitingPerUser } = this.limits();
    if ([...this.#waiting].filter((w) => w.user === user).length >= waitingPerUser) return undefined;
    const me = { user, seen: this.clock.now() };
    this.#waiting.add(me);
    try {
      for (const until = me.seen + waitMs; (me.seen = this.clock.now()) < until; ) {
        await this.clock.sleep(POLL_MS);
        me.seen = this.clock.now();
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
export const heavy = new Gate(HEAVY);

/**
 * The isolate's places for pushes in hand. Each lasts as long as what's left of its push may: as each part of its body
 * is waited for, it's renewed to the most that wait may last (index.ts, Deadline.onWait), then its wait for a turn and
 * its turn. So one whose LiveWorker is aborted as its body comes (its file deleted) is free again within
 * HEAVY.idleMs + waitMs + leaseMs (70 s) of its last byte, sooner as it falls behind HEAVY.minRate, where it was held
 * HEAVY.bodyMs + waitMs + leaseMs (3 minutes) from when it was taken; and never later than that.
 */
export const pushes = new Slots(() => ({
  most: HEAVY.pushes,
  perUser: HEAVY.pushesPerUser,
  leaseMs: HEAVY.idleMs + HEAVY.waitMs + HEAVY.leaseMs,
  waitMs: HEAVY.waitMs,
  waitingPerUser: HEAVY.queuePerUser,
}));

/** The isolate's place for a push past GIT_PUSH_SMALL (body.ts), held from when its body passes it until it's taken in. */
export const largePushes = new Slots(() => ({
  most: HEAVY.largePushes,
  perUser: HEAVY.largePushes,
  leaseMs: HEAVY.largeBodyMs + HEAVY.waitMs + HEAVY.leaseMs,
  waitMs: 0,
  waitingPerUser: 0,
}));

/**
 * The isolate's places for answers being sent as they're made (a clone's pack): each holds what was planned for it
 * (some 30 bytes an object, fetch.ts) and a few parts, and its lease is renewed each time its client reads, so long as
 * it's read at HEAVY.minRate and within HEAVY.streamMs (index.ts, sentAsMade).
 */
export const sending = new Slots(() => ({
  most: HEAVY.streams,
  perUser: HEAVY.streamsPerUser,
  leaseMs: HEAVY.streamIdleMs,
  waitMs: HEAVY.waitMs,
  waitingPerUser: HEAVY.queuePerUser,
}));

/**
 * The isolate's places for fetches' negotiations past HEAVY.negotiationSmall bytes, taken as the body passes it (never
 * waited for), and held until the answer is planned: so they hold at most a few times 8 MB at once.
 */
export const negotiations = new Slots(() => ({
  most: HEAVY.negotiations,
  perUser: HEAVY.negotiationsPerUser,
  leaseMs: HEAVY.negotiationMs + 2 * HEAVY.waitMs + HEAVY.leaseMs,
  waitMs: 0,
  waitingPerUser: 0,
}));

/** What a request that didn't get its turn is told. */
export const BUSY = "CodeStorage is busy with another push or clone here: try again in a moment.";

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
