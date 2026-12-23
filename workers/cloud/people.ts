// Who a person is to an app: an id of their own for each app, and whether the app may know them.
//
// The cloud knows a person by their account's id. An app never sees it: its backend, its page and its CLI see the id
// this file gives, random, the same for that person everywhere in that app, and unrelated to the one any other app
// sees, so two apps can't tell that they serve the same person. An app's store (AppStore) keeps the pairs, one table
// per app, under the DID its data is kept by, so a move to another DID changes nobody's id. The runner swaps ids at its
// edge with the app's code (app-runner.ts #idsOf, #userOf): everything on the platform's side, and the shell's own
// calls, go by the account's.
//
// People an app knew before Dec 23, 2026 keep the id it knows them by, their account's: apps stored it (roles in their
// own tables, authors, "mine"), nothing could rewrite it there, and the app has it already. An app knew someone who
// owns or is on one of its files, or whose shell let its server run: `known` finds them in the store's own records,
// the first time they are asked about. A file also keeps the ids of everyone who was ever on it then (app-runner.ts
// "old-people"), who may have left before the store was asked.
//
// A file forked into another app holds the first app's ids in its data. Only its owner agreed to that, so only the
// owner's comes along to the new app (`adopt`), and anyone else's when they join the copy themselves; each unless the
// new app has named them already. Till then that app knows nobody by those ids: they are words in its data. An owner it
// had named before has two ids there: in the copy the one its data uses, everywhere else the app's own.
//
// An agent session with files of several apps open goes by another id in each, too (agent-sessions.ts sessionIdIn).
//
// Their name, picture and handle (which their files' addresses start with) reach the app only after their yes for it
// (`agreed`): they joined one of its files by a link or took an invite to one, shared one of theirs or opened it to
// the web, pressed in one that someone shared with them, or added the app themselves. People an app knew before count
// as agreed.
import type { Sql } from "./drive";

/** A person as one app may know them. */
export interface AppPerson {
  id: string;
  agreed: boolean;
}

export class People {
  constructor(
    private readonly sql: Sql,
    /** Whether the app knew them by their account's id before it had ids of its own. */
    private readonly known: (user: string) => boolean,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS people (user TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, agreed INTEGER)`);
    // given: 0 while the app hasn't heard the id (`give`). A row from before the column may have been heard.
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('people') WHERE name = 'given'`).toArray().length) sql.exec(`ALTER TABLE people ADD COLUMN given INTEGER NOT NULL DEFAULT 1`);
  }

  /** The person, given an id the first time. Asked before anything else is written down about them, or they would seem known. */
  of(user: string, known = false): AppPerson {
    const row = this.sql.exec(`SELECT id, agreed FROM people WHERE user = ?`, user).toArray()[0];
    if (row) return { id: row.id as string, agreed: row.agreed !== null };
    const old = known || this.known(user);
    const made = { id: old ? user : newId(), agreed: old };
    this.sql.exec(`INSERT INTO people (user, id, agreed, given) VALUES (?, ?, ?, ?)`, user, made.id, made.agreed ? Date.now() : null, old ? 1 : 0);
    return made;
  }

  /** The same for the app to hear: from then on the id is theirs for good. */
  give(user: string, known = false): AppPerson {
    const person = this.of(user, known);
    this.sql.exec(`UPDATE people SET given = 1 WHERE user = ? AND given = 0`, user);
    return person;
  }

  /** The id another app names them by, whose data a file of this one holds: theirs here too, unless this app has named them already. */
  adopt(user: string, id: string): void {
    this.of(user);
    this.sql.exec(`UPDATE OR IGNORE people SET id = ?, given = 1 WHERE user = ? AND given = 0`, id, user);
  }

  /** Their yes for this app. */
  agree(user: string): void {
    this.of(user);
    this.sql.exec(`UPDATE people SET agreed = ? WHERE user = ? AND agreed IS NULL`, Date.now(), user);
  }

  /** Whose id this is here, or null. */
  userOf(id: string): string | null {
    const row = this.sql.exec(`SELECT user FROM people WHERE id = ?`, id).toArray()[0];
    if (row) return row.user as string;
    // Known from before, and not asked about since.
    return this.known(id) && this.of(id).id === id ? id : null;
  }
}

/** Letters and digits only: apps put a person's id in their own keys, paths and mentions. */
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** A store from before this file, for the minutes a deploy takes: it has none of these methods. */
export const isOldStore = (e: unknown): boolean => /does not implement|is not a function/i.test(e instanceof Error ? e.message : String(e));
