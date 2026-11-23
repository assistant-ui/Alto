// App tokens: what an app's frame shows the cloud to act as its user.
//
// The dashboard (shell) asks the cloud for one with the person's
// assistant-ui access token; the cloud signs it with its platform key and
// the shell hands it to the app over postMessage. Apps never see the
// assistant-ui token or any key.
//
//   header  { alg: "EdDSA", typ: "appos-app+jwt", kid }
//   payload { iss: "appos-cloud", sub: <user id>, aud: <app DID>,
//             lbl: <origin label of the app DID>, scope: "instances",
//             iat, exp (iat + 1 h), jti,
//             name?, img? (the person's profile, for env.appos.profiles()),
//             via? ("cli": minted for a CLI's device login, cloud/worker.ts) }
//
// A token is good only for its app's own origin: the cloud checks lbl
// against the label of the host the request arrived on (routing.ts).
import { toBase64Url, fromBase64 } from "../src/lib/swbn/keys";

export const TOKEN_ISSUER = "appos-cloud";
export const TOKEN_TYPE = "appos-app+jwt";
export const TOKEN_SCOPE = "instances";
export const TOKEN_LIFETIME_S = 60 * 60;
/** Clock skew allowed on iat/exp. */
const SKEW_S = 60;

export interface AppTokenClaims {
  iss: string;
  sub: string;
  aud: string;
  lbl: string;
  scope: string;
  iat: number;
  exp: number;
  jti: string;
  /** The person's display name and avatar URL, as accounts had them when the token was minted. */
  name?: string;
  img?: string;
  /** "cli": minted for a CLI signed in by device login. Never sent by a browser. */
  via?: "cli";
}

/** A display name as the cloud keeps it: control characters out, spaces collapsed, at most 100 characters; undefined when empty. */
export function cleanName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  return t || undefined;
}

/** An avatar URL as the cloud keeps it: https, at most 512 characters. */
export function cleanImage(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 512) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export interface SigningKey {
  kid: string;
  privateKey: CryptoKey;
}

export interface VerifyingKey {
  kid: string;
  publicKey: CryptoKey;
}

const enc = new TextEncoder();
const json = (v: unknown) => toBase64Url(enc.encode(JSON.stringify(v)));

function parseJson(segment: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64(segment)));
  } catch {
    return undefined;
  }
}

export async function mintAppToken(
  key: SigningKey,
  claims: { sub: string; aud: string; lbl: string; name?: string; img?: string; via?: "cli" },
  now = Date.now(),
): Promise<{ token: string; claims: AppTokenClaims }> {
  const iat = Math.floor(now / 1000);
  const full: AppTokenClaims = {
    iss: TOKEN_ISSUER,
    sub: claims.sub,
    aud: claims.aud,
    lbl: claims.lbl,
    scope: TOKEN_SCOPE,
    iat,
    exp: iat + TOKEN_LIFETIME_S,
    jti: toBase64Url(crypto.getRandomValues(new Uint8Array(12))),
    ...(cleanName(claims.name) ? { name: cleanName(claims.name) } : {}),
    ...(cleanImage(claims.img) ? { img: cleanImage(claims.img) } : {}),
    ...(claims.via === "cli" ? { via: "cli" as const } : {}),
  };
  const input = `${json({ alg: "EdDSA", typ: TOKEN_TYPE, kid: key.kid })}.${json(full)}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key.privateKey, enc.encode(input)));
  return { token: `${input}.${toBase64Url(sig)}`, claims: full };
}

export class TokenError extends Error {
  code = "token";
}

/**
 * Verifies an app token's signature, type, issuer, scope and lifetime.
 * Says nothing about which origin it may be used from; the caller checks
 * `lbl` against the request's host and `aud` against the app it names.
 */
export async function verifyAppToken(
  token: string,
  keys: VerifyingKey[],
  now = Date.now(),
): Promise<AppTokenClaims> {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 4096) throw new TokenError("malformed token");
  const header = parseJson(parts[0]) as { alg?: unknown; typ?: unknown; kid?: unknown } | undefined;
  if (!header || header.alg !== "EdDSA" || header.typ !== TOKEN_TYPE) throw new TokenError("wrong token type");
  const key = keys.find((k) => k.kid === header.kid);
  if (!key) throw new TokenError("unknown signing key");
  let sig: Uint8Array;
  try {
    sig = fromBase64(parts[2]);
  } catch {
    throw new TokenError("malformed signature");
  }
  const ok = await crypto.subtle.verify(
    { name: "Ed25519" },
    key.publicKey,
    sig as BufferSource,
    enc.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) throw new TokenError("bad signature");
  const c = parseJson(parts[1]) as Partial<AppTokenClaims> | undefined;
  if (!c || c.iss !== TOKEN_ISSUER || c.scope !== TOKEN_SCOPE) throw new TokenError("wrong issuer or scope");
  if (typeof c.sub !== "string" || !c.sub || typeof c.aud !== "string" || typeof c.lbl !== "string") {
    throw new TokenError("missing claims");
  }
  if (typeof c.exp !== "number" || typeof c.iat !== "number") throw new TokenError("missing lifetime");
  const t = Math.floor(now / 1000);
  if (c.exp + SKEW_S < t) throw new TokenError("token expired");
  if (c.iat - SKEW_S > t) throw new TokenError("token from the future");
  if (c.exp - c.iat > TOKEN_LIFETIME_S) throw new TokenError("token lives too long");
  if (c.via !== undefined && c.via !== "cli") throw new TokenError("unknown token kind");
  return { ...(c as AppTokenClaims), name: cleanName(c.name), img: cleanImage(c.img) };
}

/** A fresh Ed25519 platform key, as JWKs for storage. */
export async function generatePlatformKey(): Promise<{ kid: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  const kid = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(publicJwk.x!)))).slice(0, 16);
  return { kid, privateJwk, publicJwk };
}

export async function importSigningKey(kid: string, jwk: JsonWebKey): Promise<SigningKey> {
  return { kid, privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]) };
}

export async function importVerifyingKey(kid: string, jwk: JsonWebKey): Promise<VerifyingKey> {
  return { kid, publicKey: await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]) };
}
