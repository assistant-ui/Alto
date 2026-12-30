import { CLIENT_IP_HEADER } from "../../../packages/protocol/src/cloud-headers";

/** What a forward carries on: never how to treat a redirect, which forwardTo alone says. */
export type Forward = Pick<RequestInit, "method" | "headers" | "body">;

/**
 * Sends a request on to the cloud (its ShellEntry or AppEntry), the one way every forward goes. A redirect the cloud
 * answers is the browser's to follow, never this Worker's: followed here it would go back into the cloud, and a sign-in's
 * way to its provider, with its flow cookie, would never reach the person. The request is made before anything is sent,
 * so one that can't be made throws at once, as this Worker's own fault.
 */
export function forwardTo(to: { fetch(request: Request): Promise<Response> }, url: URL | string, forward: Forward = {}): Promise<Response> {
  return to.fetch(new Request(url, { ...forward, redirect: "manual" })).then((res) => (res.status >= 500 ? cloudMade(res) : res));
}

/** On a 5xx answer inside this Worker: the cloud made it, or it stands for a cloud that was cut. It never leaves (worker.ts noted). */
export const CLOUD_MADE = "x-alto-cloud-made";

export function cloudMade(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set(CLOUD_MADE, "1");
  return out;
}

/** Whether the request may change something (it has a body to pass on). */
export const isWrite = (request: Request) => request.method !== "GET" && request.method !== "HEAD";

/** A new Headers with only these of the request's, where set. */
export function pickHeaders(request: Request, names: string[]): Headers {
  const headers = new Headers();
  for (const name of names) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  return headers;
}

/** A WebSocket handshake's headers, passed on as they came. */
export const SOCKET_HEADERS = ["upgrade", "connection", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"];

/** Sent by a browser: an Origin or fetch metadata, or (`cookie`) a cookie. Routes for programs refuse these. */
export function fromBrowser(request: Request, cookie = true): boolean {
  const h = request.headers;
  return h.get("origin") !== null || h.get("sec-fetch-site") !== null || (cookie && h.get("cookie") !== null);
}

/** Whose address a call comes from, for the cloud's limits per address: this Worker's word, over any the client sent. */
export const setClientIp = (headers: Headers, request: Request) => headers.set(CLIENT_IP_HEADER, request.headers.get("cf-connecting-ip") ?? "unknown");

/**
 * A browser loading a page: a navigation (Sec-Fetch-Mode, which every current browser sends), or, from one that
 * sends no fetch metadata, a GET for HTML without credentials. A file's address is then the shell's page;
 * anything else at it is for the file (address()).
 */
export function isPageLoad(request: Request): boolean {
  const h = request.headers;
  const mode = h.get("sec-fetch-mode");
  const dest = h.get("sec-fetch-dest");
  if (mode === "navigate" || dest === "document") return true;
  if (mode !== null || dest !== null || h.get("sec-fetch-site") !== null) return false;
  return (request.method === "GET" || request.method === "HEAD") && !h.has("authorization") && (h.get("accept") ?? "").includes("text/html");
}
