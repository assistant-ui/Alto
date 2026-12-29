// Movement between two places, for what someone else moves: a drag comes some 30 times a second and an agent's change
// once, and the page draws every frame. Something set to go somewhere goes there from where it is drawn now, evenly,
// and is then exactly there. It is behind by about one update and no more: nothing is guessed ahead, so nothing
// overshoots or comes back. Stage (stage.tsx) moves the board's items and the others' cursors with it.

/** A place on the board: a point, or a box with its turn and the size of its words. */
export type Place = { x: number; y: number; w?: number; h?: number; rot?: number; size?: number };

const PARTS = ["x", "y", "w", "h", "rot", "size"] as const;
export const samePlace = (a: Place, b: Place) => PARTS.every((k) => (a[k] ?? 0) === (b[k] ?? 0));

export class Glide {
  #moves = new Map<string, { from: Place; to: Place; at: number; ms: number }>();

  /** Whether anything is on its way at `now`. What has arrived is let go. */
  moving(now: number): boolean {
    for (const [key, m] of this.#moves) if (now >= m.at + m.ms) this.#moves.delete(key);
    return this.#moves.size > 0;
  }

  /** Sends `key` from where it is, `from` when it is at rest, to `to` in `ms`; 0 puts it there at once. */
  go(key: string, from: Place, to: Place, now: number, ms: number) {
    const start = this.at(key, now) ?? from;
    if (ms <= 0 || samePlace(start, to)) this.#moves.delete(key);
    else this.#moves.set(key, { from: start, to, at: now, ms });
  }

  /** Where `key` is at `now`, while it is on its way. */
  at(key: string, now: number): Place | undefined {
    const m = this.#moves.get(key);
    if (!m) return undefined;
    const t = Math.min(1, Math.max(0, (now - m.at) / m.ms));
    if (t === 1) return m.to;
    const place: Place = { ...m.to };
    for (const k of PARTS) {
      const from = m.from[k];
      const to = m.to[k];
      if (from === undefined || to === undefined) continue;
      // A turn goes the short way round.
      const by = k === "rot" ? ((((to - from) % 360) + 540) % 360) - 180 : to - from;
      place[k] = from + by * t;
    }
    return place;
  }
}

/**
 * How long a page waits between what it says of its person (board.tsx): about 30 times a second, and less often the more
 * `others` hear it or the more items they have in hand (ms). What `Pace` takes for a pause is told from the same number.
 */
export const sendEvery = (others: number, inHand: number) => Math.max(33, 4 * others, 2 * inHand);

/** The time between one person's updates, as they come: how long the way to each new place takes. */
export class Pace {
  #last = -Infinity;
  /** The last few gaps: the longest of them is the time to give, so one that comes a moment late finds the last still under way. */
  #gaps: number[] = [];
  /** One came at `now` from someone who sends `every` so often (sendEvery): how long its way takes. */
  beat(now: number, every: number): number {
    const gap = now - this.#last;
    this.#last = now;
    // Longer than a late one, it is a pause and not the pace: the first after it goes as those before it did.
    if (gap < 2 * every + 60) this.#gaps = [...this.#gaps.slice(-5), gap];
    return Math.max(every, ...this.#gaps) + 4;
  }
}
