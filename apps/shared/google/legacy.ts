// The Google sign-in Mail and Calendar kept themselves before the host's (through a DBCR relay, now removed; the `sealed` table): nothing reads
// it now, so on its first use after the move the file revokes its refresh token at Google and deletes it, with the
// person's own client and any sign-in in progress. A revoke Google can't take now (offline, Google down) is tried again
// next time; one Google refuses as already gone (400) counts as done.
import type { Vault } from "./vault";

const REVOKE = "https://oauth2.googleapis.com/revoke";

/** What it reads of the file's SQLite: a Durable Object's ctx.storage.sql. */
type Sql = { exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] } };

/** Revokes and deletes the old sign-in in `sql`'s `sealed` table, if there is one. True when nothing of it is left. */
export async function retireRelaySignIn(sql: Sql, vault: Vault | undefined, fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<boolean> {
  if (sql.exec(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sealed'`).toArray().length === 0) return true;
  const row = sql.exec(`SELECT value FROM sealed WHERE name = 'tokens'`).toArray()[0];
  if (row) {
    // Without the vault it was sealed with, the token can't be read, so it can't be revoked: keep it for when it can.
    if (!vault) return false;
    const text = await vault.open("google:tokens", String(row.value));
    const refresh = text === undefined ? undefined : (JSON.parse(text) as { refresh?: unknown }).refresh;
    if (typeof refresh === "string" && refresh) {
      const res = await fetcher(REVOKE, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refresh }) }).catch(() => undefined);
      if (!res || (!res.ok && res.status !== 400)) return false;
    }
  }
  sql.exec(`DELETE FROM sealed WHERE name IN ('tokens', 'pending', 'client')`);
  return true;
}
