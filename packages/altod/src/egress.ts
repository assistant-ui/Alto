// What a box may fetch, as Alto's cloud Gateway allows it (the kit's checkEgress): https on 443 to a host the app's
// alto.network lists, every address public. altod then connects to an address the check answered, so a name that
// changes its answer between the check and the connection (DNS rebinding) can't reach another one.
import { Resolver } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import type { LookupFunction, TcpSocketConnectOpts } from "node:net";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isIP } from "node:net";
import { createBrotliDecompress, createGunzip } from "node:zlib";
import { checkEgress, isPrivateAddress, withoutKeys, type Network } from "./kit.ts";

export type Lookup = (host: string) => Promise<string[]>;

/** A lookup takes at most this long, less than the 5 s a client document may take. */
const LOOKUP_MS = 4_000;

/**
 * Every address of a name, IPv4 first, from the machine's DNS servers. Not dns.lookup: that can't be stopped, and holds
 * one of the process's few threads for as long as the name's own server likes, so a stranger's slow names would keep
 * out everyone else's. It doesn't read /etc/hosts.
 */
export const systemLookup: Lookup = async (host) => {
  const resolver = new Resolver({ timeout: 1_000, tries: 3 });
  const timer = setTimeout(() => resolver.cancel(), LOOKUP_MS);
  try {
    // A name may have addresses of one kind only, which the other's question answers with an error.
    return (await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)])).flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  } finally {
    clearTimeout(timer);
  }
};

/** Each request takes at most this long to answer its headers. */
const ANSWER_MS = 30_000;
/**
 * Each of a site's addresses but the last gets this long to connect: Node's own 500 ms is too short for a slow site, and
 * the next address needs its turn within the 5 s a client document may take.
 */
const CONNECT_MS = 2_000;
/** Headers a hop owns: never passed on. */
export const HOP = new Set([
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
 * An app may pass the decoded body on with its headers. Unlike workerd, altod won't encode it again, so the
 * encoding, length and checksums of the compressed bytes no longer apply.
 */
const ENCODED = new Set([
  "content-encoding",
  "content-length",
  "content-digest",
  "repr-digest",
  "digest",
  "content-md5",
]);

/**
 * A box's `outbound`: the request, if `network` allows it, sent to a checked address; else the refusal the cloud
 * gives (403 or 502, with its message). Redirects come back to the box as they are, so each hop is checked again, and one
 * that left the origin the app called keeps only harmless headers (the kit's withoutKeys), as in the cloud.
 */
export function boxOutbound(network: Network, lookup: Lookup = systemLookup) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const verdict = await checkEgress(url, network, lookup);
    if (!verdict.ok) return new Response(verdict.message, { status: verdict.status, headers: { "content-type": "text/plain; charset=utf-8" } });
    return send(request, url, verdict.addresses, withoutKeys(request.headers, url));
  };
}

/**
 * A GET altod itself sends (a shell's client document, a did:web document): https on 443 to a name, every address it
 * resolves to public (the cloud's address rule), connected to one of them. Unlike a box's fetch it may reach Alto's
 * own hosts, where the shell and Alto's apps live.
 */
export async function checkedGet(
  url: URL,
  lookup: Lookup = systemLookup,
  init: { signal?: AbortSignal | null; headers?: HeadersInit } = {},
): Promise<Response> {
  if (url.protocol !== "https:" || url.port !== "") throw new Error(`altod fetches https on port 443 only, not ${url.protocol}//${url.host}.`);
  const name = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(name)) throw new Error(`altod fetches names, not addresses like ${url.hostname}.`);
  const addresses = await lookup(name).catch(() => [] as string[]);
  if (addresses.length === 0) throw new Error(`couldn't look up ${name}.`);
  if (addresses.some(isPrivateAddress)) throw new Error(`${name} resolves to a private address.`);
  const request = new Request(url, { ...(init.signal ? { signal: init.signal } : {}), ...(init.headers ? { headers: init.headers } : {}) });
  return send(request, url, addresses);
}

/** `addresses`: the checked ones. Node connects to the first that answers, as this machine may have no IPv4 or no IPv6. */
async function send(request: Request, url: URL, addresses: string[], sent = request.headers): Promise<Response> {
  const checked = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  const pinned: LookupFunction = (_host, options, cb) => {
    if (options.all) (cb as (e: null, a: { address: string; family: number }[]) => void)(null, checked);
    else (cb as (e: null, a: string, f: number) => void)(null, checked[0]!.address, checked[0]!.family);
  };
  const headers: Record<string, string> = {};
  for (const [k, v] of sent) if (!HOP.has(k)) headers[k] = v;
  const body = request.body === null ? undefined : Buffer.from(await request.arrayBuffer());
  // Node adds none to a DELETE or OPTIONS, and the server would take the body for its next request. Never the app's own word.
  delete headers["content-length"];
  if (body) headers["content-length"] = String(body.length);
  // The wait for headers ends at ANSWER_MS; the body then streams for as long as the caller keeps reading it.
  const waiting = new AbortController();
  const signal = AbortSignal.any([request.signal, waiting.signal]);
  const timer = setTimeout(() => waiting.abort(new Error(`no answer from ${url.host} in ${ANSWER_MS / 1000} s.`)), ANSWER_MS);
  return new Promise<Response>((resolve, reject) => {
    const options = {
      method: request.method,
      headers,
      signal,
      lookup: pinned,
      autoSelectFamilyAttemptTimeout: CONNECT_MS,
    } satisfies RequestOptions & Pick<TcpSocketConnectOpts, "autoSelectFamilyAttemptTimeout">;
    const req = httpsRequest(url, options, (res) => {
      const status = res.statusCode ?? 502;
      const empty = [101, 204, 205, 304].includes(status) || request.method === "HEAD";
      const encoding = res.headers["content-encoding"]?.toLowerCase();
      // A byte range can start or end in the middle of a compressed stream.
      const decoded = !empty && status !== 206 && (encoding === "gzip" || encoding === "br");
      const out: [string, string][] = [];
      for (let i = 0; i < res.rawHeaders.length; i += 2) {
        const k = res.rawHeaders[i]!;
        const name = k.toLowerCase();
        if (!HOP.has(name) && !(decoded && ENCODED.has(name))) out.push([k, res.rawHeaders[i + 1]!]);
      }
      let stream: ReadableStream<Uint8Array> | null = null;
      if (empty) res.resume();
      else if (decoded) stream = decodedBody(res, encoding, signal);
      else stream = Readable.toWeb(res) as ReadableStream<Uint8Array>;
      // A throw in this callback would end altod, and Response takes neither every status nor every reason phrase.
      try {
        resolve(new Response(stream, { status, statusText: res.statusMessage ?? "", headers: out }));
      } catch (e) {
        res.destroy();
        reject(new Error(`${url.host} answered ${status}, which can't be passed on: ${(e as Error).message}`));
      }
    });
    // Node gives a 101 that upgrades to this listener only, and without one closes the request with no error.
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      reject(new Error(`${url.host} answered 101, which can't be passed on: altod doesn't switch protocols.`));
    });
    req.on("error", (e) => {
      // With several addresses, what each one failed with is in `errors`, and the message is empty.
      const why = e instanceof AggregateError ? e.errors.map((x: Error) => x.message).join("; ") : e.message;
      reject(signal.aborted ? signal.reason : new Error(`no answer from ${url.host}: ${why}`, { cause: e }));
    });
    req.end(body);
  }).finally(() => clearTimeout(timer));
}

// The decoded bytes, as workerd delivers them. Read the decoder directly so the box gets its final error even on a
// truncated body, and let the sandbox count decoded bytes against its response limit.
function decodedBody(res: IncomingMessage, encoding: "gzip" | "br", signal: AbortSignal): ReadableStream<Uint8Array> {
  const decoder = encoding === "gzip" ? createGunzip() : createBrotliDecompress({ rejectGarbageAfterEnd: true });
  const chunks = decoder.iterator();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      void pipeline(res, decoder, { signal }).catch((error) => controller.error(error));
    },
    async pull(controller) {
      const { done, value } = await chunks.next();
      if (done) return controller.close();
      controller.enqueue(value);
    },
    cancel() {
      decoder.destroy();
    },
  });
}
