// What the repository worked out about its commits (each folder's last
// commits, activity, languages: git.ts Answers), kept in the LiveWorker's
// SQLite so a LiveWorker that starts again doesn't walk the history again. A
// commit never changes, so an answer goes stale only when the way it's worked
// out changes: its key's version goes up then (git.ts), and an answer under the
// old key is never read again. The newest ANSWERS_KEPT
// stay, at most ANSWER_MAX each: at most 13 MB of the file's 256 MB.
import type { Answers } from "../shared/git";
import type { Sql } from "./sqlfs";

const ANSWERS_KEPT = 100;
/** A larger answer (a long file history) is worked out again instead. */
const ANSWER_MAX = 128 * 1024;

export function sqlAnswers(sql: Sql): Answers {
  sql.exec(`CREATE TABLE IF NOT EXISTS answers (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)`);
  return {
    get(key) {
      const row = sql.exec(`SELECT value FROM answers WHERE key = ?`, key).toArray()[0];
      return row ? JSON.parse(row.value as string) : undefined;
    },
    put(key, value) {
      const text = JSON.stringify(value);
      if (text.length > ANSWER_MAX) return;
      sql.exec(`INSERT OR REPLACE INTO answers (key, value, at) VALUES (?, ?, ?)`, key, text, Date.now());
      sql.exec(`DELETE FROM answers WHERE key IN (SELECT key FROM answers ORDER BY at DESC LIMIT -1 OFFSET ?)`, ANSWERS_KEPT);
    },
  };
}
