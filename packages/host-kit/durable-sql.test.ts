// node --test packages/host-kit/durable-sql.test.ts
// ctx.storage's kv over node:sqlite (durable-sql.ts): kept in the database, as a Durable Object keeps it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { durableStorage } from "./durable-sql.ts";

const dir = mkdtempSync(join(tmpdir(), "durable-sql-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("kv values are kept in the database, structured-cloned, and outlive the connection", () => {
  const file = join(dir, "kept.sqlite");
  const db = new DatabaseSync(file);
  const storage = durableStorage(db);
  const at = new Date(0);
  storage.kv.put("note", { text: "hi", at, bytes: new Uint8Array([1, 2]) });
  storage.kv.put("rev", 1);
  storage.kv.put("rev", 2);
  assert.equal(storage.kv.delete("gone"), false);
  storage.kv.put("gone", true);
  assert.equal(storage.kv.delete("gone"), true);
  db.close();

  const again = durableStorage(new DatabaseSync(file));
  assert.deepEqual(again.kv.get("note"), { text: "hi", at, bytes: new Uint8Array([1, 2]) });
  assert.equal(again.kv.get("rev"), 2);
  assert.equal(again.kv.get("gone"), undefined);
});

test("a kv write inside a transactionSync that throws is rolled back with it", () => {
  const db = new DatabaseSync(":memory:");
  const storage = durableStorage(db);
  storage.kv.put("rev", 1);
  assert.throws(() =>
    storage.transactionSync(() => {
      storage.kv.put("rev", 2);
      throw new Error("no");
    }),
  );
  assert.equal(storage.kv.get("rev"), 1);
  storage.kv.put("rev", 3);
  assert.equal(storage.kv.get("rev"), 3);
});

test("kv writes count as the file's writes (total_changes, what the wrapper's __apposWrites reads)", () => {
  const storage = durableStorage(new DatabaseSync(":memory:"));
  const writes = () => storage.sql.exec("SELECT total_changes() AS n").one().n;
  const before = writes();
  storage.kv.put("a", 1);
  storage.kv.get("a");
  assert.equal(writes(), Number(before) + 1);
});
