// The `edit` tool of the apps whose agents change a text (Artifacts, IDE, Markdown): one piece of it, in place of the whole.
import { StatewireReject } from "statewire/host";
import type { StatewireMcp } from "statewire/mcp";
import { sessionOf } from "./mcp";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
type Pieces = { old_text: string; new_text: string };

export const PIECES = { old_text: { type: "string" }, new_text: { type: "string" } } as const;

const count = (text: string, piece: string) => text.split(piece).length - 1;

export class PieceEdits {
  readonly #sql: Sql;

  /** The last edit is kept in the file's SQLite: an agent whose answer was lost may ask again after a restart. */
  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS last_edit (one INTEGER PRIMARY KEY CHECK (one = 1), edit TEXT NOT NULL, version TEXT NOT NULL)`);
  }

  /**
   * Makes `old_text`, which is once in `text`, into `new_text`, and saves it by `write`, which answers the new version. `name`:
   * what the text is called. Sent again by the same agent with nothing changed since, it is not made again: a line added
   * after another would come twice.
   */
  async edit({ name, text, version }: { name: string; text: string; version: string }, { old_text, new_text }: Pieces, caller: StatewireMcp.Context["caller"], write: (next: string) => Promise<string>) {
    if (typeof old_text !== "string" || !old_text || typeof new_text !== "string") throw new StatewireReject("Send old_text, the text to replace, and new_text, what it becomes.", { code: "empty" });
    const edit = JSON.stringify([caller.auth, sessionOf(caller), name, old_text, new_text]);
    const [last] = this.#sql(`SELECT edit, version FROM last_edit`);
    if (last?.edit === edit && last.version === version) return { edited: true, already: true, note: "This same edit was made just before, and nothing has changed since, so it wasn't made again. To put the text in once more, send more of the text around it." };
    // A text whose lines all end in \r\n keeps them: an agent sends \n for one.
    const ends = (piece: string) => (/\r\n/.test(text) && !/(^|[^\r])\n/.test(text) ? piece.replace(/\r?\n/g, "\r\n") : piece);
    const [was, now] = [ends(old_text), ends(new_text)];
    const times = count(text, was);
    if (times !== 1) {
      // Done already: the old text is gone and the new one is there.
      if (!times && now && count(text, now) === 1) return { edited: true, already: true };
      throw new StatewireReject(times ? `old_text is in ${name} ${times} times. Send more of the text around it, so it is there once.` : `old_text isn't in ${name}. read answers its text.`, { code: times ? "ambiguous" : "not-found" });
    }
    const next = await write(text.replace(was, () => now));
    this.#sql(`INSERT OR REPLACE INTO last_edit (one, edit, version) VALUES (1, ?, ?)`, edit, next);
    return { edited: true };
  }
}
