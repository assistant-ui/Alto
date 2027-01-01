// What was done to the picture, in the file's SQLite: its look, and the strokes, marks and comments on it. One that is
// taken off stays a while, so that putting it back (an undo) finds the place it had among the others. Each picture the file
// keeps has its own, and finds them as they were when it is shown again.
import { PLAIN, type Look, type Mark, type Size, type Stroke, type Thread } from "../../shared/picture";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
type Things = { strokes: Stroke; marks: Mark; threads: Thread };
type List = keyof Things;

/** The most of each there can be. */
export const MOST = { strokes: 500, marks: 1000, threads: 500 } satisfies Record<List, number>;
/** How many that were taken off can still come back to their place: all that one step takes off (Back to the original). */
const GONE = MOST.strokes + MOST.marks;

export class Edits {
  readonly #sql: Sql;
  /** The original that open or start named last: all but prune and whose is about it. */
  #of = "";

  constructor(sql: Sql) {
    this.#sql = sql;
    // `of`: the original this was done to.
    sql(`CREATE TABLE IF NOT EXISTS sheets (of TEXT PRIMARY KEY, w INTEGER NOT NULL, h INTEGER NOT NULL, look TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS things (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, list TEXT NOT NULL, data TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, of TEXT NOT NULL DEFAULT '')`);
    // A file of build 1 or 2 kept one picture: its one row in `sheet`, and its things without an `of`.
    if (sql(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sheet'`).length) {
      sql(`INSERT OR IGNORE INTO sheets (of, w, h, look) SELECT of, w, h, look FROM sheet`);
      sql(`ALTER TABLE things ADD COLUMN of TEXT NOT NULL DEFAULT ''`);
      sql(`UPDATE things SET of = COALESCE((SELECT of FROM sheet), '')`);
      sql(`DROP TABLE sheet`);
    }
    // The picture as a page last drew it, for agents to look at.
    sql(`CREATE TABLE IF NOT EXISTS drawn (id INTEGER PRIMARY KEY CHECK (id = 1), rev TEXT NOT NULL, data TEXT NOT NULL)`);
  }

  /** Goes on with this original: how large it is, and its look. Undefined before there is one. */
  open(of: string | undefined): { full: Size; look: Look } | undefined {
    this.#of = of ?? "";
    const [row] = this.#sql(`SELECT w, h, look FROM sheets WHERE of = ?`, this.#of);
    return row && { full: { w: Number(row.w), h: Number(row.h) }, look: { ...PLAIN, ...(JSON.parse(String(row.look)) as Look) } };
  }
  /** Goes on with another original, on which nothing was done yet. */
  start(of: string, full: Size) {
    this.#of = of;
    this.#sql(`INSERT INTO sheets (of, w, h, look) VALUES (?, ?, ?, ?)`, of, full.w, full.h, JSON.stringify(PLAIN));
  }
  /** Lets go of what was done to originals that aren't among these any more. */
  prune(here: string[]) {
    const all = here.map(() => "?").join();
    for (const table of ["sheets", "things"]) this.#sql(`DELETE FROM ${table} WHERE of NOT IN (${all})`, ...here);
  }
  /** The original that one of the things is on. */
  whose(id: unknown): string | undefined {
    return this.#sql(`SELECT of FROM things WHERE id = ?`, String(id))[0]?.of as string | undefined;
  }
  look(look: Look) {
    this.#sql(`UPDATE sheets SET look = ? WHERE of = ?`, JSON.stringify(look), this.#of);
  }

  all<L extends List>(list: L): Things[L][] {
    return this.#sql(`SELECT data FROM things WHERE of = ? AND list = ? AND gone = 0 ORDER BY n`, this.#of, list).map((row) => JSON.parse(String(row.data)) as Things[L]);
  }
  /** Puts one there, or changes it. One that was taken off comes back where it was. */
  put<L extends List>(list: L, thing: Things[L]) {
    this.#sql(`INSERT INTO things (id, list, data, of) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, gone = 0 WHERE list = excluded.list AND of = excluded.of`, thing.id, list, JSON.stringify(thing), this.#of);
  }
  /** Takes off those of a list: an agent can send an id of another one, which stays. */
  take(list: List, ids: string[]) {
    // Numbered by the take, so that the first taken off go first, however old they are.
    const [last] = this.#sql(`SELECT MAX(gone) AS gone FROM things`);
    for (const id of ids) this.#sql(`UPDATE things SET gone = ? WHERE id = ? AND list = ? AND of = ?`, Number(last?.gone ?? 0) + 1, id, list, this.#of);
    this.#sql(`DELETE FROM things WHERE gone > 0 AND n NOT IN (SELECT n FROM things WHERE gone > 0 ORDER BY gone DESC, n DESC LIMIT ?)`, GONE);
  }

  drawn(): { rev: string; data: string } | undefined {
    const [row] = this.#sql(`SELECT rev, data FROM drawn`);
    return row && { rev: String(row.rev), data: String(row.data) };
  }
  draw(rev: string, data: string) {
    this.#sql(`INSERT INTO drawn (id, rev, data) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET rev = excluded.rev, data = excluded.data`, rev, data);
  }
}
