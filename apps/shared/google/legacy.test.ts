// node --test apps/shared/google/legacy.test.ts
// The sign-in Mail and Calendar kept themselves before the host's: revoked at Google and deleted on first use.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { retireRelaySignIn } from "./legacy.ts";
import { Vault } from "./vault.ts";

const FILE = "Mail:home:u1";
const SALT = "appos-mail-vault-v1";
const host = { sealKey: async () => "h".repeat(43) };

/** A file's SQLite as the old Mail left it: its `sealed` table with a sign-in, its client and one in progress. */
async function oldFile(vault: Vault) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE sealed (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const put = async (name: string, value: unknown) => db.prepare(`INSERT INTO sealed (name, value) VALUES (?, ?)`).run(name, await vault.seal(`google:${name}`, JSON.stringify(value)));
  await put("tokens", { refresh: "rt-old", access: "at-old", expires: 0, account: "simon@example.com" });
  await put("client", { id: "id", secret: "secret" });
  await put("pending", { verifier: "v", state: "s", at: 0 });
  // As a Durable Object's exec: the statement runs at once, toArray reads what it gave.
  const sql = {
    exec: (q: string, ...b: unknown[]) => {
      const st = db.prepare(q);
      const rows = st.columns().length ? (st.all(...(b as never[])) as Record<string, unknown>[]) : (st.run(...(b as never[])), []);
      return { toArray: () => rows };
    },
  };
  return { db, sql, rows: () => db.prepare(`SELECT name FROM sealed`).all().length };
}

const revokes = (status: number) => {
  const calls: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    assert.equal(url, "https://oauth2.googleapis.com/revoke");
    calls.push(new URLSearchParams(String(init.body)).get("token")!);
    return new Response("{}", { status });
  }) as typeof fetch;
  return { calls, fetcher };
};

test("the old refresh token is revoked at Google, then everything of the old sign-in is deleted", async () => {
  const vault = (await Vault.forApp(undefined, host, FILE, SALT))!;
  const file = await oldFile(vault);
  const google = revokes(200);
  assert.equal(await retireRelaySignIn(file.sql, vault, google.fetcher), true);
  assert.deepEqual(google.calls, ["rt-old"]);
  assert.equal(file.rows(), 0);
  // Next time: nothing to do, nothing sent.
  assert.equal(await retireRelaySignIn(file.sql, vault, google.fetcher), true);
  assert.equal(google.calls.length, 1);
});

test("a revoke Google can't take now is tried again; one it refuses as gone counts", async () => {
  const vault = (await Vault.forApp(undefined, host, FILE, SALT))!;
  const file = await oldFile(vault);
  assert.equal(await retireRelaySignIn(file.sql, vault, revokes(503).fetcher), false);
  assert.equal(file.rows(), 3, "kept for the next try");
  assert.equal(await retireRelaySignIn(file.sql, vault, revokes(400).fetcher), true);
  assert.equal(file.rows(), 0);
});

test("without the vault it was sealed with, nothing is deleted unrevoked; a file with no old sign-in is done", async () => {
  const file = await oldFile((await Vault.forApp(undefined, host, FILE, SALT))!);
  assert.equal(await retireRelaySignIn(file.sql, undefined, revokes(200).fetcher), false);
  assert.equal(file.rows(), 3);
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (q: string) => ({ toArray: () => db.prepare(q).all() as Record<string, unknown>[] }) };
  assert.equal(await retireRelaySignIn(sql, undefined, revokes(200).fetcher), true);
});
