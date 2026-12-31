// The texts a file's agents were given last, in its SQLite, and what a whole text one of them writes makes of the text there
// is by then (IDE's files, Artifacts' HTML): changes to other lines are merged in, and one to the same lines is refused, with
// the text there is, and after it its version (alto-ui/as-seen).
import { notDone } from "../storage/as-seen";
import { mergeLines } from "./merge-lines";

/** How many are kept, to merge what an agent writes from one. */
const MAX_GIVEN = 20;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
/** A text at a version, which names it and no other text of the file. */
export type Given = { version: string; text: string };

export class GivenTexts {
  readonly #sql: Sql;
  readonly #column: string;

  /** `column`: what the file's `given` table calls the text. */
  constructor(sql: Sql, column = "text") {
    this.#sql = sql;
    this.#column = column;
    sql(`CREATE TABLE IF NOT EXISTS given (n INTEGER PRIMARY KEY AUTOINCREMENT, version TEXT NOT NULL UNIQUE, ${column} TEXT NOT NULL)`);
  }

  /** Keeps a text an agent has now. Without room for it, the agent still has it: what it writes from it goes until the text changes. */
  give({ version, text }: Given) {
    try {
      this.#sql(`INSERT OR REPLACE INTO given (version, ${this.#column}) VALUES (?, ?)`, version, text);
    } catch (e) {
      if (!String(e).includes("storage-full")) throw e;
    }
    this.#sql(`DELETE FROM given WHERE n <= (SELECT MAX(n) FROM given) - ?`, MAX_GIVEN);
  }

  /**
   * The text to write where an agent sent `text`, changed from `version`, and `what` has `now`. Or why there is none, for the agent, with
   * `now` to make its change in where it isn't too long: it named no version, one not kept any more, or someone else changed the same
   * lines since.
   */
  merge(what: string, text: string, version: string | undefined, now: Given): { text: string } | { refused: string } {
    if (text === now.text || version === now.version) return { text };
    const refuse = (why: string) => (this.give(now), { refused: notDone({ what, why, named: version, now: now.version, by: "version", text: now.text || "(nothing: it is empty)" }) });
    if (!version) return refuse(`This write doesn't say which version of ${what} was changed.`);
    const [base] = this.#sql(`SELECT ${this.#column} AS text FROM given WHERE version = ?`, version);
    if (!base) return refuse(`${what} has changed, and version ${version} isn't one kept here.`);
    const both = mergeLines(String(base.text), text, now.text);
    return both.clash ? refuse(`Someone else changed the same lines of ${what} since version ${version}.`) : { text: both.text };
  }
}
