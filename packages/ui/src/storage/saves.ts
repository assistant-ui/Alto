// The saves a page sent of one text and heard nothing of yet. A save can reach the file although its answer is lost, and
// what is typed on is then changed from that save's text, not from the one before it. The page names itself and numbers its
// saves, and the file says which one it took last (alto-ui/saves-host).
import { holds, stretch } from "../text/rebase";

/** A text, as what differs in it from another: from where to where of that one, and what stands there. */
type Apart = [from: number, to: number, put: string];
const apart = (text: string, other: string): Apart => {
  // A save that is tried again and again brings the same text.
  if (text === other) return [0, 0, ""];
  const { from, to, toB } = stretch(text, other);
  return [from, to, other.slice(from, toB)];
};
const joined = (text: string, [from, to, put]: Apart) => text.slice(0, from) + put + text.slice(to);

/** What a page typed that its file may not have, for the page after it (apps/shared/words-left.ts): `text`, the text it was changed `from`, and the saves of `page` that nobody answered. */
export type Left = { text: string; from: Apart; page: string; sent: [n: number, text: Apart][]; at: number };
/** The file remembers a page's saves for a week (saves-host). Later its 0 doesn't say that none came. */
const KNOWN_MS = 6 * 86_400_000;

/** What `left`'s text is changed from, as the file says `now`: `heard`, for a page that is gone. Its text itself: the file has it. */
export function changedFrom({ text, from, sent, at }: Left, now: string, took: number | undefined): string {
  const base = joined(text, from);
  const there = lastThere(sent.map(([n, one]) => ({ n, text: joined(text, one) })), base, now, took || (Date.now() - at < KNOWN_MS ? took : undefined));
  return there?.text ?? base;
}

type Sent = { n: number; text: string };
const lastThere = (open: Sent[], base: string, now: string, took: number | undefined) => open.findLast((sent) => (took === undefined ? holds(base, sent.text, now) : sent.n === took));

export class SentSaves {
  /** This page's name with its saves: random, one per opening. */
  readonly page = crypto.randomUUID();
  #n = 0;
  #open: Sent[] = [];

  /** `text` goes out: the number it goes with. */
  send(text: string): number {
    this.#open.push({ n: ++this.#n, text });
    return this.#n;
  }

  /** The file has save `n`, and so nothing of the ones before it matters. */
  landed(n: number): void {
    this.#open = this.#open.filter((sent) => sent.n > n);
  }

  /** The file refused save `n`: it isn't there. */
  refused(n: number): void {
    this.#open = this.#open.filter((sent) => sent.n !== n);
  }

  /**
   * The file says `now`, newer than `base`: answers the text the typing here is changed from, a save of this page's or
   * `base`. `took`: the number of this page's last save the file took (0: none). A file from before it counted saves (a page
   * just updated, or after a rollback) says nothing of them: then the text has to tell.
   */
  heard(base: string, now: string, took: number | undefined): string {
    const there = lastThere(this.#open, base, now, took);
    this.#open = [];
    return there?.text ?? base;
  }

  /** `text`, typed over `from`, for the page after this one. */
  left(text: string, from: string): Left {
    return { text, from: apart(text, from), page: this.page, sent: this.#open.map((sent) => [sent.n, apart(text, sent.text)]), at: Date.now() };
  }
}
