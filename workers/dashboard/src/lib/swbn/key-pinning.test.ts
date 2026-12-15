// node --test workers/dashboard/src/lib/swbn/key-pinning.test.ts
// Which DIDs pin keys (docs/01-spec/02-signing.md, "Changing keys"): a did:web trusts whatever key its document lists
// now, a did:key is its one key, and only a did:plc keeps the keys that first signed it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asTrust, checkIdentity, didKeyFor, IdentityError, KeysChangedError, type VerifiedIdentity } from "./identity.ts";
import { formatKey } from "./keys.ts";

const newKey = () => {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return { key: formatKey({ type: "ed25519", raw }), multikey: didKeyFor(raw).slice("did:key:".length), did: didKeyFor(raw) };
};
const OLD = newKey();
const NEW = newKey();

const WEB = "did:web:example.com:apps:braindump";
const PLC = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";

/** A did:web document that lists `keys` in assertionMethod. */
const webDoc = (...keys: { multikey: string }[]) => ({
  id: WEB,
  verificationMethod: keys.map((k, i) => ({ id: `${WEB}#k${i}`, type: "Multikey", controller: WEB, publicKeyMultibase: k.multikey })),
  assertionMethod: keys.map((_, i) => `${WEB}#k${i}`),
});
const plcDoc = (k: { multikey: string }) => ({
  id: PLC,
  verificationMethod: [{ id: `${PLC}#appos`, type: "Multikey", controller: PLC, publicKeyMultibase: k.multikey }],
});
const serve = (doc: object) => async () => new Response(JSON.stringify(doc), { headers: { "content-type": "application/did+json" } });

/** What a device stored for an app signed by `key`, back when every DID's keys were pinned. */
const stored = (id: string, method: VerifiedIdentity["method"], key: string, keysChanged = false): VerifiedIdentity => ({
  id,
  method,
  signers: [key],
  keys: [key],
  pinnedKeys: [key],
  keysChanged,
  verifiedAt: Date.now() - 1000,
});

test("did:web: a new key its document lists is accepted, with nothing to note", async () => {
  const next = await checkIdentity(WEB, [NEW.key], { previous: stored(WEB, "web", OLD.key), fetcher: serve(webDoc(NEW)) });
  assert.deepEqual(next.pinnedKeys, [NEW.key]);
  assert.equal(next.keysChanged, false);
});

test("did:web: a pin stored from before no longer blocks, and its old keys-changed note goes", async () => {
  const kept = asTrust({ identity: stored(WEB, "web", OLD.key, true) })!.identity!;
  assert.equal(kept.keysChanged, false);
  const next = await checkIdentity(WEB, [NEW.key], { previous: kept, fetcher: serve(webDoc(NEW)) });
  assert.deepEqual(next.signers, [NEW.key]);
  // A takeover is never needed, so never asked for: the same answer without one.
  assert.deepEqual(next.pinnedKeys, [NEW.key]);
});

test("did:web: a key the document no longer lists still signs nothing", async () => {
  await assert.rejects(checkIdentity(WEB, [OLD.key], { previous: stored(WEB, "web", OLD.key), fetcher: serve(webDoc(NEW)) }), (e) => e instanceof IdentityError && !(e instanceof KeysChangedError));
});

test("did:key: only its own key signs it", async () => {
  const ok = await checkIdentity(OLD.did, [OLD.key], { previous: stored(OLD.did, "key", OLD.key) });
  assert.deepEqual(ok.pinnedKeys, [OLD.key]);
  await assert.rejects(checkIdentity(OLD.did, [NEW.key], { previous: stored(OLD.did, "key", OLD.key) }), IdentityError);
});

test("did:plc: a new key is still refused unless a pinned key endorses it", async () => {
  const previous = stored(PLC, "plc", OLD.key);
  await assert.rejects(checkIdentity(PLC, [NEW.key], { previous, fetcher: serve(plcDoc(NEW)) }), KeysChangedError);
  const rotated = await checkIdentity(PLC, [NEW.key, OLD.key], { previous, fetcher: serve(plcDoc(NEW)) });
  assert.deepEqual(rotated.pinnedKeys, [NEW.key]);
  assert.equal(rotated.keysChanged, true);
  const kept = asTrust({ identity: { ...previous, keysChanged: true } })!.identity!;
  assert.equal(kept.keysChanged, true);
});
