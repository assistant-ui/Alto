// App tokens: what the cloud acts on for an app's user.
//
// The dashboard (shell) asks the cloud for one with the person's
// assistant-ui access token, and the cloud signs it with its platform key.
// The shell keeps it and adds it itself to each request the app's frame sends
// through it (workers/dashboard/src/runtime/backend/cloud.ts): the frame never sees it,
// nor the assistant-ui token or any key. A CLI signed in by device login gets
// its own (via: "cli").
//
//   header  { alg: "EdDSA", typ: "alto-app+jwt", kid }
//   payload { iss: "alto-cloud", sub: <user id>, aud: <app DID>,
//             lbl: <origin label of the app DID>, iat, exp (iat + 1 h),
//             name?, img? (the person's profile, for env.alto.profiles()),
//             via? ("cli": minted for a CLI's device login, workers/cloud/shell-entry.ts),
//             cnf? ({ jkt }: the shell's key it is bound to, RFC 9449) }
//
// The shell's token is bound to a key its page made, whose private half can't
// leave WebCrypto: it stands only with a proof signed by that key for each
// request (DPoP), so a token that leaks is no use without the page.
//
// The cloud checks that lbl is the label of the app the token names (aud),
// that a bound token comes with its key's proof, and that a browser's request
// comes from a shell origin, a CLI's from no browser at all (routing.ts checkShell).
import { cleanText } from "../../../../packages/protocol/src/shown-name.ts";
import type { Role } from "../../../../packages/protocol/src/live-workers.ts";
import { toBase64Url, fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys.ts";
import { OAUTH } from "../oauth/oauth.ts";

export const TOKEN_ISSUER = "alto-cloud";
const TOKEN_TYPE = "alto-app+jwt";
export const TOKEN_LIFETIME_S = 60 * 60;
/** Clock skew allowed on iat/exp. */
const SKEW_S = 60;

export interface AppTokenClaims {
  iss: string;
  sub: string;
  aud: string;
  lbl: string;
  iat: number;
  exp: number;
  /** The person's display name and avatar URL, as accounts had them when the token was minted. */
  name?: string;
  img?: string;
  /** "cli": minted for a CLI signed in by device login. Never sent by a browser. */
  via?: "cli";
  /** The device login it was minted for, on a host whose CLIs sign in as an agent (workers/cloud/identity/auth/auth.ts Login.id). */
  sid?: string;
  /** The key (its RFC 7638 thumbprint) the token is bound to: it stands only with that key's proof for each request. */
  cnf?: { jkt: string };
}

/** A P-256 key's thumbprint (RFC 7638): 32 bytes, base64url. */
export const isJkt = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);

/** A display name as the cloud keeps it: control characters out, spaces collapsed, at most 100 characters; undefined when empty. */
export const cleanName = (v: unknown): string | undefined => cleanText(v, 100);

/** An avatar URL as the cloud keeps and hands it out: https, at most 512 characters. */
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
  claims: { sub: string; aud: string; lbl: string; name?: string; img?: string; via?: "cli"; sid?: string; jkt?: string },
  now = Date.now(),
): Promise<{ token: string; claims: AppTokenClaims }> {
  const payload = {
    iss: TOKEN_ISSUER,
    sub: claims.sub,
    aud: claims.aud,
    lbl: claims.lbl,
    ...(cleanName(claims.name) ? { name: cleanName(claims.name) } : {}),
    ...(cleanImage(claims.img) ? { img: cleanImage(claims.img) } : {}),
    ...(claims.via === "cli" ? { via: "cli" as const } : {}),
    ...(typeof claims.sid === "string" ? { sid: claims.sid } : {}),
    ...(isJkt(claims.jkt) ? { cnf: { jkt: claims.jkt } } : {}),
  };
  return signWithPlatformKey(key, TOKEN_TYPE, payload, TOKEN_LIFETIME_S, now);
}

export class TokenError extends Error {
  code = "token";
}

/**
 * Verifies an app token's signature, type, issuer and lifetime.
 * Says nothing about where it may be used from: the caller checks that `lbl`
 * is `aud`'s label, that a token bound to a key (`cnf`) comes with its proof,
 * and that the request comes from a shell origin or no browser (routing.ts checkShell). `lbl` is the app's sandbox label, which
 * #server builds the server's host from.
 */
export async function verifyAppToken(
  token: string,
  keys: VerifyingKey[],
  now = Date.now(),
): Promise<AppTokenClaims> {
  const c = (await verifyPlatformJwt(token, keys, TOKEN_TYPE, TOKEN_LIFETIME_S, now)) as Partial<AppTokenClaims>;
  if (c.iss !== TOKEN_ISSUER) throw new TokenError("wrong issuer");
  if (typeof c.sub !== "string" || !c.sub || typeof c.aud !== "string" || typeof c.lbl !== "string") {
    throw new TokenError("missing claims");
  }
  if (c.via !== undefined && c.via !== "cli") throw new TokenError("unknown token kind");
  if (c.sid !== undefined && typeof c.sid !== "string") throw new TokenError("malformed login");
  if (c.cnf !== undefined && !isJkt((c.cnf as { jkt?: unknown } | null)?.jkt)) throw new TokenError("malformed key binding");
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

// --- Other tokens the platform key signs: each its own `typ`, so none passes as another.

/** A file token: an agent's access to one file, for its person, through the grant they consented to. */
export const FILE_TOKEN_TYPE = "alto-file+jwt";
/** An authorization request the consent page holds while its person decides (workers/cloud/identity/oauth/routes.ts). */
export const AUTHZ_REQUEST_TYPE = "alto-authz+jwt";

interface FileTokenClaims {
  /** The issuer: the dashboard's origin. */
  iss: string;
  sub: string;
  /** The resource the client named, at the issuer: the file's address, or a URL under it. */
  aud: string;
  client_id: string;
  /** The role it was issued with: the person's role then, capped by their grant. Each request caps it again. */
  role: Role;
  /** The file: its app's DID and its LiveWorker id. */
  app: string;
  lw: string;
  /** The grant it came from; revoking that ends it. */
  gid: string;
  iat: number;
  exp: number;
  jti: string;
}

/** Signs `payload` (with iat, exp = iat + lifetimeS and a jti added) as a JWT of type `typ` with the platform key. */
export function signPlatformJwt<T extends object>(
  key: SigningKey,
  typ: string,
  payload: T,
  lifetimeS: number,
  now = Date.now(),
): Promise<{ token: string; claims: T & { jti: string; iat: number; exp: number } }> {
  return signWithPlatformKey(key, typ, { ...payload, jti: toBase64Url(crypto.getRandomValues(new Uint8Array(12))) }, lifetimeS, now);
}

/** signPlatformJwt without the jti: an app token's (mintAppToken), which no one reads one of. */
async function signWithPlatformKey<T extends object>(
  key: SigningKey,
  typ: string,
  payload: T,
  lifetimeS: number,
  now: number,
): Promise<{ token: string; claims: T & { iat: number; exp: number } }> {
  const iat = Math.floor(now / 1000);
  const claims = { ...payload, iat, exp: iat + lifetimeS };
  const input = `${json({ alg: "EdDSA", typ, kid: key.kid })}.${json(claims)}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key.privateKey, enc.encode(input)));
  return { token: `${input}.${toBase64Url(sig)}`, claims };
}

/** The type a token says it is in its header, without verifying anything; undefined for anything not a JWT. */
export function peekTokenType(token: string): string | undefined {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 4096) return undefined;
  const header = parseJson(parts[0]) as { typ?: unknown } | undefined;
  return typeof header?.typ === "string" ? header.typ : undefined;
}

/**
 * Verifies a platform JWT of type `typ`: signature, a known key, iat and exp (with the skew), and a lifetime of at most
 * `maxLifetimeS`. Answers its claims; the caller checks what they say.
 */
export async function verifyPlatformJwt(
  token: string,
  keys: VerifyingKey[],
  typ: string,
  maxLifetimeS: number,
  now = Date.now(),
): Promise<Record<string, unknown> & { iat: number; exp: number }> {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 4096) throw new TokenError("malformed token");
  const header = parseJson(parts[0]) as { alg?: unknown; typ?: unknown; kid?: unknown } | undefined;
  if (!header || header.alg !== "EdDSA" || header.typ !== typ) throw new TokenError("wrong token type");
  const key = keys.find((k) => k.kid === header.kid);
  if (!key) throw new TokenError("unknown signing key");
  let sig: Uint8Array;
  try {
    sig = fromBase64(parts[2]);
  } catch {
    throw new TokenError("malformed signature");
  }
  const ok = await crypto.subtle.verify({ name: "Ed25519" }, key.publicKey, sig as BufferSource, enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new TokenError("bad signature");
  const c = parseJson(parts[1]) as (Record<string, unknown> & { iat?: unknown; exp?: unknown }) | undefined;
  if (!c || typeof c !== "object" || Array.isArray(c)) throw new TokenError("missing claims");
  if (typeof c.exp !== "number" || typeof c.iat !== "number") throw new TokenError("missing lifetime");
  const t = Math.floor(now / 1000);
  if (c.exp + SKEW_S < t) throw new TokenError("token expired");
  if (c.iat - SKEW_S > t) throw new TokenError("token from the future");
  if (c.exp - c.iat > maxLifetimeS) throw new TokenError("token lives too long");
  return c as Record<string, unknown> & { iat: number; exp: number };
}

/** A file token's claims, verified (an access token's lifetime at most), every field the right shape; throws TokenError otherwise. */
export async function verifyFileToken(token: string, key: VerifyingKey): Promise<FileTokenClaims> {
  const c = await verifyPlatformJwt(token, [key], FILE_TOKEN_TYPE, OAUTH.accessS);
  const str = (k: string) => typeof c[k] === "string" && (c[k] as string).length > 0;
  if (!["iss", "sub", "aud", "client_id", "app", "lw", "gid", "jti"].every(str)) throw new TokenError("missing claims");
  if (c.role !== "owner" && c.role !== "editor" && c.role !== "viewer") throw new TokenError("unknown role");
  return c as unknown as FileTokenClaims;
}

// --- Alto's tokens where an app could read them
//
// A request at a file's address reaches app code with what the client sent (a file open to the web gets its headers
// and query; any file gets the query). None of it may carry one of Alto's own tokens, or an accounts token, however
// it was written: the app would replay it (atAddress refuses such a request).

/** Something shaped like a JWT: three base64url parts (a JOSE header is at least `{"alg":…}`, 10 characters). */
const JWT_SHAPE = /[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*/g;
/** A piece that may be base64 (standard or url-safe) of something holding a token. */
const BASE64_PIECE = /^[A-Za-z0-9+/_-]{16,}={0,2}$/;

/**
 * Every JWT-shaped string in `text`, and in the base64 of each of its pieces (split on whitespace, commas and
 * semicolons): `Basic <base64 of user:password>`, `Basic <base64 of x:Bearer <token>>`, base64url, a tab for the
 * space, two headers joined with a comma.
 */
function jwtsIn(text: string): string[] {
  if (text.length > 64 * 1024) text = text.slice(0, 64 * 1024);
  const out = [...text.matchAll(JWT_SHAPE)].map((m) => m[0]);
  for (const piece of text.split(/[\s,;]+/)) {
    if (!BASE64_PIECE.test(piece)) continue;
    let decoded: string;
    try {
      const std = piece.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
      decoded = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
    } catch {
      continue;
    }
    for (const m of decoded.matchAll(JWT_SHAPE)) out.push(m[0]);
  }
  return out;
}

/**
 * Whether `jwt` is one of Alto's tokens or an accounts one, unverified: its header's type starts with "appos-" or "alto-"
 * (app, file and authorization tokens, and the workspace tokens it once signed, which are refused like any), or its payload's issuer is one of `issuers` or under one that is a
 * URL (accounts' own `at+jwt` access tokens, which a device-login CLI holds, name `<accounts>/api/auth`; anything this
 * deployment signs). An app's own JWTs pass.
 */
function isPlatformJwt(jwt: string, issuers: ReadonlySet<string>): boolean {
  const parts = jwt.split(".");
  if (parts.length !== 3) return false;
  const header = parseJson(parts[0]!) as { typ?: unknown } | undefined;
  if (!header || typeof header !== "object") return false;
  if (typeof header.typ === "string" && /^(appos|alto)-/.test(header.typ.toLowerCase())) return true;
  const payload = parseJson(parts[1]!) as { iss?: unknown } | undefined;
  if (typeof payload?.iss !== "string") return false;
  const iss = payload.iss.replace(/\/+$/, "");
  return issuers.has(iss) || [...issuers].some((i) => /^https?:\/\//.test(i) && iss.toLowerCase().startsWith(`${i.toLowerCase()}/`));
}

/** Whether `text` carries one of Alto's tokens or an accounts one anywhere jwtsIn looks. */
export const carriesPlatformToken = (text: string, issuers: ReadonlySet<string>) => jwtsIn(text).some((t) => isPlatformJwt(t, issuers));
