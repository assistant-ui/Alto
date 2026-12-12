// A browser's sign-in renews here, in the Worker: the access token and the refresh token are host-only, HttpOnly
// cookies (aui-auth), and a request whose access token is due spends the refresh token at accounts and answers with
// new cookies. accounts rotates the refresh token on every use; a spent one that comes back after its 60-second
// grace counts as theft and ends that browser's sign-in (the token's whole chain; the person's other sign-ins stay).
// A browser can send a spent one: a request that took its cookies before a renewal answered and went out after it (a
// tab that slept), or an answer whose cookies never reached the jar (LIFE-3042: 95 s later, from a Board tab).
//
// So for an hour after it exchanged a refresh token (RENEWAL_KEEP_MS), this Worker doesn't send it to accounts again;
// after that a spent token is accounts' to judge. Each exchange is written down (the spent token's hash -> the new
// refresh token, sealed with a key only the spent token derives), and a request that brings a spent token is answered
// from it:
// - the newer token was never used (its answer was lost): the request goes on with the newer token, and the browser
//   gets it in a cookie;
// - the newer token was used too (the request is stale): the request goes on without a refresh token and leaves the
//   browser's cookies alone, so the newer ones it holds stay.
// A request whose access token is fresh renews nothing and never reads the record. Tabs renewing at once present the
// same token: accounts answers the second with the first's answer inside its grace, and both are written down alike.

import { requestOrigin } from "aui-auth";

/** Where exchanges are written down: shared by every isolate (workers/cloud/renewals.ts). */
export type RenewalStore = {
  get(id: string): Promise<string | null>;
  put(id: string, value: string): Promise<void>;
};

/** aui-auth refreshes an access token this close to expiry (REFRESH_MARGIN_MS). */
const REFRESH_MARGIN_MS = 60_000;
/** The names of the sign-in's two token cookies. */
export type TokenNames = { at: string; rt: string };

/**
 * The token cookies' names aui-auth reads and sets for a request, as aui-auth names them: `__Host-aui.<kind>` on
 * https (or any host but localhost), `aui-<client>.<kind>` on http://localhost. Only these: a cookie named like
 * them that the sign-in never set (an app's, say, at another path, which the browser sends first) is not the
 * sign-in's, and a renewal recorded under it would hand the person's next refresh token to whoever planted it.
 */
export function tokenNames(request: Request, clientId: string): TokenNames {
  const origin = new URL(requestOrigin(request));
  const host = origin.hostname.toLowerCase().replace(/\.$/, "");
  const local = host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host);
  const prefix = origin.protocol === "https:" || !local ? "__Host-aui." : `aui-${clientId.replace(/[^A-Za-z0-9-]+/g, "-")}.`;
  return { at: `${prefix}at`, rt: `${prefix}rt` };
}

const isTokenName = (name: string, names: TokenNames) => name === names.at || name === names.rt;
const REFRESH_COOKIE_SECONDS = 14 * 24 * 60 * 60;

export type Prepared = {
  /** The request to resolve the session from (its cookies may be replaced). */
  request: Request;
  /** The refresh token a renewal on `request` would spend: write down what it is exchanged for. */
  spends?: string;
  /** Cookies to send before whatever the session's answer sets. */
  setCookies: string[];
  /** A stale request: drop every token cookie its answer sets, so the browser's newer ones stay. */
  stale: boolean;
};

function cookies(header: string | null): [string, string][] {
  const out: [string, string][] = [];
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out.push([part.slice(0, i).trim(), part.slice(i + 1).trim()]);
  }
  return out;
}

/** The request's token cookies: the first of each name, as aui-auth reads them. */
function tokenCookies(header: string | null, names: TokenNames) {
  let at: { name: string; value: string } | undefined;
  let rt: { name: string; value: string } | undefined;
  for (const [name, value] of cookies(header)) {
    if (name === names.at && !at) at = { name, value };
    if (name === names.rt && !rt) rt = { name, value };
  }
  return { at, rt };
}

/** When an access token expires (read, not verified: it only decides whether a renewal is coming). */
function expiresAt(jwt: string): number | undefined {
  try {
    const payload = jwt.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const exp = (JSON.parse(atob(payload + "=".repeat((4 - (payload.length % 4)) % 4))) as { exp?: unknown }).exp;
    return typeof exp === "number" ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The request as a session is resolved from: its URL, method and headers, without its body. A renewal goes on with a
 * copy of the request that has other cookies (withCookieHeader), and a copy takes the body with it: the body has to
 * stay the request's own, for whatever forwards it after (AUI-880: a POST /api/cloud/token that waited on another
 * request's renewal reached the cloud with its body already gone).
 */
export function withoutBody(request: Request): Request {
  return new Request(request.url, { method: request.method, headers: request.headers });
}

function withCookieHeader(request: Request, header: string): Request {
  const headers = new Headers(request.headers);
  if (header) headers.set("cookie", header);
  else headers.delete("cookie");
  return new Request(request, { headers });
}

const bytes = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The record's name for a refresh token: a hash, so the record never holds the token. */
export async function renewalId(refreshToken: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", bytes(`appos-renewal-id:${refreshToken}`)));
}

async function keyFor(refreshToken: string) {
  const raw = await crypto.subtle.digest("SHA-256", bytes(`appos-renewal-key:${refreshToken}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(spent: string, next: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(spent), bytes(next));
  return JSON.stringify({ next: await renewalId(next), iv: b64(iv), box: b64(box) });
}

async function open(spent: string, record: string): Promise<{ nextId: string; next: string } | undefined> {
  try {
    const r = JSON.parse(record) as { next: string; iv: string; box: string };
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(r.iv) }, await keyFor(spent), unb64(r.box));
    return { nextId: r.next, next: new TextDecoder().decode(plain) };
  } catch {
    return undefined;
  }
}

function refreshCookie(name: string, value: string, secure: boolean) {
  return [`${name}=${value}`, "Path=/", "SameSite=Lax", `Max-Age=${REFRESH_COOKIE_SECONDS}`, "HttpOnly", ...(secure ? ["Secure"] : [])].join("; ");
}

/** The refresh token a Set-Cookie list hands the browser, if any. */
function setRefreshToken(setCookies: string[], names: TokenNames): string | undefined {
  for (const c of setCookies) {
    const [pair] = c.split(";");
    const i = pair!.indexOf("=");
    if (i > 0 && pair!.slice(0, i).trim() === names.rt) return pair!.slice(i + 1).trim() || undefined;
  }
  return undefined;
}

/**
 * Logs an error when the session's answer sets a refresh-token cookie under another name than `names.rt`: aui-auth
 * renamed its cookies and tokenNames no longer copies them (appOS#413), so renewals stop being recorded. Logged, not
 * refused, so the drift shows in production logs before the sign-outs it brings.
 */
function reportNameDrift(setCookies: string[], names: TokenNames) {
  for (const c of setCookies) {
    const pair = c.split(";")[0]!;
    const name = pair.slice(0, Math.max(pair.indexOf("="), 0)).trim();
    if (name.endsWith(".rt") && name !== names.rt) console.error("renewal-cookie-name", `aui-auth set ${name}, renewal.ts expects ${names.rt}`);
  }
}

/** Whether a Set-Cookie is one of the sign-in's token cookies. */
export function isTokenCookie(setCookie: string, names: TokenNames): boolean {
  const pair = setCookie.split(";")[0]!;
  return isTokenName(pair.slice(0, pair.indexOf("=")).trim(), names);
}

/**
 * Readies a request for aui-auth: unchanged unless it would renew with a refresh token this Worker already
 * exchanged. `now` is the clock the access token's expiry is read against.
 */
export async function prepare(request: Request, store: RenewalStore, names: TokenNames, now = Date.now()): Promise<Prepared> {
  const header = request.headers.get("cookie");
  const { at, rt } = tokenCookies(header, names);
  const plain: Prepared = { request, setCookies: [], stale: false };
  if (!rt) return plain;
  const exp = at ? expiresAt(at.value) : undefined;
  if (exp !== undefined && exp - now > REFRESH_MARGIN_MS) return plain;
  const record = await store.get(await renewalId(rt.value)).catch(() => null);
  const opened = record ? await open(rt.value, record) : undefined;
  if (!opened) return { ...plain, spends: rt.value };
  const others = cookies(header).filter(([name]) => !isTokenName(name, names));
  const rest = others.map(([n, v]) => `${n}=${v}`);
  const secure = rt.name.startsWith("__Host-");
  if (await store.get(opened.nextId).catch(() => null)) {
    // The newer token was exchanged too: this request is older than the browser's cookies.
    const keep = at && exp !== undefined && exp > now ? [`${at.name}=${at.value}`] : [];
    return { request: withCookieHeader(request, [...rest, ...keep].join("; ")), setCookies: [], stale: true };
  }
  // The answer that carried the newer token never took: go on with it, and hand it over.
  return {
    request: withCookieHeader(request, [...rest, `${rt.name}=${opened.next}`].join("; ")),
    spends: opened.next,
    setCookies: [refreshCookie(rt.name, opened.next, secure)],
    stale: false,
  };
}

/** Writes down what a renewal exchanged `spent` for, from the cookies its answer sets. */
export async function record(store: RenewalStore, spent: string | undefined, setCookies: string[], names: TokenNames): Promise<void> {
  if (!spent) return;
  const next = setRefreshToken(setCookies, names);
  if (!next || next === spent) return;
  await store.put(await renewalId(spent), await seal(spent, next));
}

/** The Set-Cookies to send: the prepared ones first, then the session's own (a later one for a name wins). */
export function answerCookies(prepared: Prepared, setCookies: string[], names: TokenNames): string[] {
  if (prepared.stale) return setCookies.filter((c) => !isTokenCookie(c, names));
  return [...prepared.setCookies, ...setCookies];
}

/** The refresh token a request would renew with now (its access token is missing or due), else undefined. */
export function renewalDue(request: Request, names: TokenNames, now = Date.now()): string | undefined {
  const { at, rt } = tokenCookies(request.headers.get("cookie"), names);
  if (!rt) return undefined;
  const exp = at ? expiresAt(at.value) : undefined;
  return exp !== undefined && exp - now > REFRESH_MARGIN_MS ? undefined : rt.value;
}

/** The token cookies a Set-Cookie list hands the browser, as `name=value` pairs. */
function setTokenPairs(setCookies: string[], names: TokenNames): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of setCookies) {
    const pair = c.split(";")[0]!;
    const i = pair.indexOf("=");
    if (i > 0 && isTokenName(pair.slice(0, i).trim(), names) && pair.slice(i + 1).trim()) out.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  return out;
}

/** Renewals under way in this isolate, by the refresh token they spend: the token cookies each answer set. */
const underway = new Map<string, Promise<string[]>>();

/**
 * Resolves a request's session (`run`, aui-auth) with renewals done once: a request that would renew with a token
 * another request in this isolate is renewing waits for it and goes on with its new cookies; one that would renew
 * with a token already exchanged is answered from the record (`prepare`); a renewal is written down (`record`).
 * Answers what `run` answered and the Set-Cookies to send.
 */
export async function renewOnce<T>(
  request: Request,
  store: RenewalStore,
  names: TokenNames,
  run: (request: Request) => Promise<T>,
  setCookiesOf: (result: T) => string[],
  now = () => Date.now(),
): Promise<{ result: T; setCookies: string[] }> {
  const due = renewalDue(request, names, now());
  const running = due ? underway.get(due) : undefined;
  if (running) {
    const set = await running.catch(() => [] as string[]);
    const fresh = setTokenPairs(set, names);
    if (fresh.size > 0) {
      const others = cookies(request.headers.get("cookie")).filter(([name]) => !isTokenName(name, names));
      const header = [...others.map(([n, v]) => `${n}=${v}`), ...[...fresh].map(([n, v]) => `${n}=${v}`)].join("; ");
      const result = await run(withCookieHeader(request, header));
      return { result, setCookies: [...set.filter((c) => isTokenCookie(c, names)), ...setCookiesOf(result)] };
    }
  }
  // The first request to renew with a token here leads; later ones (above) take its cookies.
  let finish: ((set: string[]) => void) | undefined;
  if (due && !underway.has(due)) underway.set(due, new Promise<string[]>((done) => (finish = done)));
  try {
    const prepared = await prepare(request, store, names, now());
    const result = await run(prepared.request);
    const set = setCookiesOf(result);
    reportNameDrift(set, names);
    await record(store, prepared.spends, set, names).catch((e) => console.error("renewal-record", e instanceof Error ? e.message : String(e)));
    const answer = answerCookies(prepared, set, names);
    finish?.(answer);
    return { result, setCookies: answer };
  } finally {
    if (finish) {
      finish([]);
      underway.delete(due!);
    }
  }
}
