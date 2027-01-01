import { AGENT_HEADER, CALL_TIME_HEADER, CAPACITY_REFUSAL, REFUSAL_HEADER, fail, json, readBytes, withCors } from "./http.ts";
import { ROLE_CAP_HEADER, isProxyHeader } from "../../protocol/src/cloud-headers.ts";
import type { ScreenFrame } from "../../protocol/src/screen-calls.ts";

export const INTERNAL = "http://altod.internal/file";

/** What a stream whose sign-in has ended fails with. */
export const SIGN_IN_ENDED = new Error("The sign-in this answer was streaming to has ended.");

/** The refusal for a caller whose sign-in or app token has ended since its request began; undefined while it lasts. */
export type Ended = () => Response | undefined;

/** Who a call to a file is from: the owner, by one of this host's doors. Made by the door, never read from the request. */
export interface Caller {
  ended: Ended;
  /** The most it runs as, where its token says so. */
  cap?: "viewer" | undefined;
  /** From a view or locked screen, where its token says so: its file's _info and the methods that screen lists, on its own build. */
  screen?: ScreenFrame | undefined;
  /** The agent of the owner's it is from, by name. */
  agent?: string | undefined;
  /** From the program altod runs in (server.ts asOwner), so it may name no build: the file's own runs it. */
  inProcess?: true;
  /** How long it may run, where that is longer than any other call. */
  callMs?: number;
  /** That program's own call: the app sees the role `host` beside `owner`. */
  host?: boolean;
}

export function boxRequests(maxBoxes: number, callFile: (id: string, request: Request, by: Caller) => Promise<Response>) {
  /** A request for the app's own code, at the file's path `rest`, with a body of at most `max` bytes. */
  async function toApp(
    request: Request,
    id: string,
    rest: string[],
    max: number,
    by: Caller,
  ): Promise<Response> {
    const method = request.method;
    const bytes = method === "GET" || method === "HEAD" ? null : await readBytes(request, max);
    if (bytes === undefined)
      return fail(413, "too-big", `Request bodies to a live file here are capped at ${max / 1024 / 1024} MB.`);
    // readBytes checks Content-Length even for a missing body, then returns the same bytes as for an empty stream.
    const body = request.body === null ? null : bytes;
    // What the caller sent for the host stays with the host: the app never sees its token or proof, nor what a proxy
    // added about them. Pinboard's own headers (pinboard-epoch tears an instance down) are for this process to set, never
    // a caller, and so is the agent.
    const headers = new Headers(request.headers);
    for (const k of ["authorization", "dpop", "cookie", "host", AGENT_HEADER, CALL_TIME_HEADER]) headers.delete(k);
    for (const k of Array.from(headers.keys())) if (k.startsWith("pinboard-") || k.startsWith("pinned-") || isProxyHeader(k)) headers.delete(k);
    if (by.agent) headers.set(AGENT_HEADER, by.agent);
    if (by.callMs) headers.set(CALL_TIME_HEADER, String(by.callMs));
    // The file's own handler reads the cap from the call (files.ts callerOf): a token's is put there, whatever the caller sent.
    if (by.cap) headers.set(ROLE_CAP_HEADER, by.cap);
    // The file's own path, as the shell sent it (already free of dot segments): never decoded and encoded again, which
    // would turn %252e%252e into a ".." the internal URL resolves. The URL it makes must stay inside this file.
    const url = new URL(request.url);
    const inner = new URL(`${INTERNAL}/${id}/app/${rest.join("/")}${url.search}`);
    if (!inner.pathname.startsWith(`/file/${id}/app/`) || /\\|%5c/i.test(inner.pathname)) return fail(400, "bad-path", "Not a path of this live file.");
    return fromBoxes(await callFile(id, new Request(inner, { method, headers, body }), by));
  }

  /**
   * A box's answer for the shell; Pinboard's own refusal when every box slot is taken says so in this host's words.
   * Pinboard's refusals are recognized by REFUSAL_HEADER, never by their body.
   */
  async function fromBoxes(res: Response): Promise<Response> {
    if (res.headers.get(REFUSAL_HEADER) === CAPACITY_REFUSAL) {
      await res.body?.cancel();
      return json({ error: "host-busy", message: `This host runs at most ${maxBoxes} files at once, and all of them are in use. Try again once one is idle.` }, 503, { "retry-after": "1" });
    }
    if (res.headers.has(REFUSAL_HEADER)) res.headers.delete(REFUSAL_HEADER);
    const answer = withCors(res);
    // nginx holds an answer back until it has all of it or a buffer full, unless the answer says not to. On every one:
    // only the app knows which are streams.
    answer.headers.set("x-accel-buffering", "no");
    return answer;
  }

  return { toApp, fromBoxes };
}

/** An answer's text, of at most `max` bytes and until `signal` aborts: past either it throws, and the box sends no more. */
export async function textWithin(res: Response, max: number, signal: AbortSignal): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const stop = () => void reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > max) throw new Error(`the answer was over ${max / 1024 / 1024} MB`);
      text += decoder.decode(value, { stream: true });
    }
  } catch (e) {
    void reader.cancel(e).catch(() => {});
    throw e;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/**
 * The app's answer to a `method` call, while the sign-in or app token the call came with lasts (`altod revoke` or
 * `passwd`, from any process, or the token's expiry). Ended by now, a read gets the refusal. Any other call may have
 * taken effect, so it gets a 503 that says so, as the cloud's cutAnswer: callers send a refused one (401) again.
 * Later, the body ends in an error at the first chunk after it. `gone`: nobody reads the rest.
 */
export async function whileValid(res: Response, ended: Ended, method: string, gone?: () => void): Promise<Response> {
  const refused = ended();
  if (refused) {
    await res.body?.cancel();
    if (method === "GET" || method === "HEAD") return refused;
    return fail(503, "access-ended", "The sign-in or app token this call came with ended while it ran. It may have gone through: check before you try again.");
  }
  if (res.body === null) return res;
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(c) {
        const { done, value } = await reader.read();
        if (done) return c.close();
        if (!ended()) return c.enqueue(value);
        c.error(SIGN_IN_ENDED);
        gone?.();
        await reader.cancel(SIGN_IN_ENDED);
      },
      cancel(reason) {
        gone?.();
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, res);
}
