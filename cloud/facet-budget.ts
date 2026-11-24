// A LiveWorker facet's subrequest budget, kept by its supervisor (worker.ts, AppRunner).
//
// A Durable Object serves all its concurrent requests from one I/O context, and the runtime charges a
// subrequest to a request of the facet that is still open. A live client's stream (an SSE response that stays
// open as long as its page does) is charged every call the facet makes while it is open, whichever request or
// schedule made it. Once that reaches the facet's cap, every call the facet makes fails with "Too many
// subrequests by single Worker invocation" until the stream ends. Seen on Board in the cloud: exactly 50 calls
// (the old cap) after a page opened its stream, every schedule and most requests failed until the LiveWorker went idle.
//
// So the facet gets the platform's usual cap, and the supervisor counts what the facet calls through env.appos
// (every call of that kind is one subrequest) and restarts the facet before the count reaches the cap. A restart
// ends the facet's open streams, which is what clears their charge; clients reconnect, as after an upgrade.
// Calls the supervisor can't count (fetch through the network gateway) are covered by the other trigger: the
// first call that fails on the cap restarts the facet, so it fails once instead of until the LiveWorker is idle.

export const FACET_BUDGET = {
  /** The facet's cap (Worker Loader limits.subRequests): the Workers Paid default. */
  subRequests: 10_000,
  /** Restart once this many env.appos calls were made, at a moment no call into the facet is running. */
  restartAt: 9_000,
} as const;

/** The runtime's error for a subrequest over the cap. */
export function isSubrequestLimit(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return message.includes("Too many subrequests");
}

export class FacetBudget {
  #calls = 0;
  #exhausted = false;
  #facet = 0;
  readonly #restartAt: number;

  constructor(restartAt: number = FACET_BUDGET.restartAt) {
    this.#restartAt = restartAt;
  }

  /** Which facet is running: a call into the facet notes it when it starts, for failed(). */
  get facet(): number {
    return this.#facet;
  }

  /** The facet called env.appos once. */
  charge(): void {
    this.#calls++;
  }

  /**
   * A call into facet `facet` failed with `e`. True when it failed on the cap, on the facet still running (a call
   * that started on a facet since restarted says nothing about the new one).
   */
  failed(e: unknown, facet: number): boolean {
    if (facet !== this.#facet || !isSubrequestLimit(e)) return false;
    this.#exhausted = true;
    return true;
  }

  /**
   * Whether to restart the facet before the next call into it. `busy`: calls into the facet now running. A facet
   * over the cap restarts at once (its calls fail anyway); one near it waits for a moment nothing runs in it.
   */
  restartDue(busy: number): boolean {
    if (this.#exhausted) return true;
    return this.#calls >= this.#restartAt && busy === 0;
  }

  /** A new facet started: nothing is charged to it yet. */
  reset(): void {
    this.#calls = 0;
    this.#exhausted = false;
    this.#facet++;
  }

  get calls(): number {
    return this.#calls;
  }
}
