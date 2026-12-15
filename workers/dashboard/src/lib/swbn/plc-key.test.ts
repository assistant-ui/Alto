// node --test workers/dashboard/src/lib/swbn/plc-key.test.ts
// A did:plc app's signing key is the one Ed25519 "<did>#appos" in verificationMethod, controlled by the DID: plc.directory
// writes no assertionMethod (docs/01-spec/02-signing.md, "A PLC key"). A did:web still takes only assertionMethod.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkIdentity, didKeyFor, keysFromDidDocument } from "./identity.ts";
import { formatKey } from "./keys.ts";

const DID = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const raw = crypto.getRandomValues(new Uint8Array(32));
const KEY = formatKey({ type: "ed25519", raw });
const multikey = didKeyFor(raw).slice("did:key:".length);
const appos = { id: `${DID}#appos`, type: "Multikey", controller: DID, publicKeyMultibase: multikey };

/** As https://plc.directory/<did> serves it: the atproto secp256k1 key, a PDS, no assertionMethod. */
function plcDocument(...extra: object[]) {
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1", "https://w3id.org/security/suites/secp256k1-2019/v1"],
    id: DID,
    alsoKnownAs: ["at://alice.example.com"],
    verificationMethod: [
      { id: `${DID}#atproto`, type: "Multikey", controller: DID, publicKeyMultibase: "zQ3shXjHeiBuRCKmM36cuYnm7YEMzhGnCmCyW92sRJ9pribSF" },
      ...extra,
    ],
    service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.example.com" }],
  };
}

test("a plc.directory document with #appos: that one key", () => {
  assert.deepEqual(keysFromDidDocument(plcDocument(appos), DID), [KEY]);
});

test("no #appos, a wrong controller, or two #appos entries: no key", () => {
  assert.deepEqual(keysFromDidDocument(plcDocument(), DID), []);
  assert.deepEqual(keysFromDidDocument(plcDocument({ ...appos, controller: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa" }), DID), []);
  assert.deepEqual(keysFromDidDocument(plcDocument({ ...appos, id: `${DID}#other` }), DID), []);
  assert.deepEqual(keysFromDidDocument(plcDocument(appos, appos), DID), []);
});

test("a did:web with only verificationMethod#appos: no key; with assertionMethod: the key", () => {
  const web = "did:web:example.com:apps:mail";
  const vm = { ...appos, id: `${web}#appos`, controller: web };
  assert.deepEqual(keysFromDidDocument({ id: web, verificationMethod: [vm] }, web), []);
  assert.deepEqual(keysFromDidDocument({ id: web, verificationMethod: [vm], assertionMethod: [vm.id] }, web), [KEY]);
});

test("checkIdentity takes a did:plc signed by #appos, and says what's missing without it", async () => {
  const serve = (doc: object) => async () => new Response(JSON.stringify(doc), { headers: { "content-type": "application/did+json" } });
  assert.deepEqual((await checkIdentity(DID, [KEY], { fetcher: serve(plcDocument(appos)) })).keys, [KEY]);
  await assert.rejects(checkIdentity(DID, [KEY], { fetcher: serve(plcDocument()) }), /has no Ed25519 key at #appos/);
});
