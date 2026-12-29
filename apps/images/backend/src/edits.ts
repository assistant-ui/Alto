// What was done to the picture, in the file's SQLite: its look, and the strokes, marks and comments on it. One that is
// taken off stays a while, so that putting it back (an undo) finds the place it had among the others.
import { PLAIN, type Look, type Mark, type Size, type Stroke, type Thread } from "../../shared/picture";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
type Things = { strokes: Stroke; marks: Mark; threads: Thread };
export type List = keyof Things;

/** The most of each there can be. */
export const MOST = { strokes: 500, marks: 1000, threads: 500 } satisfies Record<List, number>;
/** How many that were taken off can still come back to their place. */
const GONE = 200;

export class Edits {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    // `of`: the original this was done to. Another one starts over.
    sql(`CREATE TABLE IF NOT EXISTS sheet (id INTEGER PRIMARY KEY CHECK (id = 1), of TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, look TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS things (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, list TEXT NOT NULL, data TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0)`);
    // The picture as a page last drew it, for agents to look at.
    sql(`CREATE TABLE IF NOT EXISTS drawn (id INTEGER PRIMARY KEY CHECK (id = 1), rev TEXT NOT NULL, data TEXT NOT NULL)`);
  }

  /** How large the original is, and its look. Undefined before there is one. */
  sheet(of: string | undefined): { full: Size; look: Look } | undefined {
    const [row] = this.#sql(`SELECT of, w, h, look FROM sheet`);
    return row && row.of === of ? { full: { w: Number(row.w), h: Number(row.h) }, look: { ...PLAIN, ...(JSON.parse(String(row.look)) as Look) } } : undefined;
  }
  /** Starts over on another original. */
  start(of: string, full: Size) {
    for (const table of ["sheet", "things", "drawn"]) this.#sql(`DELETE FROM ${table}`);
    this.#sql(`INSERT INTO sheet (id, of, w, h, look) VALUES (1, ?, ?, ?, ?)`, of, full.w, full.h, JSON.stringify(PLAIN));
  }
  look(look: Look) {
    this.#sql(`UPDATE sheet SET look = ?`, JSON.stringify(look));
  }

  all<L extends List>(list: L): Things[L][] {
    return this.#sql(`SELECT data FROM things WHERE list = ? AND gone = 0 ORDER BY n`, list).map((row) => JSON.parse(String(row.data)) as Things[L]);
  }
  /** Puts one there, or changes it. One that was taken off comes back where it was. */
  put<L extends List>(list: L, thing: Things[L]) {
    this.#sql(`INSERT INTO things (id, list, data) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, gone = 0 WHERE list = excluded.list`, thing.id, list, JSON.stringify(thing));
  }
  take(ids: string[]) {
    for (const id of ids) this.#sql(`UPDATE things SET gone = 1 WHERE id = ?`, id);
    this.#sql(`DELETE FROM things WHERE gone = 1 AND n NOT IN (SELECT n FROM things WHERE gone = 1 ORDER BY n DESC LIMIT ?)`, GONE);
  }

  drawn(): { rev: string; data: string } | undefined {
    const [row] = this.#sql(`SELECT rev, data FROM drawn`);
    return row && { rev: String(row.rev), data: String(row.data) };
  }
  draw(rev: string, data: string) {
    this.#sql(`INSERT INTO drawn (id, rev, data) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET rev = excluded.rev, data = excluded.data`, rev, data);
  }
}
