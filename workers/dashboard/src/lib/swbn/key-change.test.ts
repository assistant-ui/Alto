// node --test workers/dashboard/src/lib/swbn/key-change.test.ts
// No key is pinned (docs/01-spec/02-signing.md, "Changing keys"): a did:web or did:plc runs when a key its document
// lists now signed it, and a did:key is its one key. Trust kept from before, with the pins it carried, still opens.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asTrust, checkIdentity, didKeyFor, IdentityError } from "./identity.ts";
import { formatKey } from "./keys.ts";

const newKey = () => {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return { key: formatKey({ type: "ed25519", raw }), multikey: didKeyFor(raw).slice("did:key:".length), did: didKeyFor(raw) };
};
const OLD = newKey();
const NEW = newKey();

const WEB = "did:web:example.com:apps:braindump";
const PLC = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";

const webDoc = (k: { multikey: string }) => ({
  id: WEB,
  verificationMethod: [{ id: `${WEB}#appos`, type: "Multikey", controller: WEB, publicKeyMultibase: k.multikey }],
  assertionMethod: [`${WEB}#appos`],
});
const plcDoc = (k: { multikey: string }) => ({
  id: PLC,
  verificationMethod: [{ id: `${PLC}#appos`, type: "Multikey", controller: PLC, publicKeyMultibase: k.multikey }],
});
const serve = (doc: object) => async () => new Response(JSON.stringify(doc), { headers: { "content-type": "application/did+json" } });

/** Trust a device kept for an app signed by `key`, as stored before no key was pinned. */
const keptBefore = (id: string, method: string, key: string) => ({
  identity: { id, method, signers: [key], keys: [key], pinnedKeys: [key], keysChanged: true, verifiedAt: Date.now() - 1000 },
});

for (const [id, doc] of [[WEB, webDoc], [PLC, plcDoc]] as const) {
  test(`${id.slice(0, 7)}: a new key its document lists is accepted`, async () => {
    const next = await checkIdentity(id, [NEW.key], { fetcher: serve(doc(NEW)) });
    assert.deepEqual(next.signers, [NEW.key]);
    assert.deepEqual(next.keys, [NEW.key]);
  });

  test(`${id.slice(0, 7)}: a key the document no longer lists signs nothing`, async () => {
    await assert.rejects(checkIdentity(id, [OLD.key], { fetcher: serve(doc(NEW)) }), IdentityError);
  });

  test(`${id.slice(0, 7)}: trust kept with a pin from before still reads, its pins dropped`, () => {
    const kept = asTrust(keptBefore(id, id.slice(4, 7), OLD.key))?.identity;
    assert.ok(kept);
    assert.deepEqual(Object.keys(kept).sort(), ["id", "keys", "method", "signers", "verifiedAt"]);
  });
}

test("did:key: only its own key signs it", async () => {
  assert.deepEqual((await checkIdentity(OLD.did, [OLD.key])).keys, [OLD.key]);
  await assert.rejects(checkIdentity(OLD.did, [NEW.key]), IdentityError);
});
