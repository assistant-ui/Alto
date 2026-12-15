// Shiplog's LiveWorker (appos.actors.Shiplog), the person's home file: their index of a repository's history, so the
// page opens on it at once and asks GitHub only for what's new. One row per commit, and per repository the head it was
// last brought up to, where the backfill has reached (the head it pages from and its last page) and whether it reached
// the first commit (src/sync.ts).
// The page reads GitHub (appos.github.fetch) and hands the commits here; nothing here calls GitHub.
import { DurableObject } from "cloudflare:workers";
import type { Commit } from "../src/commits.ts";
import type { Index, IndexState } from "../src/sync.ts";

type Env = { appos: { identity: { roles: readonly string[] } } };
type Row = Record<string, string | number | null>;

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const isSha = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
const isCommit = (c: unknown): c is Commit => {
  const v = c as Commit | null;
  return (
    typeof v === "object" && v !== null && isSha(v.sha) && typeof v.subject === "string" && v.subject.length <= 1000 &&
    typeof v.person === "string" && v.person.length <= 200 && typeof v.name === "string" && v.name.length <= 200 && typeof v.at === "number"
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

  /** The repository's index: every commit kept, newest first, and how far the backfill got. */
  index(repo: unknown): Index {
    const r = this.#repo(repo);
    const commits = this.#sql<{ sha: string; subject: string; person: string; name: string; at: number }>(
      `SELECT sha, subject, person, name, at FROM commits WHERE repo = ? ORDER BY at DESC, sha`,
      r,
    );
    const [state] = this.#sql<{ top: string | null; head: string | null; page: number | null; done: number }>(`SELECT top, head, page, done FROM state WHERE repo = ?`, r);
    return { commits, top: state?.top ?? null, cursor: state?.head && state.page ? { head: state.head, page: state.page } : null, done: !!state?.done };
  }

  /** Keeps `commits` (a sha already kept stays as it is), and the state given (src/sync.ts). Answers how many are kept. */
  add(repo: unknown, commits: unknown, state: IndexState = {}): number {
    const roles = this.env.appos.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the file's owner and editors add to its index.");
    const r = this.#repo(repo);
    if (!Array.isArray(commits) || commits.length > 1000 || !commits.every(isCommit)) throw new Error("Not a list of commits.");
    const { top, cursor, done } = state ?? {};
    if (top !== undefined && !isSha(top)) throw new Error("Not a head.");
    if (cursor !== undefined && !(isSha(cursor?.head) && Number.isInteger(cursor?.page) && cursor!.page >= 1)) throw new Error("Not a backfill cursor.");
    if (done !== undefined && typeof done !== "boolean") throw new Error("Not a backfill state.");
    this.ctx.storage.transactionSync(() => {
      for (const c of commits) this.#sql(`INSERT OR IGNORE INTO commits (repo, sha, subject, person, name, at) VALUES (?, ?, ?, ?, ?, ?)`, r, c.sha, c.subject, c.person, c.name, c.at);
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
