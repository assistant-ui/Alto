// Heavy work one at a time, across every repository this isolate runs. A Worker has 128 MB, and one isolate runs many
// LiveWorkers: each push's pack is held about four times over while it is taken in (backend/body.ts, GIT_PUSH_MAX),
// a clone's pack is made whole, so about three at once, to one repository or to several, pass it. So that work waits
// its turn here (the gate is this module's, so every repository in the isolate shares it), before a push's body is
// read; a request that would wait too long, or behind too many, is answered at once that the server is busy, to try
// again, instead of piling up.
//
// A waiter looks again every POLL_MS, from a timer of its own request, rather than being woken by the request before
// it: so its work goes on in its own request (and its own LiveWorker's), never from another's code.

/**
 * How long a request may wait its turn, how many may wait at once, and how long an answer sent as it's made may hold
 * it (a clone of the most a repository may hold, 256 MB, at 3 MB/s).
 */
export const HEAVY = { waitMs: 30_000, queue: 8, holdMs: 120_000 };

const POLL_MS = 25;

export class Gate {
  #held = false;
  /** Tickets waiting, first come first. */
  #queue: number[] = [];
  #tickets = 0;

  constructor(private limits: { waitMs: number; queue: number }) {}

  /** Whether something holds it now. */
  get busy(): boolean {
    return this.#held;
  }

  /**
   * The gate, once it's this caller's turn: a function that lets it go (once; again does nothing). Undefined if its turn
   * doesn't come within `waitMs`, or `queue` others are waiting already.
   */
  async enter(): Promise<(() => void) | undefined> {
    if (!this.#held && !this.#queue.length) return this.#take();
    if (this.#queue.length >= this.limits.queue) return undefined;
    const ticket = this.#tickets++;
    this.#queue.push(ticket);
    const until = Date.now() + this.limits.waitMs;
    for (;;) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      if (!this.#held && this.#queue[0] === ticket) {
        this.#queue.shift();
        return this.#take();
      }
      if (Date.now() >= until) {
        this.#queue.splice(this.#queue.indexOf(ticket), 1);
        return undefined;
      }
    }
  }

  #take(): () => void {
    this.#held = true;
    let open = true;
    return () => {
      if (open) this.#held = open = false;
    };
  }
}

/** The isolate's gate for heavy work. */
export const heavy = new Gate(HEAVY);

/** What a request that didn't get its turn is told. */
export const BUSY = "CodeStorage is busy with another push or clone here: try again in a moment.";
