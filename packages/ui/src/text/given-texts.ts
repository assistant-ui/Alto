// The texts a file's agents were given last, in its SQLite, and what a whole text one of them writes makes of the text there
// is by then (IDE's files, Artifacts' HTML): changes to other lines are merged in, and one to the same lines is refused, by the
// host in its own words.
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
   * The text to write where an agent sent `text`, changed from `version`, and the file has `now`. Or why there is none, and
   * `now` is given for the agent to make its change in: it named no version, one not kept any more, or someone else changed the
   * same lines since.
   */
  merge(text: string, version: string | undefined, now: Given): { text: string } | { refused: "no-version" | "unknown" | "same-lines" } {
    if (text === now.text || version === now.version) return { text };
    const refuse = (refused: "no-version" | "unknown" | "same-lines") => (this.give(now), { refused });
    if (!version) return refuse("no-version");
    const [base] = this.#sql(`SELECT ${this.#column} AS text FROM given WHERE version = ?`, version);
    if (!base) return refuse("unknown");
    const both = mergeLines(String(base.text), text, now.text);
    return both.clash ? refuse("same-lines") : { text: both.text };
  }
}
