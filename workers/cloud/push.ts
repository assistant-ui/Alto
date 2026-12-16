// Web push (RFC 8030) for the notices apps send people (env.appos.notify): the Inbox (worker.ts) sends each notice of
// an app the person allowed to every device they turned notifications on for (workers/dashboard/src/lib/push.ts), and
// the shell's service worker shows it (workers/dashboard/src/sw.js). The payload is encrypted to its device (RFC 8291,
// in RFC 8188's aes128gcm), so a push service carries only ciphertext, and appOS signs for it with its VAPID key
// (RFC 8292). WebCrypto only: no library sends aes128gcm with a salt and sender keys a test can fix.
//
// APPOS_VAPID_KEY, a cloud secret, is that key: a P-256 private key as a JWK. `node scripts/vapid-key.mjs` makes one
// and says how to set it. Without it the cloud keeps notices and pushes none. A new key ends every device's
// subscription: each gets nothing until its person turns notifications on there again.
import { fromBase64, toBase64Url } from "../dashboard/src/lib/swbn/keys.ts";

/** The most plaintext one push carries: 4096 bytes, less aes128gcm's header (86), its tag (16) and its delimiter (RFC 8291 §4). */
export const PUSH_MAX_BYTES = 3993;
/** How long a push service keeps a push for a device that's offline. */
const TTL_S = 24 * 3600;
/** How long one push service gets to answer. */
const SEND_MS = 10_000;
/**
 * How long a new subscription is kept through a 404 or 410: Chrome's push service answers 410 for one made seconds
 * before, on a browser profile that had never subscribed, and takes the next push fine.
 */
const NEW_DEVICE_MS = 10 * 60_000;

/** Whether a push service's answer ends the device's subscription in the account: a 404 or 410, once it is past NEW_DEVICE_MS. */
export const pushGone = (status: number, device: Pick<PushDevice, "at">, now: number): boolean => (status === 404 || status === 410) && now - device.at > NEW_DEVICE_MS;

/** The most devices one person turns notifications on for; turning on one more ends the oldest's. */
export const MAX_DEVICES = 10;
/** The longest app name a push shows. */
const NAME_MAX = 64;

/** One device's subscription (its PushSubscription), as the account keeps it. */
export interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
  at: number;
  /** What the device is (deviceLabel); none for one turned on before labels, or whose browser it doesn't know. */
  label?: string;
}

/** A device as Settings lists it (GET /push/devices): never its endpoint or keys, which only the account sends to. */
export interface PushDeviceSummary {
  /** pushDeviceId: what DELETE /push/devices/<id> takes. */
  id: string;
  /** When it was turned on. */
  at: number;
  label?: string;
}

/** An app's notifications grant, in the account: with the app's name as the person saw it, every push's title. */
export interface PushPolicy {
  allowed: boolean;
  name?: string;
}

/** What GET /push answers the shell: the key it subscribes with (null: push isn't set up here), and each app's grant. */
export interface PushSummary {
  key: string | null;
  apps: Record<string, PushPolicy>;
}

/** A policy as the shell sends it; null forgets it; undefined for anything else. A yes names the app. */
export function parsePushPolicy(v: unknown): PushPolicy | null | undefined {
  if (v === null) return null;
  const p = v as { allowed?: unknown; name?: unknown } | undefined;
  if (typeof p?.allowed !== "boolean") return undefined;
  const name = typeof p.name === "string" ? p.name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "";
  if (p.allowed && !name) return undefined;
  return { allowed: p.allowed, ...(name ? { name } : {}) };
}

/** Each app's grant and when it was decided (on the cloud's clock), as the Inbox keeps them. */
export interface PushGrants {
  apps: Record<string, PushPolicy>;
  decided: Record<string, number>;
}

/**
 * Takes each app's decision (null: forget it, so the app is asked again) made at `at`, only where it is later than the
 * decision held: a device that was offline can't undo a newer choice made elsewhere. A grant from before decision
 * times counts as the earliest. Answers each app's decision as it stands after.
 */
export function decidePush(held: PushGrants, patch: Record<string, PushPolicy | null>, at: number): { next: PushGrants; stands: Record<string, PushPolicy | null> } {
  const apps = { ...held.apps };
  const decided = { ...held.decided };
  const stands: Record<string, PushPolicy | null> = {};
  for (const [did, p] of Object.entries(patch)) {
    if (at > (decided[did] ?? 0)) {
      if (p) apps[did] = p;
      else delete apps[did];
      decided[did] = at;
    }
    stands[did] = apps[did] ?? null;
  }
  return { next: { apps, decided }, stands };
}

/**
 * Whom a file's notice (env.appos.notify) is for: `user`, else the owner. Only the file's owner or a member: an app
 * can't reach, or push to, anyone else's Inbox through a file.
 */
export function noticeRecipient(file: { owner: string; members: Record<string, unknown> }, user: unknown, call = "notify"): string {
  const who = typeof user === "string" ? user : file.owner;
  if (who !== file.owner && !Object.hasOwn(file.members, who)) throw new Error(`${call}(): that user is not in this live file.`);
  return who;
}

/** An app's key for a notice, as notify() and removeNotification() take it: 1 to 64 printable ASCII characters. */
const NOTICE_KEY = /^[\x20-\x7e]{1,64}$/;

/**
 * A notify() notice's key in the Inbox (and its push's tag): the app's key, under the app and the file, so an app
 * replaces or removes only its own notices from that file, never another app's or appOS's own (storage-warning.ts).
 * Throws for a key that isn't 1 to 64 printable ASCII characters; undefined for none.
 */
export function appNoticeKey(app: string, file: string, key: unknown, call: string): string | undefined {
  if (key === undefined) return undefined;
  if (typeof key !== "string" || !NOTICE_KEY.test(key)) throw new Error(`${call}(): a key is 1 to 64 printable ASCII characters.`);
  return `notify ${app} ${file} ${key}`;
}

/** The push services browsers subscribe with (Chrome's, Firefox's, Edge's, Safari's): the hosts, or the domains they're under. */
const PUSH_HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com", "push.apple.com"];

/** An endpoint the cloud may post to: https, on the default port, at one of PUSH_HOSTS. Normalized, so a device is the same however it's sent. */
export function pushEndpoint(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 2048) return undefined;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
  return PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`)) ? url.href : undefined;
}

/**
 * A subscription as the shell sends it (PushSubscription.toJSON(), with its browser's userAgent for deviceLabel),
 * checked; undefined for anything else.
 */
export function parseDevice(v: unknown, at: number): PushDevice | undefined {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; userAgent?: unknown } | null;
  const endpoint = pushEndpoint(s?.endpoint);
  const p256dh = s?.keys?.p256dh;
  const auth = s?.keys?.auth;
  if (!endpoint || typeof p256dh !== "string" || typeof auth !== "string") return undefined;
  try {
    const key = fromBase64(p256dh);
    if (key.length !== 65 || key[0] !== 4 || fromBase64(auth).length !== 16) return undefined;
  } catch {
    return undefined;
  }
  const label = deviceLabel(s?.userAgent);
  return { endpoint, p256dh, auth, at, ...(label ? { label } : {}) };
}

/** The systems and browsers a device's label names, the first that matches: Android's before Linux, Edge's before Chrome. */
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Macintosh/, "Mac"],
  [/Linux/, "Linux"],
];
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Version\/[\d.]+.*Safari\//, "Safari"],
];

/**
 * A device's short label from its browser's user agent, "Chrome on Mac": made of SYSTEMS' and BROWSERS' names only, so
 * the account keeps nothing else the user agent says. Undefined when it names neither. An iPhone's Home Screen app
 * names no browser: "iPhone".
 */
export function deviceLabel(ua: unknown): string | undefined {
  if (typeof ua !== "string") return undefined;
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1];
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1];
  return browser && os ? `${browser} on ${os}` : (os ?? browser);
}

/**
 * A device's id in the account's list: its endpoint's SHA-256, as 16 base64url characters. The page names a device by
 * it without holding its endpoint, and a device's own page finds itself by the endpoint it holds.
 */
export async function pushDeviceId(endpoint: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)))).slice(0, 16);
}

/** A device as the page sees it: its id, when it was turned on, and what it is. */
export async function deviceSummary(d: PushDevice): Promise<PushDeviceSummary> {
  return { id: await pushDeviceId(d.endpoint), at: d.at, ...(d.label ? { label: d.label } : {}) };
}

const enc = new TextEncoder();
/** Base64 or base64url as bytes WebCrypto takes. */
const bytesOf = (text: string) => new Uint8Array(fromBase64(text));

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/**
 * `plaintext` encrypted to a device (RFC 8291 §3.4): one aes128gcm record, the last, with its header (RFC 8188 §2.1),
 * the body a push carries. `fixed`: a salt and sender key pair instead of new random ones, only for checking this
 * against RFC 8291's Appendix A.
 */
export async function encryptPush(
  plaintext: Uint8Array,
  device: Pick<PushDevice, "p256dh" | "auth">,
  fixed?: { salt: Uint8Array<ArrayBuffer>; keys: CryptoKeyPair },
): Promise<Uint8Array<ArrayBuffer>> {
  if (plaintext.length > PUSH_MAX_BYTES) throw new Error(`A push carries at most ${PUSH_MAX_BYTES} bytes.`);
  const uaPublic = bytesOf(device.p256dh);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const keys = fixed?.keys ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer);
  const ua = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua }, keys.privateKey, 256));
  const ikm = await hkdf(bytesOf(device.auth), ecdh, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  // The last record's delimiter (2), with no padding after it.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, cek, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, sealed);
}

export interface VapidKey {
  privateKey: CryptoKey;
  /** The public key, uncompressed, base64url: the shell subscribes with it, and every push names it. */
  publicKey: string;
}

let vapid: { secret: string; key: Promise<VapidKey> } | undefined;

/** appOS's VAPID key from APPOS_VAPID_KEY; undefined when it isn't set. Rejects when it isn't a P-256 private JWK. */
export function vapidKey(secret: string | undefined): Promise<VapidKey> | undefined {
  if (!secret) return undefined;
  if (vapid?.secret !== secret) {
    const key = (async () => {
      const jwk = JSON.parse(secret) as JsonWebKey;
      if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d || !jwk.x || !jwk.y) throw new Error("APPOS_VAPID_KEY is not a P-256 private key as a JWK (node scripts/vapid-key.mjs).");
      const privateKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: jwk.d, x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
      return { privateKey, publicKey: toBase64Url(concat(new Uint8Array([4]), fromBase64(jwk.x), fromBase64(jwk.y))) };
    })();
    vapid = { secret, key };
  }
  return vapid.key;
}

/** The Authorization header for one push service (RFC 8292 §3): a JWT for its origin, signed with appOS's key. */
async function vapidAuthorization(endpoint: string, key: VapidKey, contact: string, now: number): Promise<string> {
  const part = (o: unknown) => toBase64Url(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`;
  // WebCrypto's ECDSA signature is r and s as they stand, which is what ES256 takes.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, enc.encode(unsigned)));
  return `vapid t=${unsigned}.${toBase64Url(sig)}, k=${key.publicKey}`;
}

/** The request one push is: to an allowlisted endpoint only, never following a redirect. Throws for any other endpoint. */
export async function pushRequest(device: PushDevice, plaintext: Uint8Array, key: VapidKey, contact: string, now = Date.now()): Promise<Request> {
  const endpoint = pushEndpoint(device.endpoint);
  if (!endpoint) throw new Error("not a push service");
  return new Request(endpoint, {
    method: "POST",
    headers: {
      TTL: String(TTL_S),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      Authorization: await vapidAuthorization(endpoint, key, contact, now),
    },
    body: await encryptPush(plaintext, device),
    redirect: "manual",
  });
}

/**
 * Sends one push; answers the push service's status (pushGone reads it). `contact` is the VAPID subject, the push
 * service's way to reach appOS: the shell's origin.
 */
export async function sendPush(device: PushDevice, plaintext: Uint8Array, key: VapidKey, contact: string): Promise<{ status: number }> {
  const res = await fetch(await pushRequest(device, plaintext, key, contact), { signal: AbortSignal.timeout(SEND_MS) });
  await res.body?.cancel();
  return { status: res.status };
}

/** A notice as a push carries it: what the shell's service worker reads (workers/dashboard/src/sw.js). */
export interface PushPayload {
  /** The app's name, as the person allowed it: the notification's title, so no app shows as appOS or another app. */
  name: string;
  title: string;
  body?: string;
  /** The notice's Inbox key, as the notification's tag: a newer one replaces it, and the shell closes it once its notice is removed. */
  key?: string;
  /** Where a tap opens it, in the shell. */
  path?: string;
  at: number;
}

/**
 * A notice's push, as bytes, at most PUSH_MAX_BYTES: its body cut to fit (with an ellipsis), since a notice's body
 * may run to 1000 characters; the Inbox keeps the whole notice.
 */
export function pushPayload(n: { title: string; body?: string; key?: string; path?: string; at: number }, name: string): Uint8Array {
  const base: PushPayload = { name, title: n.title, ...(n.key !== undefined ? { key: n.key } : {}), ...(n.path !== undefined ? { path: n.path } : {}), at: n.at };
  const bytes = (body: string | undefined) => enc.encode(JSON.stringify(body ? { ...base, body } : base));
  const whole = bytes(n.body);
  if (whole.length <= PUSH_MAX_BYTES) return whole;
  // The most of the body that fits, by code points so no character is split.
  const chars = [...(n.body ?? "")];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (bytes(chars.slice(0, mid).join("") + "…").length <= PUSH_MAX_BYTES) lo = mid;
    else hi = mid - 1;
  }
  const out = bytes(lo ? chars.slice(0, lo).join("").trimEnd() + "…" : undefined);
  if (out.length > PUSH_MAX_BYTES) throw new Error("A notice's push is over its size even with no body.");
  return out;
}
