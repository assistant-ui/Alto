// Signed URLs (docs/backend.md, "Signed URLs"): an app's LiveWorker asks for a URL of one path under its own file's
// address (env.appos.signUrl), and the edge lets GET and HEAD of exactly that path through until it expires, with no
// sign-in: for a program that can't sign in, such as `npm i -g '<signed URL of <address>/cli.tgz>'` (docs/cli.md).
// Pure: the HMAC and the rules. The key is the deployment's own (KeyStore "signed-urls"), and the signed message names
// the file (its app and LiveWorker id), the path inside it and the expiry, so a signature fits that one URL alone.

/** The query parameter: `appos-sig=<expiry, epoch seconds>.<HMAC-SHA256, base64url>`. */
export const SIG_PARAM = "appos-sig";
/** A URL's lifetime when the app names none, and the most it may ask for. */
export const SIGNED_URL_DEFAULT_S = 15 * 60;
export const SIGNED_URL_MAX_S = 60 * 60;

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromB64url(s: string): Uint8Array | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return undefined;
  try {
    return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** An HMAC key from the deployment's secret bytes. */
export function importUrlKey(secret: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", secret as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/**
 * A path inside a file, as it goes in a signed URL and its signature: one or more segments, each already
 * percent-encoded (URL path characters only), none empty, `.` or `..`, and the first not the platform's (`_…`).
 * Undefined for anything else.
 */
export function cleanSignedPath(path: unknown): string | undefined {
  if (typeof path !== "string" || path.length < 2 || path.length > 512 || !path.startsWith("/")) return undefined;
  const segments = path.slice(1).split("/");
  if (segments.some((s) => !/^[A-Za-z0-9._~!$&'()*+,;=:@%-]+$/.test(s) || s === "." || s === ".." || /%(?![0-9A-Fa-f]{2})/.test(s))) return undefined;
  try {
    if (segments.some((s) => decodeURIComponent(s) === "." || decodeURIComponent(s) === ".." || decodeURIComponent(s).includes("/"))) return undefined;
  } catch {
    return undefined;
  }
  if (segments[0]!.startsWith("_") || decodeURIComponent(segments[0]!).startsWith("_")) return undefined;
  return path;
}

/** What the signature covers: the file, the path inside it and the expiry, under a name of its own. */
const message = (app: string, liveWorker: string, path: string, exp: number) => enc.encode(`appos-signed-url/v1\n${app}\n${liveWorker}\n${path}\n${exp}`);

/** The `appos-sig` value for one path of one file, good until `exp` (epoch seconds). */
export async function signPath(key: CryptoKey, app: string, liveWorker: string, path: string, exp: number): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message(app, liveWorker, path, exp) as BufferSource));
  return `${exp}.${b64url(mac)}`;
}

/** The expiry a signature names, and its MAC, or undefined for a value that isn't one. */
export function parseSig(value: string): { exp: number; mac: Uint8Array } | undefined {
  const m = /^([1-9][0-9]{0,11})\.([A-Za-z0-9_-]{43})$/.exec(value);
  const mac = m ? fromB64url(m[2]!) : undefined;
  // One spelling per MAC: unused low bits set in the last character are another spelling of the same bytes.
  return m && mac?.length === 32 && b64url(mac) === m[2] ? { exp: Number(m[1]), mac } : undefined;
}

/**
 * Whether `value` signs this path of this file now: well formed, not expired, not further off than the longest
 * lifetime, and the HMAC verifies (WebCrypto's verify, which compares in constant time).
 */
export async function checkSig(key: CryptoKey, value: string, app: string, liveWorker: string, path: string, now = Date.now()): Promise<boolean> {
  const sig = parseSig(value);
  if (!sig || sig.exp * 1000 <= now || sig.exp * 1000 > now + (SIGNED_URL_MAX_S + 60) * 1000) return false;
  return crypto.subtle.verify("HMAC", key, sig.mac as BufferSource, message(app, liveWorker, path, sig.exp) as BufferSource);
}

/** The lifetime an app asked for, in seconds: the default when it names none; undefined when it is out of range. */
export function signedUrlLifetime(options: unknown): number | undefined {
  const ttl = (options as { ttlSeconds?: unknown } | undefined)?.ttlSeconds;
  if (ttl === undefined) return SIGNED_URL_DEFAULT_S;
  return typeof ttl === "number" && Number.isInteger(ttl) && ttl >= 1 && ttl <= SIGNED_URL_MAX_S ? ttl : undefined;
}
