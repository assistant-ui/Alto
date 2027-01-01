// Live files in the Alto cloud: the wire format and the limits. Pure, so the
// cloud worker (workers/cloud/files/live/livefile.ts) and the shell share one copy.
//
// A live file has no owner and no account behind it. Its link is the
// capability: https://<dashboard>/f/<id>#k=<key>. The id names the file; the
// key, in the #fragment, never reaches a server, a log or a Referer. The cloud
// keeps only a hash of the key. Whoever has the link can open the file and
// write to it.
//
// The file is one text value in the app's own format (Markdown, JSON, ...),
// with a revision number. A write replaces it whole, whatever is there, unless
// it names the revision it was made from: behind the newest it is refused, with
// the text that is there (`over`, baseRev), so its writer can join the two. The
// cloud sends each to everyone else who has the file open, with `at`: when it
// stored that text, on its own clock, later for each write than the one before.
// Whoever has the link writes the text, so a time an app keeps inside it can be
// anything; `at` is the cloud's, the same for everyone, and nothing a writer can
// set. An app holds the times in its text to it (Canvas: apps/canvas/src/link.ts).

/** The file's public name: 8 random bytes, base64url (11 characters). */
export const FILE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
/** The link's secret: 16 random bytes, base64url (22 characters, 128 bits). */
export const FILE_KEY_RE = /^[A-Za-z0-9_-]{22}$/;

/** The WebSocket subprotocol a page offers for a live file, which the cloud answers with. */
export const FILE_PROTOCOL = "alto-file";
/** The subprotocol prefix that carries the key (browsers can't set headers on WebSockets). */
export const FILE_KEY_PROTOCOL = "alto.file-key.";
/** The header that carries the key on plain requests. */
export const FILE_KEY_HEADER = "x-alto-file-key";

// --- Limits

/** A file's text, UTF-8: 512 KB. */
export const MAX_FILE_BYTES = 512 * 1024;
/** One WebSocket message: the text plus its JSON envelope and escapes. */
const MAX_MESSAGE_BYTES = 1024 * 1024;
/** What one client IP (IPv6: per /64) may make per hour and per day, where the caller names no limits of its own: uploads of apps' secrets. */
const CREATES_PER_HOUR = 30;
const CREATES_PER_DAY = 200;
/** A file nobody opened for this long is deleted. */
export const GC_DAYS = 90;
/** None is made any more. What whoever still asks for one hears, for the person to read: an app built for it (alto.shareFile), or an Alto page from before. */
export const NO_NEW_LINKS = "Alto no longer makes links that anyone can edit. To share this file, use Share in Alto and invite people.";
export const GC_MS = GC_DAYS * 24 * 60 * 60 * 1000;
/** People with one file open at once. */
export const MAX_PEERS = 50;
/** Those that only watch it at once. */
export const MAX_WATCHERS = 50;

/**
 * The query of a connect that only watches (a file that is only shown: Library's Info, a widget on Home). It hears the
 * file and can't write, and is none of the people who have it open: not in `peers`, and it takes no place of theirs.
 */
export const WATCH = "watch";

export type FileMessage =
  /** To a new connection: the file as it is now. */
  | { t: "welcome"; rev: number; data: string; peers: number; at: number }
  /** Someone else's write. */
  | { t: "data"; rev: number; data: string; at: number }
  /** Your write landed as `rev`, at `at`. */
  | { t: "ack"; rev: number; at: number }
  /** Your write named another revision than the newest (`over`): nothing was stored, and this is what the file says. */
  | { t: "stale"; rev: number; data: string; at: number }
  /** How many have it open, without those that only watch (WATCH). */
  | { t: "peers"; peers: number }
  | { t: "error"; code: string; message: string };

/** `over`: the revision it was made from. Stored only while that is the newest; without it, whatever is there. */
type ClientMessage = { t: "put"; data: string; over?: number };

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
  const { t, data, over } = m as Record<string, unknown>;
  if (t === "put" && typeof data === "string") return { t, data, ...(typeof over === "number" && { over }) };
  return undefined;
}


/** A file's link. Without `key` it only names the file, and opens nothing. */
export function liveFileUrl(origin: string, id: string, key?: string): string {
  return `${origin}/f/${id}${key ? `#k=${key}` : ""}`;
}

// --- Creation limits: a sliding window of creation times per client (the cloud's FileQuota)

/**
 * Whether one more may be made now, given earlier creation times. Returns
 * the times to keep (the last day's, plus this one when allowed). `most`: the limits, else those above.
 */
export function allowCreate(times: number[], now: number, most = { hour: CREATES_PER_HOUR, day: CREATES_PER_DAY }): { ok: boolean; times: number[]; retryAfter?: number } {
  const day = now - 24 * 60 * 60 * 1000;
  const hour = now - 60 * 60 * 1000;
  const kept = times.filter((t) => t > day).sort((a, b) => a - b);
  const lastHour = kept.filter((t) => t > hour);
  if (lastHour.length >= most.hour) {
    return { ok: false, times: kept, retryAfter: Math.ceil((lastHour[0] - hour) / 1000) };
  }
  if (kept.length >= most.day) {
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
