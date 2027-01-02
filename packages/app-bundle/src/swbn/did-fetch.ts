// Reads a DID document (did:web: https://<host>/.well-known/did.json or https://<host>/<path>/did.json; did:plc:
// https://plc.directory/<did>) and answers as a small JSON API would: 200 with the document, 404 when there is none, 422
// when it is another DID's, 400 for an unsupported DID, 502 when the publisher could not be asked.
//
// Any browser page or worker runs it straight from the publisher (browserDidFetch, the default in identity.ts): the
// sandbox's boot page and service worker, the dashboard, and host pages through @alto-os/shell's checkKeys. It reads the
// document with no credentials, so no server of Alto's learns which app runs (AUI-856). The publisher must send
// Access-Control-Allow-Origin: * (plc.directory does); one that doesn't can't be read, and the app doesn't install.
// And Alto's cloud (workers/cloud/worker.ts), server side, for what it deploys.
import { compressP384, parseMultikey, toMultikey, type PublicKey } from "./keys.ts";

// DIDs (canonical forms only; anything else is refused before hashing)
//   did:key:z82L…               a P-384 key (multicodec 0x1201, compressed,
//                               base58btc): every new did:key.
//   did:key:z6Mk…               an Ed25519 key (multicodec 0xed01): made
//                               before Dec 19, 2026, still read and verified.
//                               Needs no network: only that key may sign.
//                               Apps made on this device and anonymous apps.
//   did:web:<host>[:<path>…]    keys from https://<host>/.well-known/did.json
//                               (no path) or https://<host>/<path…>/did.json.
//                               Lowercase public host, no port, no special-use
//                               names; %XX in paths uppercase and only where
//                               needed; no query or fragment.
//   did:plc:<24 base32>         keys from https://plc.directory/<did>.
export type AppIdentity =
  | { method: "key"; id: string; key: PublicKey }
  | { method: "web"; id: string; host: string; path: string[]; url: string }
  | { method: "plc"; id: string; url: string };

const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PATH_SEGMENT = /^(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/;
/** Hosts that name private or special-use networks (RFC 6761 and friends). */
const SPECIAL_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|onion|invalid|test|alt)$/;
export const PLC = /^did:plc:[a-z2-7]{24}$/;

/** True for a public hostname: 2+ lowercase DNS labels, not an IP. */
function isPublicHostname(host: string): boolean {
  if (host.length > 253) return false;
  const labels = host.split(".");
  return (
    labels.length >= 2 &&
    labels.every((l) => DNS_LABEL.test(l)) &&
    !/^[0-9]+$/.test(labels[labels.length - 1])
  );
}

/** True for a public hostname that names no private or special-use network. */
export function isPublicHost(host: string): boolean {
  return isPublicHostname(host) && !SPECIAL_HOST.test(host);
}

/** The did:key for a public key (P-384 compressed 49B, uncompressed 97B, or PublicKey). */
export function didKeyFor(input: Uint8Array | PublicKey): string {
  const key: PublicKey =
    input instanceof Uint8Array
      ? input.length === 97
        ? { type: "p384", raw: compressP384(input) }
        : input.length === 49
          ? { type: "p384", raw: input }
          : { type: "ed25519", raw: input }
      : input;
  return `did:key:${toMultikey(key)}`;
}

function parseDidWeb(id: string): AppIdentity | undefined {
  const parts = id.slice("did:web:".length).split(":");
  // No ports (%3A), no uppercase, no special-use or private names.
  const host = parts[0];
  if (!isPublicHostname(host) || SPECIAL_HOST.test(host)) return undefined;
  const path = parts.slice(1);
  if (path.some((s) => !PATH_SEGMENT.test(s) || s === "." || s === "..")) return undefined;
  // Percent-encode only what must be: an encoded unreserved character has a
  // shorter spelling, so it would be a second DID for the same document.
  for (const m of path.join("").matchAll(/%([0-9A-F]{2})/g)) {
    if (/[A-Za-z0-9._~-]/.test(String.fromCharCode(parseInt(m[1], 16)))) return undefined;
  }
  const url = `https://${host}/${path.length ? `${path.join("/")}/did.json` : ".well-known/did.json"}`;
  return { method: "web", id, host, path, url };
}

/** Parses a DID this sandbox can run, or returns undefined. A did:key is a P-384 or an Ed25519 key. */
export function parseDid(id: unknown): AppIdentity | undefined {
  if (typeof id !== "string" || id.length > 2048) return undefined;
  if (id.startsWith("did:key:")) {
    // New did:keys are P-384 (signing.ts, the CLI's keygen). Ed25519 ones (z6Mk…) are still read and verified: a
    // did:key is its key and can't rotate, so refusing them would strand the apps already made with one (Riff,
    // Indexical, PR Summaries, the Board before its did:web, every app made on a device before Dec 19, 2026) and
    // their data. Parsing goes through parseMultikey, which yields only these two types.
    const key = parseMultikey(id.slice("did:key:".length));
    if (!key || didKeyFor(key) !== id) return undefined;
    return { method: "key", id, key };
  }
  if (id.startsWith("did:web:")) return parseDidWeb(id);
  if (PLC.test(id)) return { method: "plc", id, url: `https://plc.directory/${id}` };
  return undefined;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const DOC_MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5000;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/**
 * Reads at most `max` bytes of a body; undefined if it is bigger. With `ms`, a body that isn't all there by then rejects;
 * either way the body is cancelled, so the request lets go. Pass `ms` only for a body no fetch signal already guards.
 */
export async function readCapped(res: Response, max: number, ms?: number): Promise<Uint8Array | undefined> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > max) return undefined;
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  let late = false;
  const timer =
    ms === undefined
      ? undefined
      : setTimeout(() => {
          late = true;
          void reader.cancel().catch(() => {});
        }, ms);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      // The cancel ends the read as if the body were done: what came isn't all of it.
      if (late) throw new Error("The body didn't come in time.");
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel().catch(() => {});
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const JSON_TYPE = /^application\/(did\+ld\+json|did\+json|ld\+json|json)\s*(;|$)/i;

/**
 * Fetches a DID document. HTTPS only, no redirects at all, 64 KB at most,
 * 5 s timeout, a JSON content type. Only canonical public hosts get this
 * far (parseDid refuses ports, IP literals, localhost and other special-use
 * names); Workers can't reach private networks anyway. Answers 200 with
 * the JSON, 404 if there is none, 422 if it is for another DID, 400 for an
 * unsupported DID and 502 when the publisher could not be asked, with `why` in a word or two for a log: it never names the
 * DID or its address.
 */
export async function fetchDidDocument(url: URL, fetcher: Fetch = fetch): Promise<Response> {
  const did = parseDid(url.searchParams.get("id") ?? "");
  if (!did || did.method === "key") return json({ error: "id must be a did:web or did:plc" }, 400);
  // parseDid wrote it: https, no port.
  const target = new URL(did.url);
  const unread = (why: string, error: string) => json({ error, why }, 502);
  let res: Response;
  try {
    res = await fetcher(target.href, {
      // No redirects at all. Alto's cloud Worker doesn't take redirect: "error" (that needs the flag fetch_redirect_error,
      // or a compatibility date from 2026-12-22 on), so take the 3xx as is ("manual") and refuse it below.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/did+json, application/json" },
    });
  } catch (e) {
    return unread(e instanceof Error ? e.name : "failed", `could not fetch ${target.href} (redirects are not followed)`);
  }
  try {
    if (res.status >= 300 && res.status < 400) return unread(`status ${res.status}`, "redirects are not followed");
    if (res.status === 404 || res.status === 410) return json({ error: `no DID document at ${target.href}` }, 404);
    if (!res.ok) return unread(`status ${res.status}`, `${target.host} answered ${res.status}`);
    if (!JSON_TYPE.test(res.headers.get("content-type") ?? "")) {
      return unread("not served as JSON", "the DID document must be served as JSON");
    }
    const bytes = await readCapped(res, DOC_MAX_BYTES);
    if (!bytes) return unread("too big", "DID document is over 64 KB");
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return unread("not JSON", "DID document is not valid JSON");
    }
    if ((parsed as { id?: unknown } | null)?.id !== did.id) {
      // An answer, not an outage: the publisher serves no document for this DID.
      return json({ error: `the document at ${target.href} is not for ${did.id}` }, 422);
    }
    return json(parsed, 200);
  } finally {
    await res.body?.cancel().catch(() => {});
  }
}


/** The header a DID document's host must send for a browser to read it. */
export const DID_CORS_HEADER = "Access-Control-Allow-Origin: *";

/**
 * A DID document read straight from its publisher, in a browser: for a `/__alto/did?id=<did>` style request (the
 * fetcher allowedKeys takes, identity.ts). No credentials, no referrer, no cache, no redirects.
 */
export function browserDidFetch(u: string): Promise<Response> {
  return fetchDidDocument(new URL(u, "https://did.invalid"), (href, init) =>
    fetch(href, { ...init, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", mode: "cors" }),
  );
}

/**
 * Start a publisher lookup while the bundle arrives. Only the verifier's request for that exact DID may take
 * the answer, once. Each side of the frame does its own lookup, even when the parent suggested the DID.
 */
export function prefetchDid(id: unknown): typeof browserDidFetch {
  const did = parseDid(id);
  if (!did || did.method === "key") return browserDidFetch;
  const url = `/__alto/did?id=${encodeURIComponent(did.id)}`;
  let pending: Promise<Response> | undefined = browserDidFetch(url);
  pending.catch(() => {});
  return (u) => {
    if (u !== url || !pending) return browserDidFetch(u);
    const answer = pending;
    pending = undefined;
    return answer;
  };
}
