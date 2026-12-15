// node --test packages/host-kit/dbat.test.ts
// DBAT as the host kit carries it to hosts (nomOS): the record and the app tokens (workers/cloud/dbat-record.ts).
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { DBAT_TABLES, DBAT_TOKEN_S, DbatRecord, checkingSessions, closeBroker, mintFor, openBroker, verifyDbatToken, type DbatSql, type Requester } from "../../workers/cloud/dbat-record.ts";
import { generatePlatformKey, importSigningKey, importVerifyingKey } from "../../workers/cloud/token.ts";

const ISS = "https://home.example";
const SHELL = "https://shell.example";
const DID = "did:web:example.com:apps:mail";
const APP: Requester = { did: DID, chain: "c".repeat(43), origin: "https://abc.apps.auiusercontent.com", shell: SHELL };

function sqlite(): DbatSql {
  const db = new DatabaseSync(":memory:");
  for (const t of DBAT_TABLES) db.exec(t);
  return {
    exec(q, ...b) {
      const st = db.prepare(q);
      const rows = /^\s*select/i.test(q) ? (st.all(...(b as never[])) as Record<string, unknown>[]) : (st.run(...(b as never[])), []);
      return { toArray: () => rows };
    },
  };
}

/** A host's record that lets one shell in another way (as nomOS: a shell connected over appos-host/v1). */
class HostRecord extends DbatRecord {
  override approved(origin: string): boolean {
    return origin === SHELL || super.approved(origin);
  }
}

async function setup() {
  const rec = new HostRecord(sqlite());
  const store = () => rec;
  const k = await generatePlatformKey();
  const signing = await importSigningKey(k.kid, k.privateJwk);
  const verifying = await importVerifyingKey(k.kid, k.publicJwk);
  const broker = await openBroker(store, "simon", "ses_1");
  const mint = (via: "broker" | "refresh", cookie: string, requester: Requester = APP, now?: number) =>
    mintFor(store, signing, { via, cookie, requester, issuer: ISS, ownShell: false }, now);
  return { rec, verifying, broker, mint };
}

test("a token names its issuer, the app's DID and the origin it went to, and lives at most 10 minutes", async () => {
  const { verifying, broker, mint } = await setup();
  const r = await mint("broker", broker);
  assert.ok(r.ok);
  const c = await verifyDbatToken(r.token, [verifying], [ISS]);
  assert.equal(c.iss, ISS);
  assert.equal(c.aud, DID);
  assert.equal(c.origin, APP.origin);
  assert.equal(c.sub, "simon");
  assert.equal(c.scope, "app");
  assert.ok(c.exp - c.iat <= DBAT_TOKEN_S && DBAT_TOKEN_S <= 600);
  await assert.rejects(verifyDbatToken(r.token, [verifying], ["https://other.example"]), /issuer/);
  // Expired: past its exp and the clock skew the check allows (token.ts SKEW_S, at most a few minutes).
  await assert.rejects(verifyDbatToken(r.token, [verifying], [ISS], (c.exp + 600) * 1000), /expired/);
  // Another key's signature.
  const other = await generatePlatformKey();
  await assert.rejects(verifyDbatToken(r.token, [await importVerifyingKey(other.kid, other.publicJwk)], [ISS]));
});

test("a shell's own token is never an app's", async () => {
  const { verifying, broker, mint } = await setup();
  const r = await mint("broker", broker, { client_id: `${SHELL}/oauth-client.json`, origin: SHELL });
  assert.ok(r.ok);
  await assert.rejects(verifyDbatToken(r.token, [verifying], [ISS]), /app's token/);
});

test("a refresh cookie works once; used again it revokes its family, the newer cookie with it", async () => {
  const { broker, mint } = await setup();
  const first = await mint("broker", broker);
  assert.ok(first.ok);
  const second = await mint("refresh", first.refresh);
  assert.ok(second.ok);
  assert.deepEqual(await mint("refresh", first.refresh), { ok: false, error: "no_refresh" });
  // The family is gone: the real broker's newer cookie fails too.
  assert.deepEqual(await mint("refresh", second.refresh), { ok: false, error: "no_refresh" });
});

test("a refresh cookie works only in the shell it was made in", async () => {
  const { broker, mint } = await setup();
  const first = await mint("broker", broker);
  assert.ok(first.ok);
  assert.deepEqual(await mint("refresh", first.refresh, { ...APP, shell: "https://evil.example" }), { ok: false, error: "wrong_origin" });
});

test("an unapproved shell gets consent_required until the person lets it in", async () => {
  const { rec, broker, mint } = await setup();
  const other = { ...APP, shell: "https://other-shell.example" };
  assert.deepEqual(await mint("broker", broker, other), { ok: false, error: "consent_required" });
  rec.approve(other.shell);
  assert.equal((await mint("broker", broker, other)).ok, true);
});

test("signing out ends the broker cookie and its refresh families", async () => {
  const { rec, broker, mint } = await setup();
  const first = await mint("broker", broker);
  assert.ok(first.ok);
  const { createHash } = await import("node:crypto");
  rec.close(createHash("sha256").update(broker.split(".")[4]!).digest("base64url"));
  assert.deepEqual(await mint("broker", broker), { ok: false, error: "login_required" });
  assert.deepEqual(await mint("refresh", first.refresh), { ok: false, error: "login_required" });
});

test("a sign-in that ends elsewhere (revoked, expired) ends its broker cookies and refresh families at the next mint", async () => {
  const rec = new HostRecord(sqlite());
  const ended = new Set<string>();
  const store = () => checkingSessions(rec, async (sid) => !ended.has(sid));
  const key = await generatePlatformKey();
  const signing = await importSigningKey(key.kid, key.privateJwk);
  const mint = (via: "broker" | "refresh", cookie: string) => mintFor(store, signing, { via, cookie, requester: APP, issuer: ISS, ownShell: false });
  const gone = await openBroker(store, "simon", "ses_gone");
  const kept = await openBroker(store, "simon", "ses_kept");
  const first = await mint("broker", gone);
  assert.ok(first.ok);
  ended.add("ses_gone");
  assert.deepEqual(await mint("refresh", first.refresh), { ok: false, error: "login_required" });
  assert.deepEqual(await mint("broker", gone), { ok: false, error: "login_required" });
  // Ended for good, even were the check to pass again; another sign-in's broker is untouched.
  ended.delete("ses_gone");
  assert.deepEqual(await mint("broker", gone), { ok: false, error: "login_required" });
  assert.ok((await mint("broker", kept)).ok);
  // A check that can't run signs nobody out.
  const flaky = () => checkingSessions(rec, async () => { throw new Error("down"); });
  assert.ok((await mintFor(flaky, signing, { via: "broker", cookie: kept, requester: APP, issuer: ISS, ownShell: false })).ok);
});

test("sign-out (the cloud's /api/auth/logout, endBrokerCookie) ends the sign-in's broker cookies and refresh families", async () => {
  const rec = new HostRecord(sqlite());
  const store = () => rec;
  const k = await generatePlatformKey();
  const signing = await importSigningKey(k.kid, k.privateJwk);
  const broker = await openBroker(store, "simon", "ses_out");
  const r = await mintFor(store, signing, { via: "broker", cookie: broker, requester: APP, issuer: ISS, ownShell: false });
  assert.ok(r.ok);
  await closeBroker(store, broker);
  assert.deepEqual(await mintFor(store, signing, { via: "refresh", cookie: r.refresh, requester: APP, issuer: ISS, ownShell: false }), { ok: false, error: "login_required" });
  assert.deepEqual(await mintFor(store, signing, { via: "broker", cookie: broker, requester: APP, issuer: ISS, ownShell: false }), { ok: false, error: "login_required" });
});
