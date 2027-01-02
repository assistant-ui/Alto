export const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const enc = new TextEncoder();
const b64json = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));

/** A new DPoP key: ES256, the private half never leaves WebCrypto. */
export function newDpopKey(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]) as Promise<CryptoKeyPair>;
}

/** A key's thumbprint (RFC 7638 `jkt`): what a token bound to it names. */
export async function dpopThumbprint(key: CryptoKeyPair): Promise<string> {
  const { x, y } = (await crypto.subtle.exportKey("jwk", key.publicKey)) as JsonWebKey;
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(JSON.stringify({ crv: "P-256", kty: "EC", x, y })))));
}

/** An access token as its proofs name it (`ath`). */
export const tokenHash = async (token: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(token))));

/**
 * A DPoP proof (RFC 9449) for one request: its method and URL (no query), and `ath` with an access token. `now`: the
 * time it is dated, for a caller that knows the server's clock better than this device's.
 */
export async function dpopProof(key: CryptoKeyPair, method: string, url: string, accessToken?: string, now = Date.now()): Promise<string> {
  const { kty, crv, x, y } = (await crypto.subtle.exportKey("jwk", key.publicKey)) as JsonWebKey;
  const u = new URL(url);
  const payload: Record<string, unknown> = {
    jti: b64url(crypto.getRandomValues(new Uint8Array(16))),
    htm: method.toUpperCase(),
    htu: u.origin + u.pathname,
    iat: Math.floor(now / 1000),
  };
  if (accessToken) payload.ath = await tokenHash(accessToken);
  const input = `${b64json({ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } })}.${b64json(payload)}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, enc.encode(input)));
  return `${input}.${b64url(sig)}`;
}
