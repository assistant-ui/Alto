// The fragment appOS opens an app's boot page with (AUI-844): `#appos=<base64url(JSON)>`, one reserved key, versioned.
//
//   { v: 1, k?: the app's key }
//
// `k` is the app's key from the page's salt (copyKey in swbn/identity.ts; appOS's is src/lib/origins.ts's): the boot page
// checks its origin's label is labelInChain(the bundle's id, chainOf(the parent's origin, k)). Never the salt itself: the app, on
// the same origin, can read a boot page's address before the boot page clears it (AUI-874), and the key tells it only
// how to compute its own label. Later fields (a nonce, a message) fit in the same object.
//
// The opening message itself still goes by postMessage after appos:ready: carried here (with the shell's seed of the
// bundle's head) it saved nothing measurable, 0 to 3 ms of a 40 to 250 ms open, since that round trip never leaves the
// browser (AUI-844, step 6).

import { fromBase64, toBase64Url } from "./swbn/keys.ts";
const FRAGMENT_KEY = "appos";
const FRAGMENT_VERSION = 1;
/** The most of a fragment the boot page reads. */
const FRAGMENT_MAX = 32 * 1024;
/** A salt (32 random bytes), or an app's key from one (copyKey): base64url. */
export const SALT_RE = /^[A-Za-z0-9_-]{43}$/;

export interface Fragment {
  v: 1;
  k?: string;
}

/** `#appos=…` for `fragment`. */
export function writeFragment(fragment: Omit<Fragment, "v">): string {
  const json = JSON.stringify({ v: FRAGMENT_VERSION, ...fragment });
  return `#${FRAGMENT_KEY}=${toBase64Url(new TextEncoder().encode(json))}`;
}

/** The fragment in `hash` (location.hash), or undefined when it isn't one of appOS's or doesn't parse. */
export function readFragment(hash: string): Fragment | undefined {
  const m = new RegExp(`^#${FRAGMENT_KEY}=([A-Za-z0-9_-]+)$`).exec(hash);
  if (!m || m[1].length > FRAGMENT_MAX) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(fromBase64(m[1])));
  } catch {
    return undefined;
  }
  const f = raw as Partial<Fragment> | null;
  if (!f || typeof f !== "object" || f.v !== FRAGMENT_VERSION) return undefined;
  const out: Fragment = { v: 1 };
  if (typeof f.k === "string" && SALT_RE.test(f.k)) out.k = f.k;
  return out;
}
