#!/usr/bin/env node
// node scripts/vapid-key.mjs: a new VAPID key for the cloud's web push (workers/cloud/push.ts), a P-256 private key as
// a JWK, for its ALTO_VAPID_KEY secret:
//
//   node scripts/vapid-key.mjs | pnpm exec wrangler secret put ALTO_VAPID_KEY -c workers/cloud/wrangler.jsonc
//
// --dev writes it to workers/cloud/.dev.vars instead (git ignores it), where wrangler dev reads it. A new key ends every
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
} else {
  process.stdout.write(jwk);
}
