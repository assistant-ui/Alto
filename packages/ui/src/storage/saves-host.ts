// The saves a file took of the pages it is open in, in its SQLite: each page names itself and numbers its saves
// (alto-ui/saves), so one whose save was never answered finds out here whether it arrived.

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** Of how many pages the last save is known, and for how long: as long as Statewire remembers a page (CLIENT_IDLE_MS). */
const PAGES = 100;
const PAGES_MS = 7 * 86_400_000;

export class Saves {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS saves (page TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)`);
  }

  /** Of each page that saved lately, by its name, the number of its last save the file took. For who may write only: it says who saves when. */
  all(): Record<string, number> {
    return Object.fromEntries(this.#sql(`SELECT page, n FROM saves`).map((s) => [String(s.page), Number(s.n)]));
  }

  /** The same of one page, for that page: 0 for none. */
  last(page: string): number {
    return Number(this.#sql(`SELECT n FROM saves WHERE page = ?`, page)[0]?.n ?? 0);
  }

  /** Notes that the file took save `n` of `page`, or had its text already. False for a page from before it numbered them. */
  took(page: unknown, n: unknown): boolean {
    if (typeof page !== "string" || !page || page.length > 36 || !Number.isSafeInteger(n)) return false;
    const now = Date.now();
    this.#sql(`INSERT INTO saves (page, n, at) VALUES (?, ?, ?) ON CONFLICT (page) DO UPDATE SET n = MAX(n, excluded.n), at = excluded.at`, page, n, now);
    this.#sql(`DELETE FROM saves WHERE at < ? OR page NOT IN (SELECT page FROM saves ORDER BY at DESC, page = ? DESC LIMIT ?)`, now - PAGES_MS, page, PAGES);
    return true;
  }
}
