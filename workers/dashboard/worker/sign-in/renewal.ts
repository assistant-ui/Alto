// A browser's sign-in renews here, in the Worker: the access token and the refresh token are host-only, HttpOnly
// cookies (aui-auth), and a request whose access token is due or doesn't verify spends the refresh token at accounts
// and answers with new cookies. accounts rotates the refresh token on every use; a spent one that comes back after its 60-second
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
// A request whose access token is fresh (not due, and it verifies) renews nothing and never reads the record. Tabs renewing at once present the
// same token: accounts answers the second with the first's answer inside its grace, and both are written down alike.

import { REFRESH_MARGIN_MS, type TokenCookieNames } from "aui-auth";
import { cookiePairs } from "../../../cloud/identity/auth/cookies";
import { sha256, sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";

/** Where exchanges are written down: shared by every isolate (workers/cloud/integrations/renewals.ts). */
export type RenewalStore = {
  get(id: string): Promise<string | null>;
  put(id: string, value: string): Promise<void>;
};

/**
 * The names of the sign-in's two token cookies for a request (aui-auth's tokenCookieNames). Only these: a cookie named
 * like them that the sign-in never set (an app's, say, at another path, which the browser sends first) is not the
 * sign-in's, and a renewal recorded under it would hand the person's next refresh token to whoever planted it.
 */
export type TokenNames = TokenCookieNames;

const isTokenName = (name: string, names: TokenNames) => name === names.accessToken || name === names.refreshToken;
const REFRESH_COOKIE_SECONDS = 14 * 24 * 60 * 60;

type Prepared = {
  /** The request to resolve the session from (its cookies may be replaced). */
  request: Request;
  /** The refresh token a renewal on `request` would spend: write down what it is exchanged for. */
  spends?: string;
  /** Cookies to send before whatever the session's answer sets. */
  setCookies: string[];
  /** A stale request: drop every token cookie its answer sets, so the browser's newer ones stay. */
  stale: boolean;
};

/** The request with only the cookies `cookiePairs` reads (the same header when nothing is left out), for aui-auth to read. */
function withPlainCookies(request: Request): Request {
  const header = request.headers.get("cookie");
  if (header === null) return request;
  const kept = cookiePairs(header);
  if (kept.length === header.split(";").filter((p) => p.indexOf("=") > 0).length) return request;
  return withCookieHeader(request, kept.map(([n, v]) => `${n}=${v}`).join("; "));
}

/** The request's token cookies: the first of each name, as aui-auth reads them. */
function tokenCookies(header: string | null, names: TokenNames) {
  let at: { name: string; value: string } | undefined;
  let rt: { name: string; value: string } | undefined;
  for (const [name, value] of cookiePairs(header)) {
    if (name === names.accessToken && !at) at = { name, value };
    if (name === names.refreshToken && !rt) rt = { name, value };
  }
  return { at, rt };
}

/** A token's claims, read unverified. */
function claimsOf(jwt: string): { exp?: unknown; email_verified?: unknown } {
  try {
    const payload = jwt.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload + "=".repeat((4 - (payload.length % 4)) % 4)));
  } catch {
    return {};
  }
}

/** When an access token says it expires: by itself it never makes a token fresh (fresh() verifies it too). */
function expiresAt(jwt: string): number | undefined {
  const { exp } = claimsOf(jwt);
  return typeof exp === "number" ? exp * 1000 : undefined;
}

/** Whether an access token says its person's address is confirmed: for a token the caller knows was verified. */
export const emailVerifiedIn = (jwt: string): boolean => claimsOf(jwt).email_verified === true;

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
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The record's name for a refresh token: a hash, so the record never holds the token. */
async function renewalId(refreshToken: string): Promise<string> {
  return sha256Hex(bytes(`appos-renewal-id:${refreshToken}`));
}

async function keyFor(refreshToken: string) {
  const raw = await sha256(bytes(`appos-renewal-key:${refreshToken}`));
  return crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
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
    if (i > 0 && pair!.slice(0, i).trim() === names.refreshToken) return pair!.slice(i + 1).trim() || undefined;
  }
  return undefined;
}

/** Whether a Set-Cookie is one of the sign-in's token cookies. */
function isTokenCookie(setCookie: string, names: TokenNames): boolean {
  const pair = setCookie.split(";")[0]!;
  return isTokenName(pair.slice(0, pair.indexOf("=")).trim(), names);
}

/** Whether a Set-Cookie list takes a sign-in's token cookie away: accounts refused it, or it was nothing's. */
export function dropsToken(setCookies: string[], names: TokenNames): boolean {
  return setCookies.some((c) => isTokenCookie(c, names) && /^[^=]*=\s*(;|$)/.test(c));
}

/** Whether an access token verifies (aui-auth's verifier): its signature, issuer and audience. */
export type Verify = (accessToken: string) => Promise<boolean>;

/**
 * Whether a request's access token is fresh: not due by its expiry, and it verifies. aui-auth renews whenever it
 * doesn't verify, whatever `exp` says (a key accounts no longer lists, another audience), so an unverified expiry
 * would let a renewal spend the refresh token unrecorded.
 */
async function fresh(at: { value: string } | undefined, verify: Verify, now: number): Promise<boolean> {
  const exp = at ? expiresAt(at.value) : undefined;
  if (exp === undefined || exp - now <= REFRESH_MARGIN_MS) return false;
  return verify(at!.value).catch(() => false);
}

/**
 * Readies a request for aui-auth: unchanged unless it would renew (`due`: renewalDue's answer, decided once per
 * request) with a refresh token this Worker already exchanged.
 */
async function prepare(request: Request, store: RenewalStore, names: TokenNames, due: string | undefined): Promise<Prepared> {
  const now = Date.now();
  const header = request.headers.get("cookie");
  const { at, rt } = tokenCookies(header, names);
  const plain: Prepared = { request, setCookies: [], stale: false };
  if (!rt || !due) return plain;
  const exp = at ? expiresAt(at.value) : undefined;
  const record = await store.get(await renewalId(rt.value)).catch(() => null);
  const opened = record ? await open(rt.value, record) : undefined;
  if (!opened) return { ...plain, spends: rt.value };
  const others = cookiePairs(header).filter(([name]) => !isTokenName(name, names));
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
async function record(store: RenewalStore, spent: string | undefined, setCookies: string[], names: TokenNames): Promise<void> {
  if (!spent) return;
  const next = setRefreshToken(setCookies, names);
  if (!next || next === spent) return;
  await store.put(await renewalId(spent), await seal(spent, next));
}

/** The Set-Cookies to send: the prepared ones first, then the session's own (a later one for a name wins). */
function answerCookies(prepared: Prepared, setCookies: string[], names: TokenNames): string[] {
  if (prepared.stale) return setCookies.filter((c) => !isTokenCookie(c, names));
  return [...prepared.setCookies, ...setCookies];
}

/**
 * The mark of a sign-in the page may renew early (renewEarly): a hash of its refresh token, set with each token that a
 * renewal without a device's proof gave. A sign-in bound to a device (DBSC) is renewed by the browser itself, with that
 * proof; asked for without it, accounts refuses, and a sign-in is bound right after it began or never. So the first
 * such renewal of a sign-in shows that it isn't bound, and its next ones may come early.
 */
const markOf = (refreshToken: string) => sha256Hex(bytes(`alto-early:${refreshToken}`));
const markName = (names: TokenNames) => (names.refreshToken.startsWith("__Host-") ? "__Host-alto.early" : "alto.early");

/** The mark for the refresh token a request's own renewal gave (renewOnce's `own`), as a Set-Cookie; none when it gave none. One taken from another request may be from a renewal with a device's proof. */
export async function earlyMark(own: string[], names: TokenNames): Promise<string[]> {
  const next = setRefreshToken(own, names);
  if (!next) return [];
  const name = markName(names);
  return [[`${name}=${await markOf(next)}`, "Path=/", "SameSite=Lax", `Max-Age=${REFRESH_COOKIE_SECONDS}`, "HttpOnly", ...(name.startsWith("__Host-") ? ["Secure"] : [])].join("; ")];
}

/** How long before its access token ends a marked sign-in may be renewed early: later than that, and until REFRESH_MARGIN_MS. */
const EARLY_MS = 150_000;

/** How long the request's access token is good for still (0: none that verifies), and whether now is the time to renew it early. */
export async function earlyDue(request: Request, names: TokenNames, verify: Verify): Promise<{ left: number; due: boolean }> {
  const header = request.headers.get("cookie");
  const { at, rt } = tokenCookies(header, names);
  const left = at && (await verify(at.value).catch(() => false)) ? Math.max(0, (expiresAt(at.value) ?? 0) - Date.now()) : 0;
  const mark = cookiePairs(header).find(([name]) => name === markName(names))?.[1];
  return { left, due: left > REFRESH_MARGIN_MS && left <= EARLY_MS && !!rt && mark === (await markOf(rt.value)) };
}

/** The request without its access token, which has aui-auth renew. */
function withoutAccess(request: Request, names: TokenNames): Request {
  return withCookieHeader(request, cookiePairs(request.headers.get("cookie")).filter(([name]) => name !== names.accessToken).map(([n, v]) => `${n}=${v}`).join("; "));
}

/** The refresh token a request would renew with now (its access token is missing, due or doesn't verify), else undefined. */
async function renewalDue(request: Request, names: TokenNames, verify: Verify): Promise<string | undefined> {
  const now = Date.now();
  const { at, rt } = tokenCookies(request.headers.get("cookie"), names);
  if (!rt) return undefined;
  return (await fresh(at, verify, now)) ? undefined : rt.value;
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

/** Renewals under way in this isolate, by the refresh token they spend: since when, and the token cookies each answer set. */
const underway = new Map<string, { at: number; set: Promise<string[]> }>();
/**
 * Longer than any renewal and its record's write take. One whose request was cut off never ends, and its cookies are spent
 * by the browser's next renewal: past this it is nobody's answer.
 */
const UNDERWAY_MS = 30_000;

function underwayNow(refreshToken: string): Promise<string[]> | undefined {
  const held = underway.get(refreshToken);
  return held && Date.now() - held.at < UNDERWAY_MS ? held.set : undefined;
}

/**
 * Resolves a request's session (`run`, aui-auth) with renewals done once: a request that would renew with a token
 * another request in this isolate is renewing waits for it and goes on with its new cookies; one that would renew
 * with a token already exchanged is answered from the record (`prepare`); a renewal is written down (`record`).
 * The record is written while the answer is on its way: `waitUntil`, the request's own, keeps it alive for that. Until it
 * is there, this isolate answers the spent token from `underway`, and accounts answers it elsewhere with the same new one
 * (its 60-second grace).
 * `early`: renews though the access token is good still (earlyDue said so); all the rest is the same.
 * Answers what `run` answered, the Set-Cookies to send, `own`: those of them this request's own run set, not taken from
 * another's renewal or from the record, and `stale`: the request is older than the browser's cookies.
 */
export async function renewOnce<T>(
  request: Request,
  store: RenewalStore,
  names: TokenNames,
  verify: Verify,
  run: (request: Request) => Promise<T>,
  setCookiesOf: (result: T) => string[],
  waitUntil: (promise: Promise<unknown>) => void,
  early = false,
): Promise<{ result: T; setCookies: string[]; own: string[]; stale: boolean }> {
  // Whatever reads the cookies from here on (this file, aui-auth) reads the same ones, none a planted __Host- look-alike.
  request = withPlainCookies(request);
  const due = early ? tokenCookies(request.headers.get("cookie"), names).rt?.value : await renewalDue(request, names, verify);
  const running = due ? underwayNow(due) : undefined;
  if (running) {
    const set = await running.catch(() => [] as string[]);
    const fresh = setTokenPairs(set, names);
    if (fresh.size > 0) {
      const others = cookiePairs(request.headers.get("cookie")).filter(([name]) => !isTokenName(name, names));
      const header = [...others.map(([n, v]) => `${n}=${v}`), ...[...fresh].map(([n, v]) => `${n}=${v}`)].join("; ");
      const result = await run(withCookieHeader(request, header));
      return { result, setCookies: [...set.filter((c) => isTokenCookie(c, names)), ...setCookiesOf(result)], own: [], stale: false };
    }
  }
  // The first request to renew with a token here leads; later ones (above) take its cookies.
  let finish!: (set: string[]) => void;
  const mine = { at: Date.now(), set: new Promise<string[]>((done) => (finish = done)) };
  const leads = !!due && !underwayNow(due);
  if (leads) underway.set(due, mine);
  let written: Promise<void> | undefined;
  try {
    const prepared = await prepare(request, store, names, due);
    // A stale one never renews: the browser has newer cookies already.
    const result = await run(early && !prepared.stale ? withoutAccess(prepared.request, names) : prepared.request);
    const set = setCookiesOf(result);
    written = record(store, prepared.spends, set, names).catch((e) => console.error("renewal-record", e instanceof Error ? e.message : String(e)));
    waitUntil(written);
    const answer = answerCookies(prepared, set, names);
    finish(answer);
    return { result, setCookies: answer, own: prepared.stale ? [] : set, stale: prepared.stale };
  } finally {
    if (leads) {
      finish([]);
      const over = () => {
        if (underway.get(due) === mine) underway.delete(due);
      };
      if (written) void written.then(over);
      else over();
    }
  }
}
