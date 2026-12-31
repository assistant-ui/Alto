// Shiplog's LiveWorker (alto.actors.Shiplog), the person's home file: their index of a repository's history, so the
// page opens on it at once and asks GitHub only for what's new. One row per commit, and per repository the head it was
// last brought up to, where the backfill has reached (the head it pages from and its last page) and whether it reached
// the first commit.
// The page reads GitHub (alto.github.fetch) and hands the commits here; nothing here calls GitHub.
import { DurableObject } from "cloudflare:workers";
import { MAX_NAME, MAX_SUBJECT, type Commit } from "../shared/commits.ts";
import { INDEX_PAGE, type Index, type IndexState } from "../shared/sync.ts";

type Env = { alto: { identity: { roles: readonly string[] } } };
type Row = Record<string, string | number | null>;

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
/** The most commits a file keeps, over every repository: far past a real one's history, and under the file's quota with every field full. */
const MAX_COMMITS = 50_000;
const isSha = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
const isCommit = (c: unknown): c is Commit => {
  const v = c as Commit | null;
  return (
    typeof v === "object" && v !== null && isSha(v.sha) && typeof v.subject === "string" && v.subject.length <= MAX_SUBJECT &&
    typeof v.person === "string" && v.person.length <= MAX_NAME && typeof v.name === "string" && v.name.length <= MAX_NAME && typeof v.at === "number"
  );
};

export class Shiplog extends DurableObject<Env> {
  #ready = false;

  #sql<T extends Row = Row>(query: string, ...params: unknown[]): T[] {
    if (!this.#ready) {
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS commits (repo TEXT NOT NULL, sha TEXT NOT NULL, subject TEXT NOT NULL, person TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repo, sha))`);
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS state (repo TEXT PRIMARY KEY, top TEXT, head TEXT, page INTEGER, done INTEGER NOT NULL DEFAULT 0)`);
      this.#ready = true;
    }
    return this.ctx.storage.sql.exec(query, ...params).toArray() as T[];
  }

  #repo(repo: unknown): string {
    if (typeof repo !== "string" || !REPO.test(repo)) throw new Error("Name the repository as owner/repo.");
    return repo;
  }

  /** The repository's index: INDEX_PAGE of its commits, newest first (after `after`, the last of the page before), and how far the backfill got. */
  index(repo: unknown, after?: { at: unknown; sha: unknown }): Index {
    const r = this.#repo(repo);
    if (after !== undefined && !(Number.isFinite(after?.at) && isSha(after?.sha))) throw new Error("Not a commit to page after.");
    const commits = this.#sql<{ sha: string; subject: string; person: string; name: string; at: number }>(
      `SELECT sha, subject, person, name, at FROM commits WHERE repo = ? ${after ? "AND (at < ? OR (at = ? AND sha > ?))" : ""} ORDER BY at DESC, sha LIMIT ?`,
      r, ...(after ? [after.at, after.at, after.sha] : []), INDEX_PAGE,
    );
    const [state] = this.#sql<{ top: string | null; head: string | null; page: number | null; done: number }>(`SELECT top, head, page, done FROM state WHERE repo = ?`, r);
    return { commits, top: state?.top ?? null, cursor: state?.head && state.page ? { head: state.head, page: state.page } : null, done: !!state?.done };
  }

  /** Keeps each sha once. A reset replaces this repository's history with its new first page. */
  add(repo: unknown, commits: unknown, state: IndexState = {}): number {
    const roles = this.env.alto.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the file's owner and editors add to its index.");
    const r = this.#repo(repo);
    if (!Array.isArray(commits) || commits.length > 1000 || !commits.every(isCommit)) throw new Error("Not a list of commits.");
    const { top, cursor, done, reset } = state ?? {};
    if (top !== undefined && !isSha(top)) throw new Error("Not a head.");
    if (cursor !== undefined && !(isSha(cursor?.head) && Number.isInteger(cursor?.page) && cursor!.page >= 1)) throw new Error("Not a backfill cursor.");
    if (done !== undefined && typeof done !== "boolean") throw new Error("Not a backfill state.");
    if (reset !== undefined && typeof reset !== "boolean") throw new Error("Not a reset flag.");
    if (reset && (cursor?.page !== 1 || cursor.head !== top || done === undefined)) throw new Error("Reset needs the first page and its backfill state.");
    this.ctx.storage.transactionSync(() => {
      if (reset) this.#sql(`DELETE FROM commits WHERE repo = ?`, r);
      for (const c of commits) this.#sql(`INSERT OR IGNORE INTO commits (repo, sha, subject, person, name, at) VALUES (?, ?, ?, ?, ?, ?)`, r, c.sha, c.subject, c.person, c.name, c.at);
      if (this.#sql<{ n: number }>(`SELECT count(*) AS n FROM commits`)[0]!.n > MAX_COMMITS) throw new Error(`This index keeps at most ${MAX_COMMITS.toLocaleString("en-US")} commits.`);
      this.#sql(`INSERT OR IGNORE INTO state (repo) VALUES (?)`, r);
      if (top !== undefined) this.#sql(`UPDATE state SET top = ? WHERE repo = ?`, top, r);
      if (cursor) this.#sql(`UPDATE state SET head = ?, page = ? WHERE repo = ?`, cursor.head, cursor.page, r);
      if (done !== undefined) this.#sql(`UPDATE state SET done = ? WHERE repo = ?`, done ? 1 : 0, r);
    });
    return this.#sql<{ n: number }>(`SELECT count(*) AS n FROM commits WHERE repo = ?`, r)[0]!.n;
  }

  /** The file's name. */
  title(): string {
    return "Shiplog";
  }
}
