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
  /** The device login it was minted for, on a host whose CLIs sign in as an agent (cloud/auth.ts Login.id). */
  sid?: string;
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
  claims: { sub: string; aud: string; lbl: string; name?: string; img?: string; via?: "cli"; sid?: string },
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
    ...(typeof claims.sid === "string" ? { sid: claims.sid } : {}),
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
  if (c.sid !== undefined && typeof c.sid !== "string") throw new TokenError("malformed login");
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

/** A file token (docs/oauth.md): an agent's access to one file, for its person, through the grant they consented to. */
export const FILE_TOKEN_TYPE = "appos-file+jwt";
/** An authorization request the consent page holds while its person decides (cloud/oauth.ts). */
export const AUTHZ_REQUEST_TYPE = "appos-authz+jwt";

export interface FileTokenClaims {
  /** The issuer: the dashboard's origin. */
  iss: string;
  sub: string;
  /** The resource the client named: the file's address, or a URL under it. */
  aud: string;
  client_id: string;
  via: "mcp" | "cli" | "git";
  /** The role it was issued with: the person's role then, capped by their grant. Each request caps it again. */
  role: "owner" | "editor" | "viewer";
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
export async function signPlatformJwt<T extends object>(
  key: SigningKey,
  typ: string,
  payload: T,
  lifetimeS: number,
  now = Date.now(),
): Promise<{ token: string; claims: T & { iat: number; exp: number; jti: string } }> {
  const iat = Math.floor(now / 1000);
  const claims = { ...payload, iat, exp: iat + lifetimeS, jti: toBase64Url(crypto.getRandomValues(new Uint8Array(12))) };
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

/** A file token's claims, verified, with every field the right shape; throws TokenError otherwise. */
export async function verifyFileToken(token: string, keys: VerifyingKey[], maxLifetimeS: number, now = Date.now()): Promise<FileTokenClaims> {
  const c = await verifyPlatformJwt(token, keys, FILE_TOKEN_TYPE, maxLifetimeS, now);
  const str = (k: string) => typeof c[k] === "string" && (c[k] as string).length > 0;
  if (!["iss", "sub", "aud", "client_id", "app", "lw", "gid", "jti"].every(str)) throw new TokenError("missing claims");
  if (c.via !== "mcp" && c.via !== "cli" && c.via !== "git") throw new TokenError("unknown token kind");
  if (c.role !== "owner" && c.role !== "editor" && c.role !== "viewer") throw new TokenError("unknown role");
  return c as unknown as FileTokenClaims;
}

/**
 * A workspace token (docs/oauth.md, "Workspace"): an agent's access to its person's workspace MCP server
 * (<handle>/mcp), through the workspace grant they consented to. Its own type, so it never passes as a file token,
 * nor a file token as it.
 */
export const WORKSPACE_TOKEN_TYPE = "appos-workspace+jwt";

export interface WorkspaceTokenClaims {
  /** The issuer: the dashboard's origin. */
  iss: string;
  /** The person, whose workspace it is. */
  sub: string;
  /** The workspace's resource: <origin>/<handle>, or <origin>/<handle>/mcp. */
  aud: string;
  client_id: string;
  via: "mcp" | "cli";
  /** The workspace grant it came from (the person's Workspace); revoking that ends it. */
  gid: string;
  iat: number;
  exp: number;
  jti: string;
}

/** A workspace token's claims, verified, with every field the right shape; throws TokenError otherwise. */
export async function verifyWorkspaceToken(token: string, keys: VerifyingKey[], maxLifetimeS: number, now = Date.now()): Promise<WorkspaceTokenClaims> {
  const c = await verifyPlatformJwt(token, keys, WORKSPACE_TOKEN_TYPE, maxLifetimeS, now);
  const str = (k: string) => typeof c[k] === "string" && (c[k] as string).length > 0;
  if (!["iss", "sub", "aud", "client_id", "gid", "jti"].every(str)) throw new TokenError("missing claims");
  if (c.via !== "mcp" && c.via !== "cli") throw new TokenError("unknown token kind");
  return c as unknown as WorkspaceTokenClaims;
}

// --- appOS's tokens where an app could read them
//
// A request at a file's address reaches app code with what the client sent (a file open to the web gets its headers
// and query; any file gets the query). None of it may carry one of appOS's own tokens, or an accounts token, however
// it was written: the app would replay it (AppEntry #atAddress refuses such a request; docs/oauth.md).

/** Something shaped like a JWT: three base64url parts (a JOSE header is at least `{"alg":…}`, 10 characters). */
const JWT_SHAPE = /[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*/g;
/** A piece that may be base64 (standard or url-safe) of something holding a token. */
const BASE64_PIECE = /^[A-Za-z0-9+/_-]{16,}={0,2}$/;

/**
 * Every JWT-shaped string in `text`, and in the base64 of each of its pieces (split on whitespace, commas and
 * semicolons): `Basic <base64 of user:password>`, `Basic <base64 of x:Bearer <token>>`, base64url, a tab for the
 * space, two headers joined with a comma.
 */
export function jwtsIn(text: string): string[] {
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
 * Whether `jwt` is one of appOS's tokens or an accounts one, unverified: its header's type starts with "appos-"
 * (app, file, workspace and authorization tokens), or its payload's issuer is one of `issuers` or under one that is a
 * URL (accounts' own `at+jwt` access tokens, which a device-login CLI holds, name `<accounts>/api/auth`; anything this
 * deployment signs). An app's own JWTs pass.
 */
export function isPlatformJwt(jwt: string, issuers: ReadonlySet<string>): boolean {
  const parts = jwt.split(".");
  if (parts.length !== 3) return false;
  const header = parseJson(parts[0]!) as { typ?: unknown } | undefined;
  if (!header || typeof header !== "object") return false;
  if (typeof header.typ === "string" && header.typ.toLowerCase().startsWith("appos-")) return true;
  const payload = parseJson(parts[1]!) as { iss?: unknown } | undefined;
  if (typeof payload?.iss !== "string") return false;
  const iss = payload.iss.replace(/\/+$/, "");
  return issuers.has(iss) || [...issuers].some((i) => /^https?:\/\//.test(i) && iss.toLowerCase().startsWith(`${i.toLowerCase()}/`));
}

/** Whether `text` carries one of appOS's tokens or an accounts one anywhere jwtsIn looks. */
export const carriesPlatformToken = (text: string, issuers: ReadonlySet<string>) => jwtsIn(text).some((t) => isPlatformJwt(t, issuers));
