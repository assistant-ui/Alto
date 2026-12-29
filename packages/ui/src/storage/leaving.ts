// The last copy of a document that an app keeps in this browser (one record in IndexedDB), left as its page goes. A write
// to localStorage is done at once: Safari's engine drops one to IndexedDB that hasn't ended by then. The copy goes into the
// record as the document is opened next, where it is newer.
//
//   load(id, tx)                  the document: the record, or the copy left of it
//   timed(record), save, saved    each write to IndexedDB: with its time, and once it is there
//   leave(record)                 as the page goes, beside that write
//
// Which is newer is told by their times, which a clock set back doesn't turn round. A record without one is by a build from
// before it had any, and newer than a copy made over another: load gives each its time. Where that couldn't be written (a full
// disk), the copy says which record it was made over.
import { markOf } from "../as-seen";

/** `at`: when it was written. */
type Kept = { id: string; at?: number };
type Copy<R> = R & { at: number; over?: string };
/** A readwrite transaction on the app's store: settles once it has committed, or failed. */
type Tx = (change: (store: IDBObjectStore) => void) => Promise<unknown>;

/** The largest copy, in characters: localStorage holds 5 million for all of an app. */
const MOST = 2_000_000;

export class Leaving<R extends Kept> {
  /** Of each document, the time of what this page read or wrote last. `over`: the record there has none, and this is its mark. */
  readonly #known = new Map<string, { at: number; over?: string }>();
  readonly #prefix: string;
  readonly #words: (record: R) => string;

  /** `prefix`: of its localStorage keys, before the document's id. `words`: what a record says. */
  constructor(prefix: string, words: (record: R) => string) {
    this.#prefix = prefix;
    this.#words = words;
  }

  /** The copy that is there, as it is kept, for `saved`. */
  there(id: string): string | null {
    try {
      return localStorage.getItem(this.#prefix + id);
    } catch {
      return null;
    }
  }

  #copy(id: string, there: string | null): Copy<R> | undefined {
    try {
      const copy = JSON.parse(there ?? "null") as Copy<R> | null;
      return copy && typeof copy.at === "number" && typeof this.#words(copy) === "string" ? { ...copy, id } : undefined;
    } catch {
      return undefined;
    }
  }

  /** The copy, where it is newer than the record. */
  #newer(record: R | undefined, copy: Copy<R> | undefined): R | undefined {
    if (!copy) return undefined;
    const { over, ...left } = copy;
    if (record && !(record.at === undefined ? over === markOf(this.#words(record)) : copy.at > record.at)) return undefined;
    return left as unknown as R;
  }

  /** What load would answer, with `record` there. */
  now(id: string, record: R | undefined): R | undefined {
    return this.#newer(record, this.#copy(id, this.there(id))) ?? record;
  }

  async load(id: string, tx: Tx): Promise<R | undefined> {
    const there = this.there(id);
    const copy = this.#copy(id, there);
    let answer: R | undefined;
    let known: { at: number; over?: string } | undefined;
    await tx((store) => {
      const read = store.get(id);
      read.onsuccess = () => {
        const record = read.result as R | undefined;
        const newer = this.#newer(record, copy);
        const now = newer ?? record;
        if (!now) return;
        const at = now.at ?? Date.now();
        answer = { ...now, at };
        known = { at, ...(record && record.at === undefined && { over: markOf(this.#words(record)) }) };
        if (newer || record?.at === undefined) store.put(answer);
      };
    }).then(
      () => {
        if (known) known = { at: known.at };
        this.#drop(id, there);
      },
      // No room to write it: it opens all the same, and the copy stays for the next time.
      (e: unknown) => {
        if (!answer) throw e;
      },
    );
    if (known) this.#known.set(id, { ...known, at: Math.max(known.at, this.#known.get(id)?.at ?? 0) });
    return answer;
  }

  /** The record with its time: later than all this page has seen of it. */
  timed(record: R): R {
    const known = this.#known.get(record.id);
    const at = Math.max(Date.now(), (known?.at ?? 0) + 1);
    this.#known.set(record.id, { ...known, at });
    return { ...record, at };
  }

  /** Leaves `record` (timed) as the page goes. */
  leave({ id, ...record }: R): void {
    const over = this.#known.get(id)?.over;
    const copy = JSON.stringify({ ...record, ...(over !== undefined && { over }) });
    this.clear(id);
    try {
      if (copy.length <= MOST) localStorage.setItem(this.#prefix + id, copy);
    } catch {
      /* no storage, or full */
    }
  }

  /** A record is in IndexedDB. `there`: the copy as it was when that write began, which goes, unless another page has left one since. */
  saved(id: string, there: string | null): void {
    const known = this.#known.get(id);
    if (known) this.#known.set(id, { at: known.at });
    this.#drop(id, there);
  }

  #drop(id: string, there: string | null) {
    if (there !== null && this.there(id) === there) this.clear(id);
  }

  /** The document went away: so does its copy. */
  clear(id: string): void {
    try {
      localStorage.removeItem(this.#prefix + id);
    } catch {
      /* no storage */
    }
  }
}
