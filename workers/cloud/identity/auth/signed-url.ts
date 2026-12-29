import { toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys";
import { isPlatformHeader } from "../../../../packages/protocol/src/cloud-headers";
// Signed URLs: an app's LiveWorker asks for a URL of one path under its own file's
// address (env.alto.signUrl), and the edge lets GET and HEAD of exactly that path through until it expires, with no
// sign-in: for a program that can't sign in, such as `npm i '<signed URL of <address>/pkg.tgz>'`.
// Pure: the HMAC, the rules and the headers an answer goes out with. The key is the deployment's own (KeyStore
// urlSecret), and the signed message names the deployment's origin, the file (its app and LiveWorker id), the path
// inside it, the open-web grant it was signed under and the expiry, so a signature fits that path of that file alone,
// at any address the file has, while that grant stands: closing the file to the web ends it for good.

/** The query parameter: `alto-sig=<expiry, epoch seconds>.<the grant's at, epoch ms>.<HMAC-SHA256, base64url>`. */
export const SIG_PARAM = "alto-sig";
/** A URL's lifetime when the app names none, and the most it may ask for. */
const SIGNED_URL_DEFAULT_S = 15 * 60;
const SIGNED_URL_MAX_S = 60 * 60;
/** How far a signature's expiry may be past the longest lifetime when it is checked: clocks differ a little. */
const SKEW_S = 60;

const enc = new TextEncoder();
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

/** A segment in its one spelling: percent-encoded (uppercase hex) but for the characters a path segment takes as is. */
const encodeSegment = (s: string) => encodeURIComponent(s).replace(/%(24|26|2B|2C|3A|3B|3D|40)/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/**
 * A path inside a file in its one spelling, as it is signed, checked and handed to the app: each segment decoded and
 * encoded again (so `/a%2Eb`, `/a%2eb` and `/a.b` are the same path), or undefined for anything that isn't one or
 * more segments under the file: an empty segment (`//`, a trailing `/`), `.` or `..` however spelled, a `/`, `\` or
 * control character once decoded, a `?` or `#`, a malformed escape, a first segment that is the platform's (`_…`), or
 * more than 512 characters.
 */
export function canonicalPath(path: unknown): string | undefined {
  if (typeof path !== "string" || !path.startsWith("/") || path.length < 2 || path.length > 512 || /[?#]/.test(path)) return undefined;
  const segments: string[] = [];
  for (const raw of path.slice(1).split("/")) {
    let s: string;
    try {
      s = decodeURIComponent(raw);
    } catch {
      return undefined;
    }
    if (s === "" || s === "." || s === ".." || /[/\\\u0000-\u001f\u007f]/.test(s)) return undefined;
    try {
      segments.push(encodeSegment(s));
    } catch {
      return undefined; // a lone surrogate
    }
  }
  const clean = `/${segments.join("/")}`;
  return segments[0]!.startsWith("_") || clean.length > 512 ? undefined : clean;
}

/** What the signature covers: the deployment, the file, the path inside it, the grant and the expiry, under a name of its own. */
const message = (origin: string, app: string, liveWorker: string, path: string, grant: number, exp: number) =>
  enc.encode(`appos-signed-url/v2\n${origin}\n${app}\n${liveWorker}\n${path}\n${grant}\n${exp}`);

/** Where a signature is good: the deployment's origin, the file's app and LiveWorker id, and a canonical path. */
interface SignedTarget {
  origin: string;
  app: string;
  liveWorker: string;
  path: string;
}

/**
 * The `alto-sig` value for one path of one file, good until `exp` (epoch seconds) while the file's open-web grant is
 * the one made at `grant` (its `at`, epoch ms): the runner refuses it under any other.
 */
export async function signPath(key: CryptoKey, t: SignedTarget, grant: number, exp: number): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message(t.origin, t.app, t.liveWorker, t.path, grant, exp) as BufferSource));
  return `${exp}.${grant}.${toBase64Url(mac)}`;
}

/** The expiry and grant a signature names, and its MAC, or undefined for a value that isn't one. */
function parseSig(value: string): { exp: number; grant: number; mac: Uint8Array } | undefined {
  const m = /^([1-9][0-9]{0,11})\.([1-9][0-9]{0,14})\.([A-Za-z0-9_-]{43})$/.exec(value);
  const mac = m ? fromB64url(m[3]!) : undefined;
  // One spelling per MAC: unused low bits set in the last character are another spelling of the same bytes.
  return m && mac?.length === 32 && toBase64Url(mac) === m[3] ? { exp: Number(m[1]), grant: Number(m[2]), mac } : undefined;
}

/**
 * Whether `value` signs this path of this file now: well formed, not expired, not further off than the longest
 * lifetime (whatever was signed), and the HMAC verifies (WebCrypto's verify, which compares in constant time) over
 * the grant it names. Answers the expiry and grant it names; undefined when it doesn't sign it. Whether that grant
 * still stands is the file's runner's to check.
 */
export async function checkSig(key: CryptoKey, value: string, t: SignedTarget): Promise<{ exp: number; grant: number } | undefined> {
  const now = Date.now();
  const sig = parseSig(value);
  if (!sig || sig.exp * 1000 <= now || sig.exp * 1000 > now + (SIGNED_URL_MAX_S + SKEW_S) * 1000) return undefined;
  const ok = await crypto.subtle.verify("HMAC", key, sig.mac as BufferSource, message(t.origin, t.app, t.liveWorker, t.path, sig.grant, sig.exp) as BufferSource);
  return ok ? { exp: sig.exp, grant: sig.grant } : undefined;
}

/**
 * Headers an app's answer at a signed URL never carries (its cookies go in AppEntry's withoutCookies, as every app answer's
 * do): the platform's own; those a CDN or a proxy would
 * cache it by past its expiry; those that act on the client beyond this one answer (clearing its site data, a refresh
 * to elsewhere, preloads); and CORS, so no page elsewhere reads it.
 */
const SIGNED_DROPPED = new Set(["cdn-cache-control", "cloudflare-cdn-cache-control", "surrogate-control", "expires", "clear-site-data", "refresh", "link"]);

/**
 * An app's answer as the cloud sends it on: never cached, never sniffed, and (`sandbox`) nothing a browser runs. `out`
 * is a copy the caller made, changed in place.
 */
export function sealAnswer(out: Response, sandbox = false): Response {
  out.headers.set("Cache-Control", "no-store");
  out.headers.set("X-Content-Type-Options", "nosniff");
  if (sandbox) out.headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  return out;
}

/** The app's answer at a signed URL as it goes out: without SIGNED_DROPPED, x-alto-* or CORS; no-store, nosniff, sandboxed. */
export function signedAnswer(res: Response): Response {
  const out = new Response(res.body, res);
  for (const k of [...out.headers.keys()]) {
    const name = k.toLowerCase();
    if (SIGNED_DROPPED.has(name) || isPlatformHeader(name) || name.startsWith("access-control-")) out.headers.delete(k);
  }
  return sealAnswer(out, true);
}

/** The lifetime an app asked for, in seconds: the default when it names none; undefined when it is out of range. */
export function signedUrlLifetime(options: unknown): number | undefined {
  const ttl = (options as { ttlSeconds?: unknown } | null | undefined)?.ttlSeconds;
  if (ttl === undefined) return SIGNED_URL_DEFAULT_S;
  return typeof ttl === "number" && Number.isInteger(ttl) && ttl >= 1 && ttl <= SIGNED_URL_MAX_S ? ttl : undefined;
}
