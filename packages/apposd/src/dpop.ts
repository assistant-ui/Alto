// DPoP proofs (RFC 9449) as appOS's spec has hosts take them (apps/examples/gallery/docs/01-spec/08-live-workers.md,
// "Requests"): ES256, for this method and URL, `iat` up to 5 minutes old and up to a minute ahead, each `jti` once, and
// `ath` the hash of the token it goes with. aui-auth's dpopProofKey holds `iat` to a minute, and the shell signs a
// closing page's error report ahead, up to 3 minutes before it's sent, so the window here is the spec's.

const OLDEST_S = 5 * 60;
const AHEAD_S = 60;
/** The most proofs remembered at once; past it new ones are refused rather than an old one forgotten early. */
const REPLAY_LIMIT = 100_000;

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export async function sha256(text: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

/** Remembers each proof's `jti` until it's too old to pass anyway. */
export function replayStore(limit = REPLAY_LIMIT) {
  const seen = new Map<string, number>();
  // When the soonest remembered proof expires: a full store is swept again only then, not at every proof.
  let soonest = Infinity;
  return {
    /** False when `jti` was seen before, or when the store is full. */
    use(jti: string, expiresAt: number, now: number): boolean {
      if (seen.has(jti)) return false;
      if (seen.size >= limit) {
        if (now < soonest) return false;
        soonest = Infinity;
        for (const [k, at] of seen) {
          if (at <= now) seen.delete(k);
          else soonest = Math.min(soonest, at);
        }
        if (seen.size >= limit) return false;
      }
      seen.set(jti, expiresAt);
      soonest = Math.min(soonest, expiresAt);
      return true;
    },
  };
}
export type ReplayStore = ReturnType<typeof replayStore>;

function json(part: string | undefined): Record<string, unknown> | undefined {
  if (part === undefined || !/^[A-Za-z0-9_-]+$/.test(part)) return undefined;
  try {
    const v = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The key thumbprint (RFC 7638 `jkt`) of a proof for `method` to `url` (origin and path, no query), or null for one
 * that doesn't hold: with `accessToken`, its `ath` must be that token's hash, and without one it has none; with `jkt`,
 * it must be signed by that key.
 */
export async function dpopKey(
  input: { proof: string | null; method: string; url: string; accessToken?: string; jkt?: string; now: number },
  replay: ReplayStore,
): Promise<string | null> {
  const { proof } = input;
  if (!proof || proof.length > 4096) return null;
  const parts = proof.split(".");
  if (parts.length !== 3) return null;
  const header = json(parts[0]);
  const payload = json(parts[1]);
  if (!header || !payload) return null;
  if (header.typ !== "dpop+jwt" || header.alg !== "ES256") return null;
  const jwk = header.jwk as Record<string, unknown> | undefined;
  if (!jwk || jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string" || "d" in jwk) return null;

  if (payload.htm !== input.method.toUpperCase()) return null;
  if (typeof payload.htu !== "string") return null;
  let htu: URL;
  try {
    htu = new URL(payload.htu);
  } catch {
    return null;
  }
  if (htu.origin + htu.pathname !== input.url) return null;
  const nowS = Math.floor(input.now / 1000);
  if (typeof payload.iat !== "number" || !Number.isInteger(payload.iat) || payload.iat < nowS - OLDEST_S || payload.iat > nowS + AHEAD_S) return null;
  if (typeof payload.jti !== "string" || payload.jti.length < 8 || payload.jti.length > 128) return null;
  if (input.accessToken === undefined ? "ath" in payload : payload.ath !== (await sha256(input.accessToken))) return null;

  const signature = Buffer.from(parts[2] ?? "", "base64url");
  if (signature.length !== 64) return null;
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch {
    return null;
  }
  const signed = enc.encode(`${parts[0]}.${parts[1]}`);
  if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, signed))) return null;

  const jkt = await sha256(JSON.stringify({ crv: "P-256", kty: "EC", x: jwk.x, y: jwk.y }));
  if (input.jkt !== undefined && jkt !== input.jkt) return null;
  // Last, so a proof that fails any check above can't use up its jti.
  if (!replay.use(payload.jti, (payload.iat + OLDEST_S + AHEAD_S) * 1000, input.now)) return null;
  return jkt;
}
