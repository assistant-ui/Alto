// Why a host doesn't let a page's WebSocket in, said on the socket: a browser tells a page nothing of a handshake that
// was refused. The host opens the socket, sends one Statewire `fin` (the protocol's own word for an end and its reason)
// and closes it. The cloud, altod and the host kit say it alike.
import { textUpTo } from "./text-up-to.ts";

/**
 * On a dial's address: "1" for a page that reads a refusal from the socket. Without it the handshake is refused as
 * ever: a page from before this asks over HTTP then, and hears why there.
 */
export const SAYS_WHY_PARAM = "alto_why";
const STATEWIRE_PROTOCOL = "statewire.v1";

/** Whether a request is a page's dial that can be told on its socket why it isn't let in. */
export const hearsWhy = (request: Request): boolean =>
  request.method === "GET" &&
  request.headers.get("upgrade")?.toLowerCase() === "websocket" &&
  new URL(request.url).searchParams.get(SAYS_WHY_PARAM) === "1" &&
  (request.headers.get("sec-websocket-protocol") ?? "").split(",").some((p) => p.trim() === STATEWIRE_PROTOCOL);

/** A refusal is a few words, and there at once: of a longer answer, or one that doesn't end, only its status is said. An app may have written it. */
const MOST = 16 * 1024;
const MOST_MS = 5_000;

/**
 * The reason a page's Statewire acts on, by the answer's status, as it reads one over HTTP. A file that isn't there
 * any more is "gone", which over HTTP only its `error` says.
 */
function reasonOf(status: number, error: unknown): string {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 410 || (status === 404 && error === "no-actor")) return "gone";
  if (status === 429 || status === 503) return "reconnect";
  return status >= 400 && status < 500 ? "protocol-error" : "error";
}

/**
 * An answer that refuses a dial, as what goes on its socket before it closes. `code` is the answer's `error` and `payload`
 * all it says (`hash`, `until`, a waiting build's version), which the page's sheets read.
 */
export async function refusalOf(res: Response): Promise<{ packet: string; close: number }> {
  let said: Record<string, unknown> | undefined;
  if (res.headers.get("content-type")?.includes("json")) {
    const text = await textUpTo(res, MOST, AbortSignal.timeout(MOST_MS)).catch(() => undefined);
    try {
      const body: unknown = text === undefined ? undefined : JSON.parse(text);
      if (typeof body === "object" && body !== null && !Array.isArray(body)) said = body as Record<string, unknown>;
    } catch {
      // Not read: its status says enough.
    }
  } else await res.body?.cancel().catch(() => {});
  // A file's Statewire that refused over HTTP has said it in these words already.
  if (typeof said?.fin === "object" && said.fin !== null) return { packet: JSON.stringify({ fin: said.fin }), close: 1008 };
  const { status } = res;
  const wait = Number(res.headers.get("retry-after") ?? NaN);
  const fin = {
    reason: reasonOf(status, said?.error),
    status,
    message: typeof said?.message === "string" ? said.message : `HTTP ${status}`,
    ...(typeof said?.error === "string" ? { code: said.error } : {}),
    ...(Number.isSafeInteger(wait) && wait >= 0 ? { retry: wait * 1000 } : {}),
    ...(said ? { payload: said } : {}),
  };
  return { packet: JSON.stringify({ fin }), close: status >= 500 ? 1011 : 1008 };
}

/** The subprotocol such a socket is opened with, so that the page's Statewire takes it. */
export const REFUSAL_PROTOCOL = STATEWIRE_PROTOCOL;
