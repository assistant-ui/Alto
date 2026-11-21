// An app's server secrets: the environment its appos.server module gets in
// the cloud (worker.ts), never part of the bundle. The publisher sets them
// with `appos secrets <dir> --key <keyfile>`, which signs them with the key
// that signs the app's bundles:
//
//   POST /api/cloud/secrets/<did>   { payload, sig, key }   (base64url)
//   payload: JSON { type: "appos-secrets", did, iat (ms), secrets: { NAME: value } }
//   sig:     Ed25519 over the payload bytes; key: its raw public key
//
// The key must be one the DID allows now (checkIdentity, as for bundles).
// Each upload replaces every secret, and its iat must be newer than the last.
import { checkIdentity, labelForId } from "../src/lib/swbn/identity";
import { formatKey, fromBase64 } from "../src/lib/swbn/keys";

export const SECRETS_TYPE = "appos-secrets";
export const MAX_SECRETS = 64;
export const MAX_SECRET_BYTES = 8 * 1024;
export const MAX_SECRETS_BYTES = 64 * 1024;
/** How far iat may be from the cloud's clock. */
const SKEW_MS = 5 * 60 * 1000;
export const SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

export class SecretsError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Verifies a signed upload for `did`; returns its secrets and iat. */
export async function verifySecrets(
  body: unknown,
  did: string,
  { fetcher, now = Date.now() }: { fetcher?: (url: string) => Promise<Response>; now?: number } = {},
): Promise<{ secrets: Record<string, string>; iat: number }> {
  const b = body as { payload?: unknown; sig?: unknown; key?: unknown } | null;
  if (typeof b?.payload !== "string" || typeof b.sig !== "string" || typeof b.key !== "string") {
    throw new SecretsError("Send { payload, sig, key }.");
  }
  let payload: Uint8Array, sig: Uint8Array, raw: Uint8Array;
  try {
    [payload, sig, raw] = [fromBase64(b.payload), fromBase64(b.sig), fromBase64(b.key)];
  } catch {
    throw new SecretsError("payload, sig and key are base64url.");
  }
  if (raw.length !== 32 || sig.length !== 64 || payload.length > MAX_SECRETS_BYTES * 2) throw new SecretsError("Not an Ed25519 signature.");
  const key = await crypto.subtle.importKey("raw", raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
  if (!(await crypto.subtle.verify({ name: "Ed25519" }, key, sig as BufferSource, payload as BufferSource))) {
    throw new SecretsError("Bad signature.", 401);
  }
  let p: { type?: unknown; did?: unknown; iat?: unknown; secrets?: unknown };
  try {
    p = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    throw new SecretsError("The payload is not JSON.");
  }
  if (p?.type !== SECRETS_TYPE || p.did !== did) throw new SecretsError(`This upload is not for ${did}'s secrets.`);
  if (typeof p.iat !== "number" || Math.abs(now - p.iat) > SKEW_MS) throw new SecretsError("The upload is too old or from the future; check the clock.");
  const s = p.secrets;
  if (!s || typeof s !== "object" || Array.isArray(s)) throw new SecretsError("secrets must be { NAME: value }.");
  const entries = Object.entries(s as Record<string, unknown>);
  if (entries.length > MAX_SECRETS) throw new SecretsError(`At most ${MAX_SECRETS} secrets.`);
  for (const [name, value] of entries) {
    if (!SECRET_NAME.test(name)) throw new SecretsError(`${name} is not an environment variable name.`);
    if (name.startsWith("NEXT_PUBLIC_")) throw new SecretsError(`${name} is public: it belongs in the bundle, not in secrets.`);
    if (typeof value !== "string" || new TextEncoder().encode(value).length > MAX_SECRET_BYTES) {
      throw new SecretsError(`${name} must be a string of at most 8 KB.`);
    }
  }
  try {
    await checkIdentity(did, [formatKey({ type: "ed25519", raw })], await labelForId(did), { fetcher, now });
  } catch (e) {
    throw new SecretsError(e instanceof Error ? e.message : String(e), 403);
  }
  return { secrets: Object.fromEntries(entries) as Record<string, string>, iat: p.iat };
}
