// The fragment appOS opens an app's boot page with (AUI-844): `#appos=<base64url(JSON)>`, one reserved key, versioned.
//
//   { v: 1, k?: the app's key, h?: the app's own fragment }
//
// `k` is the app's key from the page's salt (copyKey in swbn/identity.ts; appOS's is src/lib/origins.ts's): the boot page
// checks its origin's label is labelInKeyed(the bundle's id, the parent's origin, k). Never the salt itself: the app, on
// the same origin, can read a boot page's address before the boot page clears it (AUI-874), and the key tells it only
// how to compute its own label. The boot page puts its address back to the app's own fragment (`h`) all the same. Later
// fields (a nonce, a message) fit in the same object.
//
// The opening message itself still goes by postMessage after appos:ready: carried here (with the shell's seed of the
// bundle's head) it saved nothing measurable, 0 to 3 ms of a 40 to 250 ms open, since that round trip never leaves the
// browser (AUI-844, step 6).

export const FRAGMENT_KEY = "appos";
export const FRAGMENT_VERSION = 1;
/** The most of a fragment the boot page reads. */
export const FRAGMENT_MAX = 32 * 1024;
/** A salt (32 random bytes), or an app's key from one (copyKey): base64url. */
export const SALT_RE = /^[A-Za-z0-9_-]{43}$/;

export interface Fragment {
  v: 1;
  k?: string;
  h?: string;
}

export function toBase64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text: string): Uint8Array {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** `#appos=…` for `fragment`. */
export function writeFragment(fragment: Omit<Fragment, "v">): string {
  const json = JSON.stringify({ v: FRAGMENT_VERSION, ...fragment });
  return `#${FRAGMENT_KEY}=${toBase64url(new TextEncoder().encode(json))}`;
}

/** The fragment in `hash` (location.hash), or undefined when it isn't one of appOS's or doesn't parse. */
export function readFragment(hash: string): Fragment | undefined {
  const m = new RegExp(`^#${FRAGMENT_KEY}=([A-Za-z0-9_-]+)$`).exec(hash);
  if (!m || m[1].length > FRAGMENT_MAX) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(fromBase64url(m[1])));
  } catch {
    return undefined;
  }
  const f = raw as Partial<Fragment> | null;
  if (!f || typeof f !== "object" || f.v !== FRAGMENT_VERSION) return undefined;
  const out: Fragment = { v: 1 };
  if (typeof f.k === "string" && SALT_RE.test(f.k)) out.k = f.k;
  if (typeof f.h === "string" && f.h.startsWith("#") && f.h.length < 4096) out.h = f.h;
  return out;
}
