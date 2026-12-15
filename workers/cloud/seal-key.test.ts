// node --test workers/cloud/seal-key.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { appSealKey } from "./seal-key.ts";

const master = crypto.getRandomValues(new Uint8Array(32));
const MAIL = "did:web:example.com:apps:mail";
const CALENDAR = "did:web:example.com:apps:calendar";

test("each app gets its own sealing key, the same on every start", async () => {
  const mail = await appSealKey(master, MAIL, "u1");
  assert.match(mail, /^[A-Za-z0-9_-]{43}$/);
  // A restart derives it again from the same master: the same key.
  assert.equal(await appSealKey(new Uint8Array(master), MAIL, "u1"), mail);
  assert.notEqual(await appSealKey(master, CALENDAR, "u1"), mail);
  assert.notEqual(await appSealKey(master, MAIL, "u2"), mail);
  // No app's DID and owner run together into another's.
  assert.notEqual(await appSealKey(master, `${MAIL}\nu`, "1"), mail);
  assert.notEqual(await appSealKey(crypto.getRandomValues(new Uint8Array(32)), MAIL, "u1"), mail);
});

test("a short master secret is refused", async () => {
  await assert.rejects(appSealKey(new Uint8Array(16), MAIL, "u1"));
});
