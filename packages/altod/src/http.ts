/** On an agent's call to a file, from this host alone (toApp drops a caller's own): the agent's name. */
export const AGENT_HEADER = "x-alto-agent";
/** How long a call to a file may run, in ms, from this host alone as the agent's name is: an agent's tool call has longer than others. */
export const CALL_TIME_HEADER = "x-alto-call-time";
/**
 * On the owner program's own call to a file, from callFile alone (it drops any other): a secret of this process, so that
 * no request from outside can carry it. As an x-alto-* header it never reaches the app.
 */
export const HOST_CALL_HEADER = "x-alto-host-call";
/** On a screen's call, from server.ts alone: the build that has to run it (screenRefusal). Any other build refuses. */
export const SCREEN_BUILD_HEADER = "x-alto-screen-build";
/** Pinboard's wire REFUSAL_HEADER: each 503 Pinboard mints itself names its reason here. */
export const REFUSAL_HEADER = "pinned-refusal";
/** Pinboard's reason when every box slot is taken. */
export const CAPACITY_REFUSAL = "instance-capacity";

export const CLIENT_DOC_BYTES = 16 * 1024;
export const MAX_CLIENT_FETCHES = 4;

export const clientLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

/** Any origin, no credentials: a shell anywhere may call; only its token and key make a call stand. */
export function cors(): Record<string, string> {
  return { "access-control-allow-origin": "*", "access-control-expose-headers": "*" };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...cors(), ...headers } });
export const fail = (status: number, error: string, message: string, extra: Record<string, unknown> = {}) => json({ error, message, ...extra }, status);

/** A body up to `max` bytes as text, or undefined past it. */
export async function readCapped(source: Request | Response, max: number): Promise<string | undefined> {
  const bytes = await readBytes(source, max);
  return bytes && new TextDecoder().decode(bytes);
}

export async function readBytes(source: Request | Response, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const declared = Number(source.headers.get("content-length") ?? "0");
  if (declared > max) {
    void source.body?.cancel().catch(() => {});
    return undefined;
  }
  if (!source.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let n = 0;
  // Returning from a for-await loop would let a failed cancellation override the size refusal.
  const reader = source.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > max) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/**
 * The request as made to this host's own origin. Behind a proxy (tailscale serve, Caddy) altod sees plain http and
 * whatever Host the proxy or the caller sent; the host is only ever its --origin, so nothing (the app tokens' issuer,
 * the broker's own-shell check) takes its address from the request.
 */
export function atOrigin(request: Request, origin: string): Request {
  const url = new URL(request.url);
  if (url.origin === origin) return request;
  const body = request.method === "GET" || request.method === "HEAD" ? null : request.body;
  return new Request(`${origin}${url.pathname}${url.search}`, {
    method: request.method,
    headers: request.headers,
    body,
    signal: request.signal,
    redirect: "manual",
    ...(body ? { duplex: "half" } : {}),
  } as RequestInit);
}

export function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors())) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function preflight(request: Request, methods = "GET, HEAD, POST, PUT, PATCH, DELETE"): Response {
  const asked = request.headers.get("access-control-request-headers") ?? "";
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": methods,
      // Authorization isn't covered by "*": name what the request asks for.
      ...(asked && asked.length <= 2048 ? { "access-control-allow-headers": asked } : {}),
      ...(request.headers.get("access-control-request-private-network") === "true" ? { "access-control-allow-private-network": "true" } : {}),
      "access-control-max-age": "600",
      vary: "access-control-request-headers, access-control-request-private-network",
    },
  });
}

export function seeOther(location: string, cookies: string[]): Response {
  const headers = new Headers({ location, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 303, headers });
}
