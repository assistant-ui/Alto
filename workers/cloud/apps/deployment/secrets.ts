// An app's server secrets: the environment its alto.server module gets in
// the cloud (worker.ts), never part of the bundle. The publisher sets them
// with `alto secrets <dir> --key <keyfile>`, which signs them with the key
// that signs the app's bundles, or without --key by Mint, with the key it holds for the app (mint.ts mintSignSecrets):
//
//   POST /api/cloud/secrets/<did>   { payload, sig, values }   (base64url)
//   payload: JSON { type: "appos-secrets", did, iat (ms), sha256: <hex> }: the SHA-256 of values
//   values:  JSON { NAME: value }
//   sig:     over the payload bytes, by a key the DID's document lists now (signedByDid, as for an upload). Mint signs
//            the payload alone, so it sees the digest, never a value.
//
// A `key` beside them (CLIs before Dec 13 send their public key) is not needed and not read.
// They come with no sign-in, so a network sends 30 an hour and 200 a day at most (livefile.ts FileQuota).
// Each upload replaces every secret and answers { rev, names, removed? } (names only); its iat must be newer than the last. The cloud keeps them sealed (AppStore.secrets).
import { fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys";
import { signedByDid } from "./deploy";

const SECRETS_TYPE = "appos-secrets"; // signed by the CLI, so its "appos" stays from before the Alto rename
const MAX_SECRETS = 64;
const MAX_SECRET_BYTES = 8 * 1024;
/** The values' cap: what an upload may hold. */
const MAX_SECRETS_BYTES = 128 * 1024;
/** The upload's cap as it arrives: the payload base64url-encoded, its key and signature, and the JSON around them. */
export const MAX_UPLOAD_BYTES = Math.ceil(MAX_SECRETS_BYTES / 3) * 4 + 4096;
export const SECRETS_TOO_BIG = `Secrets are capped at ${MAX_SECRETS_BYTES >> 10} KB.`;
/** How far iat may be from the cloud's clock. */
const SKEW_MS = 5 * 60 * 1000;
const SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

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
  { fetcher }: { fetcher?: (url: string) => Promise<Response> } = {},
): Promise<{ secrets: Record<string, string>; iat: number }> {
  const b = body as { payload?: unknown; sig?: unknown; values?: unknown } | null;
  if (typeof b?.payload !== "string" || typeof b.sig !== "string") throw new SecretsError("Send { payload, sig, values }.");
  let payload: Uint8Array, sig: Uint8Array, values: Uint8Array | undefined;
  try {
    [payload, sig] = [fromBase64(b.payload), fromBase64(b.sig)];
    if (typeof b.values === "string") values = fromBase64(b.values);
  } catch {
    throw new SecretsError("payload, sig and values are base64url.");
  }
  const p = readPayload(payload, did);
  if (!values) throw new SecretsError("Send the values the payload's sha256 names.");
  if (values.length > MAX_SECRETS_BYTES) throw new SecretsError(SECRETS_TOO_BIG, 413);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", values as Uint8Array<ArrayBuffer>));
  if (Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("") !== p.sha256) throw new SecretsError("The values aren't the ones the payload's sha256 names.");
  let secrets: unknown;
  try {
    secrets = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(values));
  } catch {
    throw new SecretsError("The values are not JSON.");
  }
  const checked = checkSecrets(secrets);
  if (!(await signedByDid(did, p.text, sig, fetcher))) throw new SecretsError(`Sign the secrets with a key ${did} lists now.`, 403);
  return { secrets: checked, iat: p.iat };
}

/**
 * An upload's payload, checked before any signature: its type, DID, iat and digest. What Mint signs (mint.ts
 * heldSignSecrets), so its key signs nothing but a fresh secrets upload for its own DID, and never sees a value.
 */
export function readPayload(payload: Uint8Array, did: string): { text: string; iat: number; sha256: string } {
  if (payload.length > 4096) throw new SecretsError("The payload is the values' digest, not the values.");
  let text: string;
  let p: { type?: unknown; did?: unknown; iat?: unknown; sha256?: unknown };
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(payload);
    p = JSON.parse(text);
  } catch {
    throw new SecretsError("The payload is not JSON.");
  }
  if (p?.type !== SECRETS_TYPE || p.did !== did) throw new SecretsError(`This upload is not for ${did}'s secrets.`);
  if (typeof p.iat !== "number" || Math.abs(Date.now() - p.iat) > SKEW_MS) throw new SecretsError("The upload is too old or from the future; check the clock.");
  if (typeof p.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(p.sha256)) throw new SecretsError("The payload names the values by their SHA-256, hex (sha256): update the Alto CLI.");
  return { text, iat: p.iat, sha256: p.sha256 };
}

function checkSecrets(s: unknown): Record<string, string> {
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
  return Object.fromEntries(entries) as Record<string, string>;
}
