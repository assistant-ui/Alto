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

test("a query of several statements runs each in turn, as a Durable Object does: the cursor is the last one's", () => {
  const { sql } = durableStorage(new DatabaseSync(":memory:"));
  assert.deepEqual(sql.exec("CREATE TABLE a (x); CREATE TABLE b (y); INSERT INTO b VALUES (1); SELECT y FROM b").toArray(), [{ y: 1 }]);
  assert.deepEqual(sql.exec("INSERT INTO a VALUES (2); SELECT x FROM a WHERE x = ?", 2).toArray(), [{ x: 2 }]);
  // A trigger's body has semicolons of its own.
  sql.exec("CREATE TRIGGER t AFTER INSERT ON a BEGIN INSERT INTO b VALUES (100); END; INSERT INTO a VALUES (3)");
  assert.equal(sql.exec("SELECT count(*) AS n FROM b WHERE y = 100").one().n, 1);
  assert.throws(() => sql.exec("INSERT INTO a VALUES (?); SELECT 1", 4), { message: "When executing multiple SQL statements in a single call, only the last statement can have parameters." });
  // One that fails keeps the ones before it.
  assert.throws(() => sql.exec("INSERT INTO a VALUES (5); INSERT INTO nope VALUES (1)"), /no such table: nope/);
  assert.equal(sql.exec("SELECT count(*) AS n FROM a WHERE x = 5").one().n, 1);
});

test("transactionSync nests: an inner one that throws rolls back only its own writes", () => {
  const storage = durableStorage(new DatabaseSync(":memory:"));
  storage.sql.exec("CREATE TABLE t (x)");
  const kept = storage.transactionSync(() => {
    storage.sql.exec("INSERT INTO t VALUES (1)");
    assert.throws(() =>
      storage.transactionSync(() => {
        storage.sql.exec("INSERT INTO t VALUES (2)");
        throw new Error("no");
      }),
    );
    return storage.transactionSync(() => storage.sql.exec("SELECT x FROM t").toArray());
  });
  assert.deepEqual(kept, [{ x: 1 }]);
  assert.deepEqual(storage.sql.exec("SELECT x FROM t").toArray(), [{ x: 1 }]);
});

test("a cursor is read once, whichever way: next(), iteration, raw() and toArray() take the rows left", () => {
  const { sql } = durableStorage(new DatabaseSync(":memory:"));
  const rows = () => sql.exec("SELECT 1 AS a, 'x' AS b UNION ALL SELECT 2, 'y' UNION ALL SELECT 3, 'z'");
  const c = rows();
  assert.deepEqual(c.columnNames, ["a", "b"]);
  assert.deepEqual(c.next(), { done: false, value: { a: 1, b: "x" } });
  assert.deepEqual([...c.raw()], [[2, "y"], [3, "z"]]);
  assert.deepEqual(c.toArray(), []);
  assert.equal(c.next().done, true);
  assert.deepEqual([...rows()], [{ a: 1, b: "x" }, { a: 2, b: "y" }, { a: 3, b: "z" }]);
});

test("kv values are stored as workerd stores them, byte for byte, and read back from workerd's bytes", () => {
  // _cf_KV rows a Durable Object wrote in workerd 1.20261207.1 (Miniflare), as hex.
  const workerd: [string, unknown, string][] = [
    ["bytes", new Uint8Array([1, 2, 3]), "FF0F42030102035642000300"],
    ["date", new Date(0), "FF0F440000000000000000"],
    ["map", new Map([["a", 1]]), "FF0F3B22016149023A02"],
    ["nested", { text: "hi", bytes: new Uint8Array([9]), list: [1, "two", null] }, "FF0F6F2204746578742202686922056279746573420109564200010022046C69737441034902220374776F302400037B03"],
  ];
  const db = new DatabaseSync(":memory:");
  const storage = durableStorage(db);
  const hex = (key: string) => (db.prepare("SELECT hex(value) AS hex FROM _cf_KV WHERE key = ?").get(key) as { hex: string }).hex;
  for (const [key, value, bytes] of workerd) {
    storage.kv.put(key, value);
    assert.equal(hex(key), bytes, key);
    db.prepare("INSERT INTO _cf_KV VALUES (?, unhex(?)) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(`from-workerd-${key}`, bytes);
    assert.deepEqual(storage.kv.get(`from-workerd-${key}`), value, key);
  }
});
