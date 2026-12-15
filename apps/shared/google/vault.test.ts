// node --test apps/shared/google/vault.test.ts
// Mail keeps what it read sealed, with the publisher's vault key or else the host's sealing key (env.appos.sealKey());
// what a file sealed keeps opening when the publisher's key comes or goes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Vault } from "./vault.ts";

const FILE = "Mail:home:u1";
const SALT = "appos-mail-vault-v1";
const hostKey = "h".repeat(43);
const publisherKey = "p".repeat(48);
const host = { sealKey: async () => hostKey };

test("a file's vault opens only in that file, after a restart too", async () => {
  const vault = await Vault.forApp(undefined, host, FILE, SALT);
  assert.ok(vault, "the host's sealing key gives a vault");
  const sealed = await vault.seal("kept:list", "the inbox");
  assert.ok(!sealed.includes("the inbox"), "sealed at rest");
  assert.equal(await (await Vault.forApp(undefined, host, FILE, SALT))!.open("kept:list", sealed), "the inbox");
  assert.equal(await (await Vault.forApp(undefined, host, "Mail:home:u2", SALT))!.open("kept:list", sealed), undefined);
});

test("no publisher key and no host key: no vault", async () => {
  assert.equal(await Vault.forApp(undefined, {}, FILE, SALT), undefined);
  assert.equal(await Vault.forApp(undefined, { sealKey: async () => undefined }, FILE, SALT), undefined);
});

test("the publisher's key seals when set; what either key sealed keeps opening", async () => {
  const byPublisher = await Vault.open([publisherKey], FILE, SALT);
  const sealedBefore = await byPublisher!.seal("google:client", "kept with the publisher's key");
  const both = await Vault.forApp(publisherKey, host, FILE, SALT);
  // An install sealed with the publisher's key still opens, and new values are still sealed with it.
  assert.equal(await both!.open("google:client", sealedBefore), "kept with the publisher's key");
  assert.equal(await byPublisher!.open("google:x", await both!.seal("google:x", "new")), "new");
  // A file sealed with the host's key keeps opening after the publisher sets one.
  const byHost = await Vault.forApp(undefined, host, FILE, SALT);
  assert.equal(await both!.open("google:client", await byHost!.seal("google:client", "kept with the host's key")), "kept with the host's key");
  // Bound to its purpose.
  assert.equal(await both!.open("google:tokens", sealedBefore), undefined);
});

test("a sealKey() that fails is an error, and the next call tries again", async () => {
  let calls = 0;
  const flaky = { sealKey: async () => (++calls === 1 ? Promise.reject(new Error("down")) : hostKey) };
  await assert.rejects(Vault.forApp(undefined, flaky, FILE, SALT), /down/);
  calls = 0;
  const vault = Vault.kept(() => Vault.forApp(undefined, flaky, FILE, SALT));
  await assert.rejects(vault(), /down/);
  const opened = await vault();
  assert.ok(opened, "the retry opens the vault");
  assert.equal(await vault(), opened, "and keeps it");
  assert.equal(calls, 2);
});
