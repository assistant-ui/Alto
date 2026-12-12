// Live files in the appOS cloud: the wire format and the limits. Pure, so the
// cloud worker (cloud/livefile.ts), the shell and the tests share one copy.
//
// A live file has no owner and no account behind it. Its link is the
// capability: https://<dashboard>/f/<id>#k=<key>. The id names the file; the
// key, in the #fragment, never reaches a server, a log or a Referer. The cloud
// keeps only a hash of the key. Whoever has the link can open the file and
// write to it.
//
// The file is one text value in the app's own format (Markdown, JSON, ...),
// with a revision number. Writes replace it whole and the last one wins; the
// cloud sends each to everyone else who has the file open.

/** The file's public name: 8 random bytes, base64url (11 characters). */
export const FILE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
/** The link's secret: 16 random bytes, base64url (22 characters, 128 bits). */
export const FILE_KEY_RE = /^[A-Za-z0-9_-]{22}$/;
export const FILE_ID_BYTES = 8;
export const FILE_KEY_BYTES = 16;

/** The WebSocket subprotocol a live file answers with. */
export const FILE_PROTOCOL = "appos-file";
/** The subprotocol prefix that carries the key (browsers can't set headers on WebSockets). */
export const FILE_KEY_PROTOCOL = "appos.file-key.";
/** The header that carries the key on plain requests. */
export const FILE_KEY_HEADER = "x-appos-file-key";

// --- Limits (docs/backend.md, "Live files")

/** A file's text, UTF-8: 512 KB. */
export const MAX_FILE_BYTES = 512 * 1024;
/** One WebSocket message: the text plus its JSON envelope and escapes. */
export const MAX_MESSAGE_BYTES = 1024 * 1024;
/** New files per client IP (IPv6: per /64), per hour and per day. */
export const CREATES_PER_HOUR = 30;
export const CREATES_PER_DAY = 200;
/** A file nobody opened for this long is deleted. */
export const GC_DAYS = 90;
export const GC_MS = GC_DAYS * 24 * 60 * 60 * 1000;
/** People with one file open at once. */
export const MAX_PEERS = 50;

export type FileMessage =
  /** To a new connection: the file as it is now. */
  | { t: "welcome"; rev: number; data: string; peers: number }
  /** Someone else's write. */
  | { t: "data"; rev: number; data: string }
  /** Your write landed as `rev`. */
  | { t: "ack"; rev: number }
  /** How many have it open. */
  | { t: "peers"; peers: number }
  | { t: "error"; code: string; message: string };

export type ClientMessage = { t: "put"; data: string };

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

export function parseClientMessage(raw: string): ClientMessage | undefined {
  if (raw.length > MAX_MESSAGE_BYTES) return undefined;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!m || typeof m !== "object") return undefined;
  const { t, data } = m as Record<string, unknown>;
  if (t === "put" && typeof data === "string") return { t, data };
  return undefined;
}

export function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const randomToken = (n: number) => base64url(crypto.getRandomValues(new Uint8Array(n)));

export async function hashKey(key: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));
}

/** Constant-time string comparison (both are hashes of the same length). */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The key a WebSocket request offers in its subprotocols. */
export function keyFromProtocols(header: string | null): string | undefined {
  for (const p of (header ?? "").split(",").map((s) => s.trim())) {
    if (p.startsWith(FILE_KEY_PROTOCOL)) return p.slice(FILE_KEY_PROTOCOL.length);
  }
  return undefined;
}

export function liveFileUrl(origin: string, id: string, key: string): string {
  return `${origin}/f/${id}#k=${key}`;
}

// --- Creation limits: a sliding window of creation times per client

/**
 * Whether one more file may be made now, given earlier creation times. Returns
 * the times to keep (the last day's, plus this one when allowed).
 */
export function allowCreate(times: number[], now: number): { ok: boolean; times: number[]; retryAfter?: number } {
  const day = now - 24 * 60 * 60 * 1000;
  const hour = now - 60 * 60 * 1000;
  const kept = times.filter((t) => t > day).sort((a, b) => a - b);
  const lastHour = kept.filter((t) => t > hour);
  if (lastHour.length >= CREATES_PER_HOUR) {
    return { ok: false, times: kept, retryAfter: Math.ceil((lastHour[0] - hour) / 1000) };
  }
  if (kept.length >= CREATES_PER_DAY) {
    return { ok: false, times: kept, retryAfter: Math.ceil((kept[0] - day) / 1000) };
  }
  return { ok: true, times: [...kept, now] };
}

/** The rate-limit bucket for a client IP: IPv4 as is, IPv6 by its /64. */
export function ipBucket(ip: string): string {
  const v = ip.trim().toLowerCase();
  if (!v.includes(":")) return v || "unknown";
  // Expand "::" so the first four groups are the /64.
  const [head, tail = ""] = v.split("::");
  const h = head ? head.split(":") : [];
  const t = v.includes("::") ? (tail ? tail.split(":") : []) : [];
  const groups = v.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

// --- Garbage collection

/** What a file's alarm does: delete it, or check again at `at`. */
export function gcDecision(openedAt: number, now: number, connected: number): { delete: true } | { delete: false; at: number } {
  if (connected > 0) return { delete: false, at: now + GC_MS };
  if (now - openedAt >= GC_MS) return { delete: true };
  return { delete: false, at: openedAt + GC_MS };
}
