// The saves a page sent of one text and heard nothing of yet. A save can reach the file although its answer is lost, and
// what is typed on is then changed from that save's text, not from the one before it. The page names itself and numbers its
// saves, and the file says which one it took last (alto-ui/saves-host).
import { holds } from "../rebase";

export class SentSaves {
  /** This page's name with its saves: random, one per opening. */
  readonly page = crypto.randomUUID();
  #n = 0;
  #open: { n: number; text: string }[] = [];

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
    const there = this.#open.findLast((sent) => (took === undefined ? holds(base, sent.text, now) : sent.n === took));
    this.#open = [];
    return there?.text ?? base;
  }
}
