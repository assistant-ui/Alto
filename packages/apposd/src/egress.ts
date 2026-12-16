// What a box may fetch, as appOS's cloud Gateway allows it (the kit's checkEgress): https on 443 to a host the app's
// appos.network lists, every address public. apposd then connects to an address the check answered, so a name that
// changes its answer between the check and the connection (DNS rebinding) can't reach another one.
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { isIP } from "node:net";
import { checkEgress, isPrivateAddress, type Network } from "./kit.ts";

export type Lookup = (host: string) => Promise<string[]>;

export const systemLookup: Lookup = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Each request takes at most this long to answer its headers. */
const ANSWER_MS = 30_000;
/** Headers a hop owns: never passed on. */
const HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
]);

/**
 * A box's `outbound`: the request, if `network` allows it, sent to a checked address; else the refusal the cloud
 * gives (403 or 502, with its message). Redirects come back to the box as they are, so each hop is checked again.
 */
export function boxOutbound(network: Network, lookup: Lookup = systemLookup) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const verdict = await checkEgress(url, network, lookup);
    if (!verdict.ok) return new Response(verdict.message, { status: verdict.status, headers: { "content-type": "text/plain; charset=utf-8" } });
    return send(request, url, verdict.addresses[0]!);
  };
}

/**
 * A GET apposd itself sends (a shell's client document, a did:web document): https on 443 to a name, every address it
 * resolves to public (the cloud's address rule), connected to one of them. Unlike a box's fetch it may reach appOS's
 * own hosts, where the shell and appOS's apps live.
 */
export async function checkedGet(
  url: URL,
  lookup: Lookup = systemLookup,
  init: { signal?: AbortSignal | null; headers?: HeadersInit } = {},
): Promise<Response> {
  if (url.protocol !== "https:" || url.port !== "") throw new Error(`apposd fetches https on port 443 only, not ${url.protocol}//${url.host}.`);
  const name = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(name)) throw new Error(`apposd fetches names, not addresses like ${url.hostname}.`);
  const addresses = await lookup(name).catch(() => [] as string[]);
  if (addresses.length === 0) throw new Error(`couldn't look up ${name}.`);
  if (addresses.some(isPrivateAddress)) throw new Error(`${name} resolves to a private address.`);
  return send(new Request(url, { ...(init.signal ? { signal: init.signal } : {}), ...(init.headers ? { headers: init.headers } : {}) }), url, addresses[0]!);
}

async function send(request: Request, url: URL, address: string): Promise<Response> {
  const family = address.includes(":") ? 6 : 4;
  const pinned: LookupFunction = (_host, options, cb) => {
    if (options.all) (cb as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address, family }]);
    else (cb as (e: null, a: string, f: number) => void)(null, address, family);
  };
  const headers: Record<string, string> = {};
  for (const [k, v] of request.headers) if (!HOP.has(k)) headers[k] = v;
  const body = request.body === null ? undefined : Buffer.from(await request.arrayBuffer());
  // The wait for headers ends at ANSWER_MS; the body then streams for as long as the caller keeps reading it.
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(new Error(`no answer from ${url.host} in ${ANSWER_MS / 1000} s.`)), ANSWER_MS);
  const signal = AbortSignal.any([request.signal, waiting.signal]);
  return new Promise((resolve, reject) => {
    const req = httpsRequest(url, { method: request.method, headers, signal, lookup: pinned }, (res) => {
      clearTimeout(timer);
      const out: [string, string][] = [];
      for (let i = 0; i < res.rawHeaders.length; i += 2) {
        const k = res.rawHeaders[i]!;
        if (!HOP.has(k.toLowerCase())) out.push([k, res.rawHeaders[i + 1]!]);
      }
      const status = res.statusCode ?? 502;
      const empty = [101, 204, 205, 304].includes(status) || request.method === "HEAD";
      if (empty) res.resume();
      // The body streams: the box's own limit (the sandbox reads at most limits.memoryMb of it) applies as it arrives.
      resolve(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, statusText: res.statusMessage ?? "", headers: out }));
    });
    req.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.end(body);
  });
}
