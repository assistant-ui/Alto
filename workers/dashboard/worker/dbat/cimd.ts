// A shell's client metadata document (CIMD) at its client_id URL, fetched server side by the host's DBAT routes
// (client_name, redirect_uris; the dashboard Worker's DBAT broker).
// Anyone can name the URL, so the fetch is bounded: no redirects, CIMD_MS for all of it, CIMD_MAX bytes read at most
// (readCapped stops reading past it, with or without a Content-Length). Documents that loaded are kept CIMD_KEEP_MS.
import { readCapped } from "../../../../packages/app-bundle/src/swbn/did-fetch.ts";
import { loopback } from "../../../../packages/protocol/src/web-origin.ts";

const CIMD_MAX = 16 * 1024;
const CIMD_MS = 5_000;
const CIMD_KEEP_MS = 5 * 60_000;
const kept = new Map<string, { at: number; doc: Record<string, unknown> }>();

/**
 * The JSON object at `url` whose client_id is `url`, or undefined: none, not JSON, too big, too slow, a redirect, or
 * another client_id. https only, unless `local` (the caller runs on this machine) and the URL is on this machine too.
 */
export async function fetchCimd(url: URL, { local = false, fetchFn = fetch }: { local?: boolean; fetchFn?: typeof fetch } = {}): Promise<Record<string, unknown> | undefined> {
  if (url.protocol !== "https:" && !(local && url.protocol === "http:" && loopback(url.hostname))) return undefined;
  const hit = kept.get(url.href);
  if (hit && Date.now() - hit.at < CIMD_KEEP_MS) return hit.doc;
  const started = Date.now();
  let doc: unknown;
  try {
    const res = await fetchFn(url.href, { redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(CIMD_MS) });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return undefined;
    }
    const bytes = await readCapped(res, CIMD_MAX, Math.max(1, CIMD_MS - (Date.now() - started)));
    if (!bytes) return undefined;
    doc = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || (doc as { client_id?: unknown }).client_id !== url.href) return undefined;
  if (kept.size >= 256) kept.delete(kept.keys().next().value!);
  kept.set(url.href, { at: Date.now(), doc: doc as Record<string, unknown> });
  return doc as Record<string, unknown>;
}
