// Inbox's SQLite store.
import type { Message, State, Thread, ThreadSession } from "../../shared/inbox";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The inbox's threads and messages, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, title TEXT NOT NULL, at INTEGER NOT NULL, last_at INTEGER NOT NULL, session TEXT)`);
    // archived came after the first files: theirs gains it, empty.
    if (!sql(`PRAGMA table_info(threads)`).some((c) => c.name === "archived")) sql(`ALTER TABLE threads ADD COLUMN archived INTEGER`);
    // So did ended (a thread's session that ended, endedSession).
    if (!sql(`PRAGMA table_info(threads)`).some((c) => c.name === "ended")) sql(`ALTER TABLE threads ADD COLUMN ended TEXT`);
    sql(`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, thread TEXT NOT NULL, at INTEGER NOT NULL, from_ TEXT NOT NULL, by_ TEXT, text TEXT NOT NULL, reply_to TEXT)`);
    sql(`CREATE TABLE IF NOT EXISTS ending (id TEXT PRIMARY KEY, session TEXT NOT NULL)`);
  }

  state(): State {
    const threads = this.#sql(`SELECT id, title, at, last_at, session, archived, ended FROM threads ORDER BY at DESC, rowid DESC`).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      at: Number(r.at),
      lastAt: Number(r.last_at),
      ...(r.session !== null ? { session: JSON.parse(String(r.session)) as ThreadSession } : {}),
      ...(r.archived !== null ? { archived: Number(r.archived) } : {}),
      ...(r.ended !== null && r.ended !== undefined ? { endedSession: JSON.parse(String(r.ended)) as ThreadSession } : {}),
    }));
    const messages = this.#sql(`SELECT id, thread, at, from_, by_, text, reply_to FROM messages ORDER BY at, rowid`).map((r) => ({
      id: String(r.id),
      thread: String(r.thread),
      at: Number(r.at),
      from: r.from_ === "agent" ? ("agent" as const) : ("person" as const),
      ...(r.by_ !== null ? { by: String(r.by_) } : {}),
      text: String(r.text),
      ...(r.reply_to !== null ? { replyTo: String(r.reply_to) } : {}),
    }));
    const ending = this.#sql(`SELECT session FROM ending ORDER BY rowid`).map((r) => JSON.parse(String(r.session)) as ThreadSession);
    return { threads, messages, ending };
  }

  addEnding(s: ThreadSession): void {
    this.#sql(`INSERT OR IGNORE INTO ending (id, session) VALUES (?, ?)`, s.id, JSON.stringify(s));
  }

  removeEnding(id: string): void {
    this.#sql(`DELETE FROM ending WHERE id = ?`, id);
  }

  /** The session a thread is bound to, read straight from the file (the message event's filter checks it). */
  sessionOf(thread: string): string | undefined {
    const [r] = this.#sql(`SELECT session FROM threads WHERE id = ?`, thread);
    return r?.session ? (JSON.parse(String(r.session)) as ThreadSession).id : undefined;
  }

  addThread(t: Thread): void {
    this.#sql(`INSERT INTO threads (id, title, at, last_at, session) VALUES (?, ?, ?, ?, NULL)`, t.id, t.title, t.at, t.lastAt);
  }

  setThread(t: Thread): void {
    this.#sql(`UPDATE threads SET title = ?, last_at = ?, session = ?, archived = ?, ended = ? WHERE id = ?`, t.title, t.lastAt, t.session ? JSON.stringify(t.session) : null, t.archived ?? null, t.endedSession ? JSON.stringify(t.endedSession) : null, t.id);
  }

  removeThread(id: string): void {
    this.#sql(`DELETE FROM messages WHERE thread = ?`, id);
    this.#sql(`DELETE FROM threads WHERE id = ?`, id);
  }

  addMessage(m: Message): void {
    this.#sql(`INSERT INTO messages (id, thread, at, from_, by_, text, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?)`, m.id, m.thread, m.at, m.from, m.by ?? null, m.text, m.replyTo ?? null);
  }
}
