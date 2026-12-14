// node --test workers/cloud/dbat-sessions.test.ts
// The cloud's check of the sign-in behind each DBAT token (dbat-sessions.ts cloudDbatStore, over the kit's record): in
// this host's own shell, a token whose request carries no sign-in, or another, ends the broker at once (an accounts
// session revoked elsewhere can't renew); in another site's shell, a sign-in not proved live for DBAT_SEEN_MS ends it.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { DBAT_TABLES, DbatRecord, mintFor, openBroker, parseBrokerCookie, type DbatSql, type Requester } from "./dbat-record.ts";
import { cloudDbatStore, DBAT_SEEN_MS, type SeenStore } from "./dbat-sessions.ts";
import { generatePlatformKey, importSigningKey } from "./token.ts";

const ISS = "https://appos.example";
const APP: Requester = { did: "did:web:example.com:apps:mail", chain: "c".repeat(43), origin: "https://abc.apps.auiusercontent.com", shell: ISS };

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

/** The DbatStore Durable Object's methods, over the kit's record and a map for dbat_seen. */
function personStore(): SeenStore & { seenMap: Map<string, number> } {
  const rec = new DbatRecord(sqlite());
  const seenMap = new Map<string, number>();
  return {
    seenMap,
    open: (hash, sid) => (rec.open(hash, sid), void seenMap.set(sid, Date.now())),
    close: (hash) => rec.close(hash),
    approve: (o) => rec.approve(o),
    approved: (o) => rec.approved(o),
    useRefresh: (...a) => rec.useRefresh(...a),
    useBroker: (...a) => rec.useBroker(...a),
    sidOf: (kind, key) => rec.sidOf(kind, key),
    endSession: (sid) => (rec.endSession(sid), void seenMap.delete(sid)),
    seen: (sid) => void seenMap.set(sid, Date.now()),
    seenAt: (sid) => seenMap.get(sid) ?? null,
  };
}

/** The record's key for a broker cookie: its secret's hash, as the record keeps it. */
async function brokerHash(cookie: string): Promise<string> {
  const secret = parseBrokerCookie(cookie)!.secret;
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))).toString("base64url");
}

async function setup() {
  const person = personStore();
  const key = await generatePlatformKey();
  const signing = await importSigningKey(key.kid, key.privateJwk);
  const broker = await openBroker(() => person, "simon", "ses_1");
  // The person let this shell in (another site's shell asks first; the host's own never does).
  person.approve(ISS);
  const mint = (cookie: string, current: string | null | undefined, now?: () => number, via: "broker" | "refresh" = "broker") =>
    mintFor(() => cloudDbatStore(person, current, now), signing, { via, cookie, requester: APP, issuer: ISS, ownShell: current !== undefined });
  return { person, broker, mint };
}

test("own shell: the request's own sign-in keeps the broker going, and proves it live", async () => {
  const { person, broker, mint } = await setup();
  person.seenMap.set("ses_1", 0);
  const r = await mint(broker, "ses_1");
  assert.ok(r.ok);
  assert.ok(person.seenMap.get("ses_1")! > 0);
});

test("own shell: a sign-in revoked at accounts (none on the request, or another) ends the broker at its next token", async () => {
  for (const current of [null, "ses_2"]) {
    const { broker, mint } = await setup();
    const first = await mint(broker, "ses_1");
    assert.ok(first.ok);
    assert.deepEqual(await mint(broker, current), { ok: false, error: "login_required" });
    // Ended for good: its refresh cookie and the broker cookie, even with the sign-in back on the request.
    assert.deepEqual(await mint(first.refresh, "ses_1", undefined, "refresh"), { ok: false, error: "login_required" });
    assert.deepEqual(await mint(broker, "ses_1"), { ok: false, error: "login_required" });
  }
});

test("another site's shell: a sign-in not proved for a day is refused, not ended, and a visit lets it go on", async () => {
  const { person, broker, mint } = await setup();
  const t0 = Date.now();
  assert.ok((await mint(broker, undefined, () => t0 + DBAT_SEEN_MS - 60_000)).ok);
  const later = () => t0 + DBAT_SEEN_MS + 60_000;
  assert.deepEqual(await mint(broker, undefined, later), { ok: false, error: "login_required" });
  // Not ended: the sign-in's record is still there, and a top-level visit (dbatSeen) proves it again.
  assert.equal(await person.sidOf("broker", await brokerHash(broker)), "ses_1");
  person.seenMap.set("ses_1", later());
  assert.ok((await mint(broker, undefined, later)).ok);
});

test("a broker from before the seen record counts as live, as before", async () => {
  const { person, broker, mint } = await setup();
  person.seenMap.clear();
  assert.ok((await mint(broker, undefined, () => Date.now() + 30 * DBAT_SEEN_MS)).ok);
});
