#!/usr/bin/env node
// Before a deploy (deploy.mjs build): a key accounts withdrew is good for ten minutes from when accounts last gave it,
// also from the kept copy (workers/cloud/identity/auth/accounts-keys.ts). That rests on aui-auth's verifier counting the
// copy's age, which authical does from 0.0.6 on, and 0.0.5 with patches/authical.patch: without either, a withdrawn
// key would be good for longer, and nothing else would say so. Here through aui-auth's own verifier, as the Workers use it.
import { importRuntime } from "./checks/runtime.mjs";

const { createVerifier, withKeptKeys } = await importRuntime({
  stdin: { contents: `export { createVerifier } from "aui-auth"; export { withKeptKeys } from "./workers/cloud/identity/auth/accounts-keys.ts";`, resolveDir: process.cwd() },
});

const issuer = "https://accounts.example", audience = "https://alto.example", kid = "withdrawn";
const now = Date.now();
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const { kty, crv, x } = await crypto.subtle.exportKey("jwk", publicKey);
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const signed = `${part({ alg: "EdDSA", typ: "at+jwt", kid })}.${part({ iss: `${issuer}/api/auth`, aud: audience, sub: "somebody", exp: Math.floor(now / 1000) + 3600 })}`;
const token = `${signed}.${Buffer.from(await crypto.subtle.sign("Ed25519", privateKey, Buffer.from(signed))).toString("base64url")}`;

/** Whether the token is taken `later` ms after a copy `age` ms old was read, while accounts answers without its key. */
async function taken(age, later = 0) {
  let clock = now;
  const kept = { get: async () => ({ at: now - age, keys: [{ kid, kty, crv, x }] }), put: async () => {} };
  const verifier = createVerifier({ issuer, audience, now: () => clock, fetch: withKeptKeys(kept, issuer, async () => Response.json({ keys: [] })) });
  const first = await verifier.verify(token);
  if (!later) return !!first;
  // The instance holds what it read; the kept copy is gone.
  kept.get = async () => null;
  clock += later;
  return !!(await verifier.verify(token));
}

const MIN = 60_000;
const wrong = [
  (await taken(9 * MIN)) || "a copy nine minutes old isn't used",
  !(await taken(10 * MIN)) || "a withdrawn key is taken from a copy ten minutes old",
  !(await taken(9 * MIN, MIN)) || "a withdrawn key is taken ten minutes after accounts gave it, by an instance that read the copy before",
].filter((said) => said !== true);
if (wrong.length) {
  console.error(`accounts' keys: ${wrong.join("; ")}. Is authical under aui-auth older than 0.0.6, without patches/authical.patch?`);
  process.exit(1);
}
console.log("accounts' keys: a withdrawn one ends ten minutes after accounts gave it");
