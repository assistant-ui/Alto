// The AltoMovedTo entry an app's old DID document carries to move the app to another DID (AUI-1063,
// packages/app-bundle/src/swbn/identity.ts), with its proof: a P-384 (or legacy Ed25519) signature by one of the old
// DID's assertion keys over moveStatement(old, new) (identity.ts). Alto's host takes no move without it
// (workers/cloud/identity/did/did-moves.ts): it lets every install's old copy check the move after the old document is gone, so the
// old host can be retired once the move commits.
//
//   node scripts/did-move-proof.mjs --key <pem> <old DID> <new DID>
//
// Prints the entry for the old document and the AltoMovedFrom entry for the new one. Writes nothing: publishing the
// documents starts the 72 hours, and is the publisher's call.
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { moveStatement } from "../packages/app-bundle/src/swbn/identity.ts";
import { parseJwk, toMultikey } from "../packages/app-bundle/src/swbn/keys.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--key");
const keyFile = at >= 0 ? args[at + 1] : undefined;
const [from, to] = args.filter((_, i) => i !== at && i !== at + 1);
if (!keyFile || !from?.startsWith("did:web:") || !to?.startsWith("did:") || from === to) {
  console.error("Usage: node scripts/did-move-proof.mjs --key <old DID's P-384 or Ed25519 key, PEM> <old did:web> <new DID>");
  process.exit(1);
}
const key = createPrivateKey(readFileSync(keyFile));
const isP384 = key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "secp384r1";
if (!isP384 && key.asymmetricKeyType !== "ed25519") {
  console.error(`${keyFile} is not a P-384 or Ed25519 key.`);
  process.exit(1);
}
const proof = (
  isP384
    ? sign("sha384", moveStatement(from, to), { key, dsaEncoding: "ieee-p1363" })
    : sign(null, moveStatement(from, to), key)
).toString("base64url");
const pub = parseJwk(createPublicKey(key).export({ format: "jwk" }));
console.log(`Signed by ${pub ? toMultikey(pub) : "key"}: the old document's assertionMethod must list it.\n`);
console.log(`In ${from}'s document, under "service":`);
console.log(JSON.stringify({ id: `${from}#moved-to`, type: "AltoMovedTo", serviceEndpoint: to, proof }, null, 2));
console.log(`\nIn ${to}'s document, under "service":`);
console.log(JSON.stringify({ id: `${to}#moved-from`, type: "AltoMovedFrom", serviceEndpoint: from }, null, 2));
