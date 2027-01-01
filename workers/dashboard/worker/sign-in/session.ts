import { addressHeader } from "../../store";
import { cookieOf, cookiePairs } from "../../../cloud/identity/auth/cookies";
import { createAuth, resolveEnvironment, tokenCookieNames, type AuiJson } from "aui-auth";
import aui from "../aui.json";
import { membersOnly, refusal } from "../../members-only";
import { END_SIGN_IN, SIGNED_IN_COOKIE } from "../../../../packages/protocol/src/cloud-headers";
import { earlyDue, earlyMark, emailVerifiedIn, dropsToken, renewOnce, withoutBody, type RenewalStore, type TokenNames } from "./renewal";
import { signInUnread, signInUnsure } from "./sign-in-state";
import { withKeptKeys } from "../../../cloud/identity/auth/accounts-keys";
import { endBrokerCookie } from "../dbat/dbat";
import { guestIn, namingGuest } from "../../guest";
import { discordRefusal } from "./discord-gate";
import type { Env, Ctx } from "../env";
import { clientOriginOf } from "../origins";
import { isPageLoad } from "../request";
import { unread } from "../answers";
import { passed, passedCookie } from "./passed";

/** Production signs in only once the origin can be proven (the OIDC binding); a local dev worker (AUI_ENV=dev) needs none. */
export function signInReady(env: Env) {
  return Boolean(env.ACCOUNTS_OIDC) || env.AUI_ENV === "dev";
}

/** Runs a call a sign-in waits for (accounts, this origin's proof, the renewal record) and logs which one it was and how long it took: no address, person or token. */
async function timed<T>(step: string, run: () => Promise<T>): Promise<T> {
  const at = Date.now();
  try {
    return await run();
  } finally {
    console.log(JSON.stringify({ src: "alto", event: "sign-in-step", step, ms: Date.now() - at }));
  }
}

type Auth = { auth: ReturnType<typeof createAuth>; issuer: string; clientId: string };
/** Each origin client's sign-in, made once per isolate. */
const auths = new Map<string, Auth>();
function signInOf(env: Env, request: Request): Auth {
  const origin = clientOriginOf(request);
  let a = auths.get(origin);
  if (!a) {
    const where = resolveEnvironment({ ...(aui as AuiJson), origin }, {
      AUI_ENV: env.AUI_ENV,
      AUI_ISSUER: env.AUI_ISSUER,
    });
    const proof = env.ACCOUNTS_OIDC;
    a = {
      issuer: where.issuer,
      clientId: where.clientId,
      auth: createAuth({
        ...where,
        oidcToken: proof && { getToken: () => timed("proof", () => proof.getToken()) },
        fetch: withKeptKeys(env.ACCOUNTS_KEYS, where.issuer, (input, init) => timed(new URL(input instanceof Request ? input.url : input).pathname.split("/").at(-1)!, () => fetch(input, init))),
        errorPath: "/",
        afterLogoutPath: "/",
      }),
    };
    auths.set(origin, a);
  }
  return a;
}
const authFor = (env: Env, request: Request) => signInOf(env, request).auth;

/** Whether an access token verifies for this sign-in (a renewal trusts its expiry only then). */
const verifyFor = (env: Env, request: Request) => async (token: string) => (await authFor(env, request).verifier.verify(token)) !== null;

/** The accounts issuer, once sign-in is set up (the CSP lets Sign out's form go there). */
export function issuerOf(env: Env, request: Request): string | undefined {
  if (!signInReady(env)) return undefined;
  try {
    return signInOf(env, request).issuer;
  } catch {
    return undefined;
  }
}

/**
 * The request's session. The auth library shares one in-flight load of the issuer's keys between requests, and
 * a request that ends (its client went away) while it loads leaves the others waiting on a promise that never
 * settles. waitUntil keeps this request alive until its part is done, so a load it started always finishes.
 */
export function sessionOf(request: Request, env: Env, ctx: Ctx) {
  const resolving = renewOnce(withoutBody(request), renewals(env), names(request, env), verifyFor(env, request), (r) => authFor(env, request).resolve(r), (r) => r.setCookies, (p) => ctx.waitUntil(p)).then(async ({ result, setCookies, own, stale }) => ({
    ...result,
    // Only a browser's sign-in names a web session: a CLI's device login token, put in the cookie, signs nobody in.
    session: result.session?.principal.sessionId ? result.session : null,
    /** Resolved to someone with no web session: definitely no sign-in here, not one that couldn't be renewed. */
    resolvedWithoutWebSession: !!result.session && !result.session.principal.sessionId,
    /** Who is signed in couldn't be read just now: answered with unread(), never as signed out. */
    unread: signInUnread({ signedIn: !!result.session, stale, dropped: result.refused || dropsToken(setCookies, names(request, env)), hasTokenCookie: hasTokenCookie(request, names(request, env)) }),
    setCookies: [...setCookies, ...(await earlyMark(own, names(request, env)))],
  }));
  ctx.waitUntil(resolving.catch(() => {}));
  return resolving;
}

/**
 * The request's sign-in and what refuses it: what a page, the check it asks for (arrived) and DBAT go by, so a new gate is
 * added here, for all three. `refusal`: the answer in its place, for someone signed in: `members` (Members only), else an
 * address that isn't confirmed or the Discord. Nobody signed in is refused nothing here. `unsure`: nobody, but not for
 * certain (accounts unreachable): no sign-out.
 */
export async function gatedSession(request: Request, env: Env, ctx: Ctx) {
  // Before the Worker has its key (a new Worker's first deploy), nobody is signed in.
  if (!signInReady(env)) return { session: null, setCookies: [], unread: false, unsure: false, members: null, refusal: null };
  const { session, setCookies, refused, resolvedWithoutWebSession, unread } = await sessionOf(request, env, ctx);
  const members = membersOnly(env) && session ? refusal(request, session, env.STORE_EXTRA_MEMBERS, isPageLoad(request)) : null;
  const gate = members ? null : await discordRefusal(request, session, env, env.CLOUD, isPageLoad(request));
  const unsure = signInUnsure({ session, refused, resolvedWithoutWebSession, hasTokenCookie: hasTokenCookie(request, names(request, env)) });
  return { session, setCookies, unread, unsure, members, refusal: members ?? gate };
}

/** The sign-in's token cookies for this request: only these are renewed (the dashboard Worker's renewal). */
export function names(request: Request, env: Env): TokenNames {
  return tokenCookieNames(request, signInOf(env, request).clientId);
}

/** Where sign-in renewals are written down (the dashboard Worker's renewal): the cloud's record, else nowhere. */
function renewals(env: Env): RenewalStore {
  const cloud = env.CLOUD;
  return {
    get: async (id) => (cloud ? timed("record-read", () => cloud.renewalGet(id)) : null),
    put: async (id, value) => {
      if (cloud) await timed("record-write", () => cloud.renewalPut(id, value));
    },
  };
}

/**
 * An open page's ask to renew its sign-in before anything waits for that (src/account/early-renewal.ts). Answers how long
 * the sign-in's access token is good for (`left`, ms), renewed now if it is time and may be (earlyDue).
 * It only ever lengthens what accounts still grants: refused (signed out elsewhere, ended) or unanswered, the browser's
 * cookies stay as they are, and the sign-in ends when it would have without this, by the next request that is due.
 */
export async function renewEarly(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const answer = (left: number, status = 200) => Response.json({ left }, { status, headers: { "Cache-Control": "no-store" } });
  if (request.headers.get("origin") !== new URL(request.url).origin) return answer(0, 403);
  const n = names(request, env);
  const { left, due } = await earlyDue(request, n, verifyFor(env, request));
  if (!due) return answer(left);
  const renewing = renewOnce(withoutBody(request), renewals(env), n, verifyFor(env, request), (r) => authFor(env, request).resolve(r), (r) => r.setCookies, (p) => ctx.waitUntil(p), true);
  ctx.waitUntil(renewing.catch(() => {}));
  const { result, setCookies, own, stale } = await renewing;
  if (!result.session || stale) return answer(left);
  const out = answer(result.session.expiresAt - Date.now());
  for (const c of [...setCookies, ...(await earlyMark(own, n))]) out.headers.append("Set-Cookie", c);
  return out;
}

/** Whether aui-auth's answer to /api/auth/session says nobody is signed in only because it couldn't be read. */
async function sessionUnread(request: Request, env: Env, res: Response, setCookies: string[], stale: boolean): Promise<boolean> {
  if (new URL(request.url).pathname !== "/api/auth/session" || !res.ok) return false;
  const { user } = (await res.clone().json()) as { user: unknown };
  const n = names(request, env);
  return signInUnread({ signedIn: !!user, stale, dropped: dropsToken(setCookies, n), hasTokenCookie: hasTokenCookie(request, n) });
}

/**
 * aui-auth's answer to /api/auth/session, with whether accounts has confirmed the person's address (`user.emailConfirmed`):
 * for Alto Desktop, whose dialog before a Mac is added names an address only when it is (harness-sdk; nothing here reads it).
 * The address alone counts, not that accounts vouches for its staff. From the access token the answer was made of, the renewed one if there is one.
 */
async function withConfirmed(request: Request, env: Env, res: Response, setCookies: string[]): Promise<Response> {
  if (new URL(request.url).pathname !== "/api/auth/session" || !res.ok) return res;
  const said = (await res.clone().json()) as { user?: object | null };
  if (!said.user) return res;
  const name = names(request, env).accessToken;
  const token = setCookies.find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1).split(";")[0] ?? cookieOf(request.headers.get("cookie"), name);
  const emailConfirmed = !!token && emailVerifiedIn(token);
  const headers = new Headers(res.headers);
  headers.delete("Content-Length");
  return Response.json({ ...said, user: { ...said.user, emailConfirmed } }, { status: res.status, headers });
}

/** aui-auth's own routes (/api/auth/*), with renewals handled as for every other request. */
export async function authRoute(asked: Request, env: Env, ctx: Ctx): Promise<Response | null> {
  // The page's own sign-out: a logout in all, but for its answer.
  const ends = new URL(asked.url).pathname === END_SIGN_IN;
  const request = ends ? new Request(new URL("/api/auth/logout", asked.url), asked) : asked;
  const handling = renewOnce(request, renewals(env), names(request, env), verifyFor(env, request), (r) => authFor(env, request).handle(r), (res) => res?.headers.getSetCookie() ?? [], (p) => ctx.waitUntil(p));
  ctx.waitUntil(handling.catch(() => {}));
  const { result, setCookies, own, stale } = await handling;
  if (!result) return null;
  const said = (await sessionUnread(request, env, result, setCookies, stale)) ? unread() : await withConfirmed(request, env, result, setCookies);
  const { pathname } = new URL(request.url);
  const res = pathname === "/api/auth/session" ? namingGuest(request, said) : said;
  // Not for a new sign-in, which may still be bound to its device, nor for a renewal with a device's proof.
  if (pathname === "/api/auth/session") setCookies.push(...(await earlyMark(own, names(request, env))));
  // Starting to sign in counts as opening the drafts made without an account: they are there when the person is back.
  const guest = pathname === "/api/auth/login" ? guestIn(request) : undefined;
  if (guest) ctx.waitUntil(Promise.resolve(env.CLOUD?.guestSeen?.(guest)).catch(() => {}));
  // Signed out (aui-auth answered its redirect): the broker cookie's sign-in ends too, its refresh cookies with it.
  if (env.CLOUD && request.method === "POST" && new URL(request.url).pathname === "/api/auth/logout" && res.status === 303) {
    const token = cookieOf(request.headers.get("cookie"), names(request, env).accessToken);
    if (token) await env.CLOUD.dbatSignOut?.(token).catch(() => {});
    setCookies.push(...(await endBrokerCookie(request, env.CLOUD)));
  }
  // Another sign-in, or none: the next page is looked at whole. One that has ended takes the broker's with it: the page didn't wait to do that.
  if (passed(request)) {
    const ended = dropsToken(setCookies, names(request, env)) || !hasTokenCookie(request, names(request, env));
    if (ended && env.CLOUD && pathname === "/api/auth/session") setCookies.push(...(await endBrokerCookie(request, env.CLOUD)));
    if (ended || pathname === "/api/auth/callback" || pathname === "/api/auth/logout") setCookies.push(passedCookie(false));
  }
  // Signed in, whoever sent them here: the next page knows that somebody is, before it can read who.
  const token = `${names(request, env).accessToken}=`;
  if (new URL(request.url).pathname === "/api/auth/callback" && setCookies.some((c) => c.startsWith(token) && !c.startsWith(`${token};`))) {
    setCookies.push(`${SIGNED_IN_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}`);
  }
  if (ends && res.status === 303) {
    const headers = new Headers({ "cache-control": "no-store" });
    for (const c of setCookies) headers.append("set-cookie", c);
    return Response.json({ to: res.headers.get("location") }, { headers });
  }
  const set = res.headers.getSetCookie();
  if (setCookies.length === set.length && setCookies.every((c, i) => c === set[i])) return res;
  const out = new Response(res.body, res);
  out.headers.delete("Set-Cookie");
  for (const c of setCookies) out.headers.append("Set-Cookie", c);
  return out;
}

/** Whether the request carries the sign-in's access or refresh token cookie. */
export function hasTokenCookie(request: Request, n: TokenNames): boolean {
  return cookiePairs(request.headers.get("cookie")).some(([name]) => name === n.accessToken || name === n.refreshToken);
}

/** A sign-in as DBAT needs it: its access token and its session id at accounts. */
export const dbatSession = (s: { accessToken: string; principal: { sessionId?: string | null } } | null) =>
  s?.principal.sessionId ? { accessToken: s.accessToken, sid: s.principal.sessionId } : null;

/** Members-only's extra members, for the cloud's own check of a sign-in; undefined when anyone may sign in. */
export const extraMembers = (env: Env) => (membersOnly(env) ? addressHeader(env.STORE_EXTRA_MEMBERS) : undefined);
