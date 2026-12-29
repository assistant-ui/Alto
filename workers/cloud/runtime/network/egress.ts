// What app code may fetch: the Gateway (gateway.ts) asks `checkEgress` before every request a
// LiveWorker or an app server sends, and sends it only when the answer is ok.
//
// - https on 443 only, to a hostname (never an IP literal), never Alto's own hosts or a private or special-use name;
// - a host the manifest lists (`alto.network: [..]`), or any such host for `"public"` (an app that reaches URLs
//   its user picks);
// - every address the host resolves to (A and AAAA, through DNS over HTTPS) is public: no loopback, private,
//   link-local (cloud metadata at 169.254.169.254 among them), CGNAT and Tailscale (100.64/10), multicast or reserved
//   address, and no IPv6 form of one. A name that resolves to nothing is refused too.
//
// Redirects are never followed by the Gateway: each comes back to the app, whose next fetch passes here again, so a
// redirect to a private host is checked like any other request, and one to another origin keeps only KEPT_HEADERS (withoutKeys).
// The check and the fetch resolve the name separately, since a Worker can't pin the address it connects to, so a name that
// changes its answer in between (DNS rebinding) is caught only when its first answer is private; Cloudflare's network
// doesn't route to private addresses either.
// A host that can connect to the address it checked (nomOS, on Node) passes its own `lookup` and connects only to the
// addresses the verdict answers, so no second answer is ever used.

import { isPlatformHost, isPublicHost } from "../../../../packages/app-bundle/src/swbn/identity";

export type Network = "public" | readonly string[];

/** checkEgress's answer: the addresses to connect to, or the refusal the app gets (its status and message). */
export type EgressVerdict = { ok: true; addresses: string[] } | { ok: false; status: number; reason: "not-listed" | "not-https" | "platform" | "private-address" | "unresolved"; message: string };

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** The IPv4 address as 32 bits, or undefined. */
function v4(addr: string): number | undefined {
  const m = IPV4.exec(addr);
  if (!m) return undefined;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return undefined;
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}

const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8], // this network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT, Tailscale
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
];

function v4Blocked(n: number): boolean {
  return V4_BLOCKED.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((v4(base)! & mask) >>> 0);
  });
}

/** The IPv6 address as eight 16-bit groups, or undefined. Takes an embedded IPv4 tail (::ffff:10.0.0.1). */
function v6(addr: string): number[] | undefined {
  let a = addr.toLowerCase();
  if (a.startsWith("[") && a.endsWith("]")) a = a.slice(1, -1);
  if (!a.includes(":") || a.includes("%")) return undefined;
  let tail: number[] = [];
  const lastColon = a.lastIndexOf(":");
  const last = a.slice(lastColon + 1);
  if (last.includes(".")) {
    const n = v4(last);
    if (n === undefined) return undefined;
    tail = [n >>> 16, n & 0xffff];
    a = `${a.slice(0, lastColon + 1)}0:0`;
  }
  const halves = a.split("::");
  if (halves.length > 2) return undefined;
  const group = (s: string) => (s === "" ? [] : s.split(":"));
  const head = group(halves[0]!);
  const rest = halves.length === 2 ? group(halves[1]!) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return undefined;
  const words = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...rest];
  if (words.length !== 8 || words.some((w) => !/^[0-9a-f]{1,4}$/.test(w))) return undefined;
  const out = words.map((w) => parseInt(w, 16));
  if (tail.length) out.splice(6, 2, ...tail);
  return out;
}

function v6Blocked(g: number[]): boolean {
  const [a, b] = [g[0]!, g[1]!];
  const zeroTo = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zeroTo(8)) return true; // ::
  if (zeroTo(7) && g[7] === 1) return true; // ::1
  // An IPv4 address carried in IPv6: mapped (::ffff:a.b.c.d), compatible (::a.b.c.d), NAT64 (64:ff9b::a.b.c.d).
  const embedded = ((g[6]! << 16) | g[7]!) >>> 0;
  if (zeroTo(5) && (g[5] === 0xffff || g[5] === 0)) return v4Blocked(embedded);
  if (a === 0x64 && b === 0xff9b) return v4Blocked(embedded);
  if (a === 0x2002) return v4Blocked(((g[1]! << 16) | g[2]!) >>> 0); // 6to4 carries one too
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local (Tailscale's fd7a:115c:a1e0::/48 among them)
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((a & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2001 && b === 0x0db8) return true; // documentation
  if (a === 0x2001 && b === 0) return true; // Teredo
  if (a === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard-only
  return false;
}

/** True for an address that isn't on the public internet (or isn't an address at all). */
export function isPrivateAddress(addr: string): boolean {
  const n = v4(addr);
  if (n !== undefined) return v4Blocked(n);
  const g = v6(addr);
  return g === undefined || v6Blocked(g);
}

/** True for a literal IPv4 or IPv6 address (URL hostnames keep IPv6 in brackets). */
const isIpLiteral = (host: string) => v4(host) !== undefined || v6(host) !== undefined;

/**
 * Whether app code may send this request. `host` checks come first and need no network; the name is looked up only for
 * a host the rules allow (`lookup`: DNS over HTTPS unless the host passes its own), and the verdict names the addresses.
 * `isPublicHost` and `isPlatformHost` are Alto's name rules (packages/app-bundle/src/swbn/identity.ts).
 */
export async function checkEgress(url: URL, network: Network, lookup: (host: string) => Promise<string[]> = resolve): Promise<EgressVerdict> {
  const host = url.hostname;
  if (url.protocol !== "https:" || url.port !== "") return { ok: false, status: 403, reason: "not-https", message: `Alto: backends fetch https on port 443 only, not ${url.protocol}//${url.host}.` };
  if (network !== "public" && !network.includes(host)) {
    return { ok: false, status: 403, reason: "not-listed", message: `Alto: ${url.host} is not in this app's alto.network.` };
  }
  if (isIpLiteral(host) || !isPublicHost(host) || isPlatformHost(host)) {
    return { ok: false, status: 403, reason: "platform", message: `Alto: ${url.host} is an Alto or private host; backends can't fetch it.` };
  }
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch {
    return { ok: false, status: 502, reason: "unresolved", message: `Alto: couldn't look up ${host}.` };
  }
  if (addresses.length === 0) return { ok: false, status: 502, reason: "unresolved", message: `Alto: ${host} has no address.` };
  if (addresses.some(isPrivateAddress)) {
    return { ok: false, status: 403, reason: "private-address", message: `Alto: ${host} resolves to a private address; backends can't fetch it.` };
  }
  return { ok: true, addresses };
}

/**
 * What a request keeps when a redirect takes it to another origin: what describes its body, what it accepts, and which part
 * or version it asks for. Everything else stays with the origin the app called, since any header may carry a key,
 * whatever it is called. The one list: runtime.ts FETCH is filled in from it.
 */
export const KEPT_HEADERS = [
  ...["accept", "accept-encoding", "accept-language", "cache-control", "pragma", "user-agent"],
  ...["content-type", "content-length", "content-encoding", "content-language", "content-disposition", "content-md5", "content-range", "digest", "content-digest"],
  ...["range", "if-match", "if-none-match", "if-modified-since", "if-unmodified-since", "if-range"],
];
/** The origin an app's fetch() was made to, on each of its hops (runtime.ts FETCH sets it when the request has a header to lose). */
export const FIRST_ORIGIN = "x-alto-first-origin";
/**
 * An app's request to `url` as it goes out. The app's own runtime follows redirects, so its method, body, limit, abort and
 * final URL are the runtime's, and each hop passes the host (the Gateway, altod's box), which calls this. A hop back at
 * the first origin has the headers that were meant for it.
 */
export function withoutKeys(headers: Headers, url: URL): Headers {
  const first = headers.get(FIRST_ORIGIN);
  if (first === null) return headers;
  const out = new Headers(headers);
  out.delete(FIRST_ORIGIN);
  if (first !== url.origin) for (const name of [...out.keys()]) if (!KEPT_HEADERS.includes(name)) out.delete(name);
  return out;
}

/** DNS over HTTPS (RFC 8484's JSON form, as Cloudflare's resolver answers it): every A and AAAA, CNAMEs followed. Throws when it can't tell. */
async function resolve(host: string): Promise<string[]> {
  const ask = async (type: "A" | "AAAA") => {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" } });
    if (!res.ok) throw new Error(`DNS answered ${res.status}`);
    const body = (await res.json()) as { Status?: number; Answer?: { type?: number; data?: string }[] };
    // NOERROR or NXDOMAIN: anything else (SERVFAIL, REFUSED) means we can't tell.
    if (body.Status !== 0 && body.Status !== 3) throw new Error(`DNS status ${body.Status}`);
    return (body.Answer ?? []).filter((r) => r.type === (type === "A" ? 1 : 28) && typeof r.data === "string").map((r) => r.data!);
  };
  return (await Promise.all([ask("A"), ask("AAAA")])).flat();
}
