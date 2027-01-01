import type { DatabaseSync } from "node:sqlite";
import type { Login } from "./kit.ts";
import { durably, transaction } from "./sqlite.ts";

export interface Owner {
  /** The user id LiveWorkers see as `user`: made once, never shown as a name. */
  id: string;
  name: string;
  /** scrypt$<N>$<r>$<p>$<salt>$<hash>, base64url (password.ts). */
  password: string;
}

export interface TokenRow {
  jkt: string;
  clientId: string;
  /** The origin requests with this token must come from (the client_id's). */
  clientOrigin: string;
  created: number;
}

/** The owner's password hash, in a statement that makes a sign-in only while it is the one that was typed. */
const OWNER_PASSWORD = "(SELECT json_extract(v, '$.password') FROM meta WHERE k = 'owner')";

export function signInRecords(db: DatabaseSync) {
  /** What an agent's sign-in keeps under `k`, or undefined once `password` isn't the owner's hash. */
  const agentRecord = <T>(password: string, k: string): T | undefined => {
    const r = db.prepare(`SELECT v FROM meta WHERE k = ? AND ${OWNER_PASSWORD} = ?`).get(k, password);
    return r ? (JSON.parse(r.v as string) as T) : undefined;
  };

  return {
    /** The owner's sign-ins on the host's own pages: a session's secret's hash, and when it began and ends. */
    session(id: string): { secret: string; created: number; expires: number } | undefined {
      const r = db.prepare("SELECT secret, created, expires FROM sessions WHERE id = ?").get(id);
      return r ? { secret: r.secret as string, created: r.created as number, expires: r.expires as number } : undefined;
    },
    /**
     * A sign-in made with the password whose hash is `password`; false, and none made, once that isn't the owner's: `altod
     * passwd` runs in another process, and may have changed it since it was checked.
     */
    addSession(password: string, id: string, secret: string, created: number, expires: number): boolean {
      db.prepare("DELETE FROM sessions WHERE expires <= ?").run(created);
      return db.prepare(`INSERT INTO sessions (id, secret, created, expires) SELECT ?, ?, ?, ? WHERE ${OWNER_PASSWORD} = ?`).run(id, secret, created, expires, password).changes === 1;
    },
    renewSession(id: string, expires: number) {
      db.prepare("UPDATE sessions SET expires = ? WHERE id = ?").run(expires, id);
    },
    endSession(id: string) {
      db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    },
    /** Whether a shell on `origin` is signed in over alto-host/v1: the owner approved it with their password. */
    shellSignedIn(origin: string): boolean {
      return db.prepare("SELECT 1 FROM tokens WHERE client_origin = ? LIMIT 1").get(origin) !== undefined;
    },
    /** The origins of the shells signed in over alto-host/v1, sorted. */
    shellOrigins(): string[] {
      return db
        .prepare("SELECT DISTINCT client_origin FROM tokens ORDER BY client_origin")
        .all()
        .map((r) => r.client_origin as string);
    },

    owner(): Owner | undefined {
      const r = db.prepare("SELECT v FROM meta WHERE k = 'owner'").get();
      return r ? (JSON.parse(r.v as string) as Owner) : undefined;
    },
    createOwner(owner: Owner): boolean {
      const add = db.prepare("INSERT INTO meta (k, v) VALUES ('owner', ?) ON CONFLICT (k) DO NOTHING");
      return durably(db, () => add.run(JSON.stringify(owner)).changes === 1);
    },
    /** In place, as `altod passwd` may be changing the password from another process. Nobody is signed out. */
    renameOwner(name: string) {
      db.prepare("UPDATE meta SET v = json_set(v, '$.name', ?) WHERE k = 'owner'").run(name);
    },
    /**
     * The owner with a new password. Every shell and every agent is signed out with it, and every sign-in on the host's
     * pages and every app token's cookie ends: all of it, or nothing changes.
     */
    changePassword(owner: Owner) {
      const write = () => {
        db.prepare("UPDATE meta SET v = ? WHERE k = 'owner'").run(JSON.stringify(owner));
        db.exec("DELETE FROM tokens; DELETE FROM sessions; DELETE FROM brokers; DELETE FROM families; DELETE FROM spent; DELETE FROM shells");
        db.exec("DELETE FROM meta WHERE k IN ('auth:logins', 'auth:devices')");
      };
      durably(db, () => transaction(db, write, "BEGIN IMMEDIATE"));
    },

    token(hash: string): TokenRow | undefined {
      const r = db.prepare("SELECT jkt, client_id, client_origin, created FROM tokens WHERE hash = ?").get(hash);
      return r ? { jkt: r.jkt as string, clientId: r.client_id as string, clientOrigin: r.client_origin as string, created: r.created as number } : undefined;
    },
    /** A shell's token, approved with the password whose hash is `password`; false, and none made, once that isn't the owner's (addSession). */
    addToken(password: string, hash: string, row: TokenRow): boolean {
      return (
        db
          .prepare(`INSERT INTO tokens (hash, jkt, client_id, client_origin, created) SELECT ?, ?, ?, ?, ? WHERE ${OWNER_PASSWORD} = ?`)
          .run(hash, row.jkt, row.clientId, row.clientOrigin, row.created, password).changes === 1
      );
    },
    usedToken(hash: string, at: number) {
      db.prepare("UPDATE tokens SET used = ? WHERE hash = ?").run(at, hash);
    },
    /**
     * Signs one shell out, and with it every sign-in on the host's own pages and every app token's cookie: a sign-in
     * there isn't tied to a device, so this is the only way a lost laptop's apps stop getting tokens. Other devices
     * keep their place; their apps ask for the password once more. The shell's approval for app tokens ends with
     * its last device.
     */
    revokeToken(hash: string): boolean {
      const row = db.prepare("SELECT client_origin FROM tokens WHERE hash = ?").get(hash);
      if (!row) return false;
      const origin = row.client_origin as string;
      const revoke = () => {
        db.prepare("DELETE FROM tokens WHERE hash = ?").run(hash);
        db.exec("DELETE FROM sessions; DELETE FROM brokers; DELETE FROM families; DELETE FROM spent");
        if (!db.prepare("SELECT 1 FROM tokens WHERE client_origin = ? LIMIT 1").get(origin)) {
          db.prepare("DELETE FROM shells WHERE origin = ?").run(origin);
        }
      };
      durably(db, () => transaction(db, revoke));
      return true;
    },
    /** Every sign-in: its hash (whose start names it to the owner), whom it's for, and when it was made and last used. */
    tokens(): { hash: string; clientId: string; created: number; used: number | null }[] {
      return (db.prepare("SELECT hash, client_id, created, used FROM tokens ORDER BY created").all() as Record<string, unknown>[]).map((r) => ({
        hash: r.hash as string,
        clientId: r.client_id as string,
        created: r.created as number,
        used: (r.used as number | null) ?? null,
      }));
    },

    /**
     * The records of the kit's sign-in for agents (agents.ts), `auth:` keys in meta: read and written only while the
     * owner's password is the one whose hash is `password`, so one made for an old password can't write back what
     * changePassword ended.
     */
    agentRecord,
    /**
     * Keeps `v` there. An entry of it that is in `known`, read before, and has gone since stays gone: `altod revoke`
     * runs in another process, and may end a login between the sign-in's read and this write.
     */
    keepAgentRecord(password: string, k: string, v: Record<string, unknown>, known: ReadonlySet<string>) {
      const write = () => {
        const now = agentRecord<Record<string, unknown>>(password, k) ?? {};
        const kept = Object.fromEntries(Object.entries(v).filter(([id]) => id in now || !known.has(id)));
        db.prepare(`INSERT INTO meta (k, v) SELECT ?, ? WHERE ${OWNER_PASSWORD} = ? ON CONFLICT (k) DO UPDATE SET v = excluded.v`).run(k, JSON.stringify(kept), password);
      };
      transaction(db, write, "BEGIN IMMEDIATE");
    },
    /** The agents signed in at `now`, oldest first. */
    logins(now: number): Login[] {
      const r = db.prepare("SELECT v FROM meta WHERE k = 'auth:logins'").get();
      const all = r ? Object.values(JSON.parse(r.v as string) as Record<string, Login>) : [];
      return all.filter((l) => l.expiresAt > now).sort((a, b) => a.at - b.at);
    },
    /** Signs one agent out, and so ends every token made from its login. */
    endLogin(id: string): boolean {
      const end = db.prepare("UPDATE meta SET v = json_remove(v, ?1) WHERE k = 'auth:logins' AND json_type(v, ?1) IS NOT NULL");
      return durably(db, () => end.run(`$."${id}"`).changes === 1);
    },
  };
}
