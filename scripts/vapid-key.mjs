#!/usr/bin/env node
// node scripts/vapid-key.mjs: a new VAPID key for the cloud's web push, a P-256 private key as
// a JWK, for its ALTO_VAPID_KEY secret:
//
//   node scripts/vapid-key.mjs --patch | pnpm -C workers/cloud exec cf workers secrets bulk-edit --worker appos-cloud --file /dev/stdin
//
// --dev writes it to workers/cloud/.dev.vars instead (git ignores it), where cf dev reads it. A new key ends every
// device's subscription: each gets nothing until its person turns notifications on there again.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", privateKey);
const jwk = JSON.stringify({ kty, crv, x, y, d });

if (process.argv.includes("--dev")) {
  const file = join(import.meta.dirname, "..", "workers", "cloud", ".dev.vars");
  const kept = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l && !l.startsWith("ALTO_VAPID_KEY=") && !l.startsWith("APPOS_VAPID_KEY=")) : [];
  writeFileSync(file, [...kept, `ALTO_VAPID_KEY='${jwk}'`].join("\n") + "\n", { mode: 0o600 });
  console.log(`Wrote ALTO_VAPID_KEY to ${file}`);
} else if (process.argv.includes("--patch")) {
  process.stdout.write(JSON.stringify({ secrets: { ALTO_VAPID_KEY: { name: "ALTO_VAPID_KEY", type: "secret_text", text: jwk } } }));
} else {
  process.stdout.write(jwk);
}
