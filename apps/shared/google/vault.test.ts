// node --test apps/shared/google/vault.test.ts
// Mail and Calendar keep a person's own Google client (BYOC) on a host where the publisher set no vault key, with the
// host's sealing key (env.appos.sealKey()); what a file sealed keeps opening when the publisher's key comes or goes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { GoogleAccount, type GoogleApp } from "./account.ts";
import { Vault } from "./vault.ts";

const GMAIL: GoogleApp = {
  app: "Mail",
  service: "Gmail",
  scope: "https://www.googleapis.com/auth/gmail.readonly",
  api: "https://gmail.googleapis.com/gmail/v1/users/me",
  vaultKey: "MAIL_VAULT_KEY",
  whoami: { path: "/profile", field: "emailAddress" },
  notFound: "No such message.",
};
const FILE = "Mail:home:u1";
const SALT = "appos-mail-vault-v1";
const CLIENT_ID = "1234567890-abcdefghijklmnop.apps.googleusercontent.com";
const hostKey = "h".repeat(43);
const publisherKey = "p".repeat(48);
const host = { sealKey: async () => hostKey };

const memoryStore = () => {
  const rows = new Map<string, string>();
  return { rows, get: (n: string) => rows.get(n), set: (n: string, v: string) => void rows.set(n, v), delete: (n: string) => void rows.delete(n) };
};

test("Mail keeps a BYO client on a host with no MAIL_VAULT_KEY", async () => {
  const store = memoryStore();
  const vault = await Vault.forApp(undefined, host, FILE, SALT);
  assert.ok(vault, "the host's sealing key gives a vault");
  await new GoogleAccount(GMAIL, store, vault).setClient(CLIENT_ID, "GOCSPX-secret-value");
  assert.ok(!store.rows.get("client")!.includes("GOCSPX"), "the secret is sealed at rest");
  // A restart: a new vault from the same host key opens it.
  const again = new GoogleAccount(GMAIL, store, await Vault.forApp(undefined, host, FILE, SALT));
  assert.deepEqual(await again.status(), { client: { id: CLIENT_ID } });
  // Another file's vault doesn't.
  const other = new GoogleAccount(GMAIL, store, await Vault.forApp(undefined, host, "Mail:home:u2", SALT));
  assert.deepEqual(await other.status(), {});
});

test("no publisher key and no host key: no vault, and Mail says so", async () => {
  assert.equal(await Vault.forApp(undefined, {}, FILE, SALT), undefined);
  assert.equal(await Vault.forApp(undefined, { sealKey: async () => undefined }, FILE, SALT), undefined);
  const account = new GoogleAccount(GMAIL, memoryStore(), undefined);
  assert.deepEqual(await account.status(), { noVault: true });
  await assert.rejects(account.setClient(CLIENT_ID, "GOCSPX-secret-value"), { code: "no-vault" });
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
