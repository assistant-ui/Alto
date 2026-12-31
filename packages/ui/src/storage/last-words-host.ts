// A page sends its writes one at a time, each over what the one before it left. As it goes there is no time for an answer:
// what was typed since goes right behind the write on its way (alto-ui/on-page-away behind), and names it (`after`), as the
// page can't know yet what that one leaves. The file takes it where it is still as that write left it. In memory: the two
// come one right after the other.

/** Of how many writes it is known what they left. */
const WRITES = 100;

export class LastWrites<V> {
  readonly #left = new Map<string, V>();

  /** Write `n` of `page` left the thing at the revision `now`. */
  left(page: unknown, n: unknown, now: V): void {
    this.#left.set(`${page} ${n}`, now);
    if (this.#left.size > WRITES) this.#left.delete(this.#left.keys().next().value!);
  }

  /** Whether the thing, at `now`, is as write `after` of `page` left it. */
  isBehind(page: unknown, after: unknown, now: V): boolean {
    return typeof page === "string" && Number.isSafeInteger(after) && this.#left.get(`${page} ${after}`) === now;
  }
}
