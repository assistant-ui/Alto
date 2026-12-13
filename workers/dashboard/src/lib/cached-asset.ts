// A static asset a worker keeps per isolate (the dashboard's shell page, the sandbox's boot.html and sw.js), answered
// as env.ASSETS would answer it, 304s included.

export interface CachedAsset {
  body: ArrayBuffer;
  contentType: string;
  etag?: string;
  /** Sent with the 200 and the 304 alike (the dashboard's Link preloads). */
  headers?: Record<string, string>;
}

/**
 * If-None-Match compared weakly (RFC 9110 13.1.2), as the assets worker does: Cloudflare weakens the ETag it compresses
 * under, so the browser sends back W/"…" for the strong tag kept here. A list and * count too.
 */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === "*") return true;
  const opaque = (tag: string) => tag.trim().replace(/^W\//, "");
  const want = opaque(etag);
  return ifNoneMatch.split(",").some((tag) => opaque(tag) === want);
}

/** The asset for `request`: 304 when If-None-Match matches its ETag, no body for a HEAD. */
export function cachedResponse(asset: CachedAsset, request: Request): Response {
  const headers = new Headers({ ...asset.headers, "Content-Type": asset.contentType });
  if (asset.etag) headers.set("ETag", asset.etag);
  if (asset.etag && etagMatches(request.headers.get("If-None-Match"), asset.etag)) return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(asset.body.byteLength));
  return new Response(request.method === "HEAD" ? null : asset.body, { status: 200, headers });
}
