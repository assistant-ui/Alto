// What a file did for each id its pages sent (alto-ui/once), in its SQLite: an id sent again gets the same answer, and
// nothing is done twice. Of presses that ask for different things under one id, the last one pressed wins (newest).

/**
 * How long an id is one try: on the page from its first press, and in the file from when it was done, which is later, so
 * the file never forgets one the page still sends.
 */
export const ONCE_MS = 31 * 86_400_000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** A digest of `text`, 64 bits: enough to tell what was asked for from something else, and none of its words stay. */
function digest(text: string): string {
  return [0x811c9dc5, 0x9e3779b9]
    .map((seed) => {
      let h = seed;
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) ^ (h >>> 15);
      return (h >>> 0).toString(16).padStart(8, "0");
    })
    .join("");
}

export class Once {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    // For an hour on Dec 26, 2026, this kept the words themselves, also of what was removed since.
    sql(`DROP TABLE IF EXISTS once`);
    sql(`CREATE TABLE IF NOT EXISTS once_done (id TEXT PRIMARY KEY, sent TEXT NOT NULL, answer TEXT NOT NULL, at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS once_newest (id TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS once_made (id TEXT NOT NULL, made TEXT NOT NULL, at INTEGER NOT NULL)`);
    this.#dropOld();
  }

  #dropOld() {
    for (const table of ["once_done", "once_newest", "once_made"]) this.#sql(`DELETE FROM ${table} WHERE at < ?`, Date.now() - ONCE_MS);
  }

  /**
   * Whether no later press of `id` than its `n`th came before: false for one that was overtaken, which does nothing. No id
   * (an agent's call, a page from before it): true.
   */
  newest(id: string | null | undefined, n: number | null | undefined): boolean {
    if (typeof id !== "string" || !Number.isSafeInteger(n)) return true;
    this.#dropOld();
    return this.#sql(`INSERT INTO once_newest (id, n, at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET n = excluded.n, at = excluded.at WHERE excluded.n >= n RETURNING id`, id, n, Date.now()).length > 0;
  }

  /** Notes that a press of `id` made the thing `what` (its id). */
  makes(id: string | null | undefined, what: string | number): void {
    if (typeof id === "string") this.#sql(`INSERT INTO once_made (id, made, at) VALUES (?, ?, ?)`, id, JSON.stringify(what), Date.now());
  }

  /** What presses of `id` made: a page that got no answer to one can't name it, and it counts as seen (asSeen). */
  made<T extends string | number>(id: string | null | undefined): T[] {
    return typeof id === "string" ? this.#sql(`SELECT made FROM once_made WHERE id = ?`, id).map((r) => JSON.parse(String(r.made)) as T) : [];
  }

  /** What was answered for `id`, if it was done. */
  answer<T>(id: string): T | undefined {
    const [had] = this.#sql(`SELECT answer FROM once_done WHERE id = ?`, id);
    return had && (JSON.parse(String(had.answer)) as T);
  }

  /**
   * Does `work` for `id`, once, and answers what it answered then. `sent` is what was asked for: an id that comes back
   * with something else is `changed`'s, which says so, or does that instead and answers for it. No id (an agent's call, a
   * page from before it): done each time.
   */
  do<T>(id: string | null | undefined, sent: unknown, work: () => T, changed: (answer: T) => T): T {
    if (typeof id !== "string") return work();
    const asked = digest(JSON.stringify(sent));
    const [had] = this.#sql(`SELECT sent, answer FROM once_done WHERE id = ?`, id);
    if (had) {
      const answer = JSON.parse(String(had.answer)) as T;
      if (had.sent === asked) return answer;
      const next = changed(answer);
      this.#sql(`UPDATE once_done SET sent = ?, answer = ? WHERE id = ?`, asked, JSON.stringify(next), id);
      return next;
    }
    const answer = work();
    this.#dropOld();
    this.#sql(`INSERT INTO once_done (id, sent, answer, at) VALUES (?, ?, ?, ?)`, id, asked, JSON.stringify(answer), Date.now());
    return answer;
  }
}
