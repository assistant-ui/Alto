// Range requests on the bundles appOS hosts keep (docs/host-contract.md, "Bundles by hash"): the shell's sandbox
// opens an app by reading its .swbn a range at a time from another origin (src/lib/swbn/range.ts), so these answers
// are public and readable cross-origin. A single range only (`bytes=a-b`, `a-`, `-n`): what the sandbox sends, and a
// CORS-safelisted header, so its reads need no preflight.

/** A byte range, end exclusive. */
export interface ByteRange {
  start: number;
  end: number;
}

/**
 * The one range a Range header asks of `size` bytes: undefined for none, a malformed header or several ranges (the
 * whole file answers), "unsatisfiable" for a range past the end (416).
 */
export function parseRange(value: string | null, size: number): ByteRange | "unsatisfiable" | undefined {
  const m = value && /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!m || (m[1] === "" && m[2] === "")) return undefined;
  if (m[1] === "") {
    const n = Number(m[2]);
    return n === 0 || size === 0 ? "unsatisfiable" : { start: Math.max(0, size - n), end: size };
  }
  const start = Number(m[1]);
  if (m[2] !== "" && Number(m[2]) < start) return undefined;
  const end = m[2] === "" ? size : Math.min(size, Number(m[2]) + 1);
  return start >= size ? "unsatisfiable" : { start, end };
}

/** Headers every bundle answer carries: any origin may read it, by ranges. */
export function rangeHeaders(h: Headers): Headers {
  h.set("Accept-Ranges", "bytes");
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  return h;
}

/** The answer to `range` of `size` bytes: 416, else 206 with the bytes `body` gives (the range's, exactly). */
export function rangeAnswer(range: ByteRange | "unsatisfiable", size: number, headers: Headers, body: () => BodyInit | null): Response {
  const h = rangeHeaders(new Headers(headers));
  h.delete("Content-Encoding");
  if (range === "unsatisfiable") {
    h.set("Content-Range", `bytes */${size}`);
    h.set("Content-Length", "0");
    return new Response(null, { status: 416, headers: h });
  }
  h.set("Content-Range", `bytes ${range.start}-${range.end - 1}/${size}`);
  h.set("Content-Length", String(range.end - range.start));
  return new Response(body(), { status: 206, headers: h });
}
