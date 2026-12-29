import type { CloudExports } from "../platform/rpc";
import { DurableObject } from "cloudflare:workers";
import { importUrlKey } from "./auth/signed-url";
import { generatePlatformKey, importSigningKey, importVerifyingKey, type SigningKey, type VerifyingKey } from "./auth/token";
import { log } from "../platform/log";
import type { Env } from "../platform/config";

// The platform's keys and the signed-URL key are kept once read, as keys, never as a shared promise: a promise one
// request starts and others await can't settle once that request ends (an aborted call ends it), and the runtime then
// fails every request on the isolate that awaits it ("This promise was created by a request that has since ended",
// AUI-706). A request that finds none kept reads them itself.
let keyCache: { signing: SigningKey; verifying: VerifyingKey } | undefined;

export class KeyStore extends DurableObject<Env> {
  async key(): Promise<{ kid: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }> {
    const kv = this.ctx.storage.kv;
    let k = kv.get<{ kid: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }>("key");
    if (!k) {
      k = await generatePlatformKey();
      kv.put("key", k);
      log("platform-key", { kid: k.kid });
    }
    return k;
  }

  /** The deployment's secret for signed URLs (workers/cloud/identity/auth/signed-url.ts): 32 random bytes, made on first use, never sent. */
  async urlSecret(): Promise<Uint8Array> {
    const kv = this.ctx.storage.kv;
    let secret = kv.get<Uint8Array>("url-secret");
    if (!secret) {
      secret = crypto.getRandomValues(new Uint8Array(32));
      kv.put("url-secret", secret);
      log("url-secret", {});
    }
    return secret;
  }
}

let urlKeyCache: CryptoKey | undefined;

/** The HMAC key signed URLs are made and checked with. */
export async function urlKey(exports: CloudExports): Promise<CryptoKey> {
  if (urlKeyCache) return urlKeyCache;
  return (urlKeyCache = await importUrlKey(new Uint8Array(await exports.KeyStore.getByName("platform").urlSecret())));
}

export async function platformKeys(exports: CloudExports): Promise<{ signing: SigningKey; verifying: VerifyingKey }> {
  if (keyCache) return keyCache;
  const k = await exports.KeyStore.getByName("platform").key();
  return (keyCache = { signing: await importSigningKey(k.kid, k.privateJwk), verifying: await importVerifyingKey(k.kid, k.publicJwk) });
}
