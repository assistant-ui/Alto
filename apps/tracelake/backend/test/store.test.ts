// node --experimental-transform-types --test apps/tracelake/backend/test/*.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { constants, zstdCompressSync } from "node:zlib";
import { decompress } from "fzstd";
import { Refusal, Store, type Blobs } from "../src/store.ts";

const MACHINE = "alice-mbp";
const AGENT = "claude-code";
const PATH = "-Users-alice-proj/0b6f3c52-8d0e-4c1a-9f7e-2a4b6c8d0e1f.jsonl";
const alice = { user: "did:plc:alice", owner: false };
const bob = { user: "did:plc:bob", owner: false };
const owner = { user: "did:plc:owner", owner: true };

const sqlOver = (db: DatabaseSync) => (query: string, ...bindings: unknown[]) => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[];

/** env.appos.blobs as the store uses it: each blob its parts, in memory. */
function memoryBlobs(): Blobs & { bytes(key: string): Uint8Array } {
  const all = new Map<string, Uint8Array[]>();
  const stat = (parts: Uint8Array[]) => ({ size: parts.reduce((n, p) => n + p.length, 0), parts: parts.length });
  return {
    async put(key, bytes, options) {
      const parts = options?.append ? [...(all.get(key) ?? []), bytes] : [bytes];
      all.set(key, parts);
      return stat(parts);
    },
    head: (key) => (all.has(key) ? stat(all.get(key)!) : null),
    async get() {
      return null;
    },
    async delete(key) {
      return all.delete(key);
    },
    bytes(key) {
      return decompress(Buffer.concat(all.get(key) ?? []));
    },
  };
}

const frame = (text: string) => new Uint8Array(zstdCompressSync(Buffer.from(text), { params: { [constants.ZSTD_c_contentSizeFlag]: 1 } }));
const keyOf = (machine: string, agent: string, path: string) => `f${createHash("sha256").update(`${machine}\n${agent}\n${path}`).digest("hex").slice(0, 40)}`;
const at = (offset: number) => ({ machine: MACHINE, agent: AGENT, path: PATH, offset });
const notYours = (e: unknown) => e instanceof Refusal && e.code === "not-yours" && e.status === 403;

const ALICE = '{"type":"user","message":{"role":"user","content":"hi"}}\n';
const BOB = '{"type":"user","message":{"role":"user","content":"made up"}}\n';

test("another editor can't replace or extend a session someone else imported", async () => {
  const store = new Store(sqlOver(new DatabaseSync(":memory:")));
  const blobs = memoryBlobs();
  assert.deepEqual(await store.append(blobs, at(0), frame(ALICE), alice), { size: ALICE.length });

  await assert.rejects(store.append(blobs, at(0), frame(BOB), bob), notYours);
  await assert.rejects(store.append(blobs, at(ALICE.length), frame(BOB), bob), notYours);

  assert.equal(new TextDecoder().decode(blobs.bytes(keyOf(MACHINE, AGENT, PATH))), ALICE);
  assert.equal(store.held(MACHINE)[0]!.size, ALICE.length);
});

test("the importer extends and replaces their own file; the file's owner may replace it and it stays theirs", async () => {
  const store = new Store(sqlOver(new DatabaseSync(":memory:")));
  const blobs = memoryBlobs();
  await store.append(blobs, at(0), frame(ALICE), alice);
  assert.deepEqual(await store.append(blobs, at(ALICE.length), frame(ALICE), alice), { size: 2 * ALICE.length });
  assert.deepEqual(await store.append(blobs, at(0), frame(ALICE), alice), { size: ALICE.length });

  assert.deepEqual(await store.append(blobs, at(0), frame(BOB), owner), { size: BOB.length });
  assert.deepEqual(await store.append(blobs, at(0), frame(ALICE), alice), { size: ALICE.length });
  await assert.rejects(store.append(blobs, at(0), frame(BOB), bob), notYours);
});

test("a file imported before importers were kept goes to the next one who imports it", async () => {
  const db = new DatabaseSync(":memory:");
  // The files table as Tracelake made it before it kept importers.
  db.exec(`CREATE TABLE files (
    key TEXT PRIMARY KEY, machine TEXT NOT NULL, agent TEXT NOT NULL, path TEXT NOT NULL, session TEXT NOT NULL, role TEXT NOT NULL,
    size INTEGER NOT NULL, stored INTEGER NOT NULL, frames INTEGER NOT NULL, tail BLOB NOT NULL, tail_hash TEXT NOT NULL,
    summary TEXT, carry BLOB, skip INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL,
    UNIQUE (machine, agent, path))`);
  db.prepare(`INSERT INTO files (key, machine, agent, path, session, role, size, stored, frames, tail, tail_hash, updated) VALUES (?, ?, ?, ?, ?, 'main', 0, 0, 0, ?, '', 0)`).run(
    keyOf(MACHINE, AGENT, PATH), MACHINE, AGENT, PATH, PATH.split("/")[1]!.slice(0, -6), new Uint8Array(),
  );
  const store = new Store(sqlOver(db));
  const blobs = memoryBlobs();

  assert.deepEqual(await store.append(blobs, at(0), frame(ALICE), alice), { size: ALICE.length });
  await assert.rejects(store.append(blobs, at(0), frame(BOB), bob), notYours);
});
