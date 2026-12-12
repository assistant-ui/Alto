// Reads a DID document (did:web: https://<host>/.well-known/did.json or https://<host>/<path>/did.json; did:plc:
// https://plc.directory/<did>) and answers as a small JSON API would: 200 with the document, 404 when there is none, 422
// when it is another DID's, 400 for an unsupported DID, 502 when the publisher could not be asked.
//
// Two places run it. The sandbox's boot page, in the browser (browserDidFetch, the default in identity.ts): it reads
// the document straight from the publisher, with no credentials, so the sandbox's server never learns which app runs
// (AUI-856). The publisher must send Access-Control-Allow-Origin: * (plc.directory does); one that doesn't can't be
// read, and the app doesn't install. And appOS's cloud (workers/cloud/worker.ts), server side, for what it deploys.
import { parseDid } from "./identity.ts";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const DOC_MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5000;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** Reads at most `max` bytes of a body; undefined if it is bigger. */
export async function readCapped(res: Response, max: number): Promise<Uint8Array | undefined> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > max) return undefined;
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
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
 * unsupported DID and 502 when the publisher could not be asked.
 */
export async function fetchDidDocument(url: URL, fetcher: Fetch = fetch): Promise<Response> {
  const did = parseDid(url.searchParams.get("id") ?? "");
  if (!did || did.method === "key") return json({ error: "id must be a did:web or did:plc" }, 400);
  const target = new URL(did.url);
  if (target.protocol !== "https:" || target.port !== "") return json({ error: "https on 443 only" }, 400);
  let res: Response;
  try {
    res = await fetcher(target.href, {
      // No redirects at all. Workers' fetch has no redirect: "error", so take
      // the 3xx as is ("manual") and refuse it below.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/did+json, application/json" },
    });
  } catch {
    return json({ error: `could not fetch ${target.href} (redirects are not followed)` }, 502);
  }
  try {
    if (res.status >= 300 && res.status < 400) return json({ error: "redirects are not followed" }, 502);
    if (res.status === 404 || res.status === 410) return json({ error: `no DID document at ${target.href}` }, 404);
    if (!res.ok) return json({ error: `${target.host} answered ${res.status}` }, 502);
    if (!JSON_TYPE.test(res.headers.get("content-type") ?? "")) {
      return json({ error: "the DID document must be served as JSON" }, 502);
    }
    const bytes = await readCapped(res, DOC_MAX_BYTES);
    if (!bytes) return json({ error: "DID document is over 64 KB" }, 502);
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return json({ error: "DID document is not valid JSON" }, 502);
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
 * A DID document read straight from its publisher, in a browser: for a `/__appos/did?id=<did>` style request (the
 * resolvers' contract, identity.ts). No credentials, no referrer, no cache, no redirects.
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
  const url = `/__appos/did?id=${encodeURIComponent(did.id)}`;
  let pending: Promise<Response> | undefined = browserDidFetch(url);
  pending.catch(() => {});
  return (u) => {
    if (u !== url || !pending) return browserDidFetch(u);
    const answer = pending;
    pending = undefined;
    return answer;
  };
}
