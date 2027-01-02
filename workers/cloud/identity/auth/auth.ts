// Who is calling: the auth adapter every Alto host plugs in.
//
// Apps and CLIs see one contract on every host: sign-in, device login for CLIs (RFC 8628 through the host's
// own /api/auth/device/* routes), an access token the host verifies, and from it the person's id, name and
// avatar. Who stands behind that contract is the host's choice:
//   - the Alto cloud: assistant-ui accounts (accountsAuth; the dashboard's aui-auth serves the routes);
//   - a personal host (a Mac): its one account (singleUserAuth below), with no accounts service at all.
// Nothing above this file knows which one it is.
import { randomId } from "../../b64";
import { createMemoryReplayStore, createVerifier, dpopProofKey, type Principal } from "aui-auth/verify";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { cleanImage, cleanName, generatePlatformKey, importSigningKey, importVerifyingKey, signPlatformJwt, verifyPlatformJwt } from "./token";
import { DEVICE_GRANT, newUserCode, sha256B64 } from "../oauth/oauth";
import { cleanText } from "../../../../packages/protocol/src/shown-name";
import { handleFrom } from "../../../../packages/protocol/src/handles";
import { readRequestCapped } from "../../platform/bodies";
import { isConfirmed, isMember } from "../../../dashboard/store";
import { AGENT_SCOPES, agentScopes, type AgentScope } from "../../../../packages/protocol/src/agent-scopes";
import { json } from "../../answers";

/** What isMember (workers/dashboard/store.ts) reads of a sign-in. */
export interface Membership {
  staff: boolean;
  email: string | null;
  emailVerified: boolean;
  /** accounts said the account is deleted or disabled (accounts-membership.ts): never of a sign-in. */
  closed?: true;
  /** The ids of the accounts orgs the sign-in names: who is in the owner's org (handles.ts sameOrg). */
  orgs?: string[];
}

const memberships = new WeakMap<Person, Membership>();

/**
 * What member() reads of an accounts sign-in, as it said it: the cloud keeps it (handles.ts Directory noteMembership)
 * so an agent's refresh, which has no sign-in, asks the same question again (memberNow). Never shown or sent anywhere.
 */
export const membershipOf = (p: Person): Membership | undefined => memberships.get(p);

const deviceLogins = new WeakMap<Person, string>();

/** The device login (a CLI's) a person came with, by accounts' name for it, which no other login ever gets: accounts' sign-ins only. */
export const deviceLoginOf = (p: Person): string | undefined => deviceLogins.get(p);

/** A person as a host knows them: an opaque id, and what to show. Never an email. */
export interface Person {
  id: string;
  name?: string;
  image?: string;
  /** The handle to claim on their first sign-in (workers/cloud/identity/accounts/handles.ts): the email's local part made URL-safe, never the email. */
  handle?: string;
  /**
   * Whether they are an App Store member (workers/dashboard/store.ts), given the extra members' emails. Only accounts'
   * sign-ins say. The email isn't on Person: membershipOf hands it to the Directory alone (handles.ts).
   */
  member?(extraMembers: string): boolean;
  /** Whether accounts vouches for who they are (store.ts isConfirmed). Only accounts' sign-ins say. */
  confirmed?: boolean;
  /**
   * A browser's sign-in: accounts' token names its web session (sid). A device login's (a CLI's) names none. Only
   * accounts' sign-ins say.
   */
  web?: boolean;
}

/** On a CLI's request while Alto is for members only: the extra members' emails (the dashboard's STORE_EXTRA_MEMBERS). */
export const MEMBERS_ONLY = "x-alto-members-only";

/** The sign-in is good, but Alto is for members only and this person isn't one (workers/dashboard/members-only.ts): a 403. */
export class NotAMember extends Error {}
/** A sign-in under an email address its person hasn't confirmed: nobody is let in under one. */
export class Unconfirmed extends Error {}
/** The same, told to an agent or a computer of theirs. */
export const UNCONFIRMED_OWNER = "This person's email address isn't confirmed. It works again once they open the mail from assistant-ui accounts.";
export const UNCONFIRMED = "Confirm your email address first. Sign in again at https://alto-os.com and open the mail you get.";

export interface AuthAdapter {
  /**
   * The person a request's `Authorization` names, `Bearer` or `DPoP`: a token bound to a DPoP key (`cnf.jkt`) stands
   * only with a proof from that key for this very request, so a copied one is no use. Accounts' unbound tokens stand as
   * a bearer (accountsAuth); a personal host has none (singleUserAuth).
   */
  verifyRequest(request: Request): Promise<Person | null>;
  /**
   * The provider's own routes (under /api/auth/): device login for CLIs, userinfo, keys. Null for a path that
   * isn't the provider's. A host whose routes are served elsewhere (the cloud's dashboard) leaves it out.
   */
  handle?(request: Request): Promise<Response | null>;
}

/** The DPoP proofs this isolate has seen, shared by every adapter it makes (sharedVerify, singleUserAuth), so each is good once. */
const dpopReplay = createMemoryReplayStore();

/**
 * The key (`jkt`) a DPoP proof is signed with, when it is for `method` to one of `urls` (aui-auth's dpopProofKey, each
 * proof good once); with `token`, naming that access token and from the key it is bound to. Null for anything else.
 */
export async function proofKey(proof: string, method: string, urls: string[], now: number, token?: { accessToken: string; jkt: string }): Promise<string | null> {
  if (proof.length > 4096) return null;
  for (const url of urls) {
    const jkt = await dpopProofKey({ proof, method, url, now, replay: dpopReplay, ...token });
    if (jkt) return jkt;
  }
  return null;
}

/** assistant-ui accounts: access tokens for this host's audience, verified against accounts' key set. */
export function accountsAuth(config: { issuer: string; audience: string | string[]; fetch?: typeof fetch }): AuthAdapter {
  const verifier = createVerifier({ ...config, dpopReplay });
  const person = (p: Principal | null): Person | null => {
    if (!p || p.kind !== "user" || p.actor) return null;
    const person: Person = {
      id: p.sub,
      ...(cleanName(p.name) ? { name: cleanName(p.name) } : {}),
      ...(cleanImage(p.picture) ? { image: cleanImage(p.picture) } : {}),
      ...(p.email ? { handle: handleFrom(p.email) } : {}),
      web: !!p.sessionId,
      confirmed: isConfirmed({ staff: !!p.staff, emailVerified: p.claims.email_verified === true }),
      member: (extraMembers) => isMember({ staff: p.staff, email: p.email, emailVerified: p.claims.email_verified === true }, extraMembers),
    };
    if (!p.sessionId && p.loginId) deviceLogins.set(person, p.loginId);
    memberships.set(person, { staff: !!p.staff, email: p.email ?? null, emailVerified: p.claims.email_verified === true, orgs: p.orgs.map((o) => o.id).slice(0, 50) });
    return person;
  };
  return {
    verifyRequest: async (request) => person(await verifier.verifyRequest(request)),
  };
}

/** A token couldn't be checked (the issuer's keys didn't load): the host answers 503, never a sign-out. */
export class SignInUnavailable extends Error {}

/**
 * The person a request's `Authorization` names (AuthAdapter.verifyRequest), through one adapter shared between
 * requests, safely. A verifier shares one in-flight load of the issuer's keys between
 * requests; on Workers, a request that ends while it loads leaves the others on a promise that never settles, and
 * the verifier never loads again. So `keep` (ctx.waitUntil) holds the calling request until its verify is done,
 * and a verify that throws is tried once more on a new adapter, which replaces the shared one once it answered.
 * Throws SignInUnavailable when that fails too.
 */
export function sharedVerify(make: () => AuthAdapter, onRetry?: (error: string) => void) {
  let shared: AuthAdapter | undefined;
  return async (request: Request, keep: (promise: Promise<unknown>) => void): Promise<Person | null> => {
    const verify = (adapter: AuthAdapter) => {
      const verifying = adapter.verifyRequest(request);
      keep(verifying.catch(() => {}));
      return verifying;
    };
    try {
      return await verify((shared ??= make()));
    } catch (e) {
      onRetry?.(e instanceof Error ? e.message.slice(0, 200) : String(e));
      const fresh = make();
      try {
        const person = await verify(fresh);
        shared = fresh;
        return person;
      } catch (again) {
        throw new SignInUnavailable(again instanceof Error ? again.message : String(again));
      }
    }
  };
}

// --- A host with one account

/**
 * Where the provider keeps its key, device codes and logins: small JSON values by name. singleUserAuth changes them one
 * at a time within itself, so a host makes one for its store and keeps it (one process, as the host kit runs).
 */
export interface AuthStore {
  get<T>(key: string): T | undefined | Promise<T | undefined>;
  put(key: string, value: unknown): void | Promise<void>;
}

export interface SingleUserOptions {
  /** The host's public origin (https://home.example): the tokens' issuer and audience. */
  origin: string;
  /** The one account. */
  user: Person;
  store: AuthStore;
  /** Where a person approves a device code: the host's own page, which checks it is them. Default: <origin>/device. */
  verificationUri?: string;
  now?: () => number;
}

/** An agent's name, as the owner gives it on the approve page: lowercase letters, digits and dashes (`nom`). */
export const AGENT_NAME = /^[a-z][a-z0-9-]{0,31}$/;

export { AGENT_SCOPES, agentScopes, type AgentScope };

/**
 * A device login on a host with one account: one of the account's agents, from the device that asked, for one app or for
 * host actions (`scopes`), never both. Never the person themselves: what its tokens reach is that agent's.
 */
export interface Login {
  id: string;
  /** The agent's name (AGENT_NAME), as the owner approved it. */
  agent: string;
  /** An app login: the app's DID, and its tokens are good for this app only. */
  app?: string;
  /** A host login: the host actions it may take (AGENT_SCOPES), and no app's files. */
  scopes?: AgentScope[];
  /** The device the CLI said it runs on (`device_name`). */
  device?: string;
  /** When it was approved, and when its refresh token was last spent. */
  at: number;
  used?: number;
  expiresAt: number;
}

export interface SingleUserAuth extends AuthAdapter {
  /**
   * The person a request's `Authorization: DPoP` names, with its login, its proof checked (AuthAdapter.verifyRequest): a
   * CLI's request. Null for a token that isn't good here, or a login that ended.
   */
  verifyRequest(request: Request): Promise<(Person & { login: Login }) | null>;
  handle(request: Request): Promise<Response | null>;
  /**
   * The device login a code belongs to, for the host's approve page ("<device> wants to sign in to <app>"): the app is
   * the one the CLI asked for (the grant's `resource`, a DID), when it named one. Null: no such code.
   */
  pending(userCode: string): Promise<{ deviceName?: string; app?: string; scopes?: AgentScope[]; expiresAt: number } | null>;
  /**
   * The host calls this once it has checked the person is the account's owner, with what they approved: the agent's
   * name and the one app, or for a CLI that asked for host actions, exactly those (`scopes`). False: no such code, or
   * expired, an agent name that isn't one (AGENT_NAME), another app than the one the CLI asked for, an app for a CLI that
   * asked for host actions, or other actions than it asked for (the owner approves what was asked, never more or less).
   */
  approve(userCode: string, grant: { agent: string; app: string } | { agent: string; scopes: AgentScope[] }): Promise<boolean>;
  /** The logins that can still be used, oldest first. */
  logins(): Promise<Login[]>;
  /** Ends one login: its refresh token and every token minted from it. False: no such login. */
  revoke(id: string): Promise<boolean>;
  /** Ends every device login. */
  revokeAll(): Promise<void>;
}

const ACCESS_S = 600;
const REFRESH_S = 30 * 86400;
const DEVICE_S = 600;
const LOGIN_ID = /^[A-Za-z0-9_-]{16}$/;
const oauthError = (status: number, error: string) => json({ error, error_description: error }, status);

type Grant = { agent: string; app: string } | { agent: string; scopes: AgentScope[] };
type Device = { userCode: string; deviceName?: string; app?: string; scopes?: AgentScope[]; expiresAt: number; approved?: Grant };
/**
 * A login as kept, with the key its tokens are bound to (`jkt`), and its refresh tokens as hashes:
 * `refresh`, the newest, issued when the one before it was presented; `was`, that one before, and since when: still
 * good, since nothing says yet that the answer with the newest arrived; `also`, more newest ones, each issued when
 * `was` came again; `spent`, the last few from before `was`, kept only to know one that comes back.
 * One kept before Dec 29, 2026 has `refresh` alone.
 */
type Kept = Login & { refresh: string; jkt: string; was?: { hash: string; at: number }; also?: string[]; spent?: string[] };
const view = ({ refresh: _, jkt: __, was: ___, also: ____, spent: _____, ...login }: Kept): Login => login;
/** The most newest refresh tokens a login has beside the first (`also`), and the most it remembers as spent. */
const ALSO_MAX = 3;
const SPENT_MAX = 8;

/**
 * The auth provider of a host with one account. It serves what accounts serves a CLI, on the host itself:
 *   POST /api/auth/device/code     a device code and a user code to approve on the host's page
 *   POST /api/auth/device/token    the device code (once approved) or a refresh token for an access token
 *   POST /api/auth/device/revoke   ends a login
 *   GET  /api/auth/oauth2/userinfo who the access token is
 *   GET  /api/auth/jwks            the key its tokens are signed with
 * Every login is an agent's, for one app (Login): the owner names both when approving, the app being the one the CLI
 * asked for when it named one (`resource` at /device/code: the app's DID). A CLI that asks for host actions instead
 * (`scope` at /device/code, AGENT_SCOPES) gets a host login with exactly those, once the owner approves them as asked.
 * Access tokens are EdDSA JWTs
 * (typ at+jwt) for `origin`, ten minutes long, naming their login (`sid`), and good only while it lives; refresh
 * tokens rotate (rotate) and are kept as hashes. The same client code signs in against it as against accounts (aui-auth/cli
 * with issuer = app = the host's origin).
 * A CLI sends a DPoP proof (RFC 9449) at /device/token, and its login is bound to that key: its access tokens carry
 * `cnf.jkt` (`token_type: "DPoP"`) and stand only with a proof from the key for each request (verifyRequest), and its
 * refresh token is spent only with one. Without a proof there is no login.
 */
export function singleUserAuth(options: SingleUserOptions): SingleUserAuth {
  const origin = new URL(options.origin).origin;
  const issuer = `${origin}/api/auth`;
  const now = options.now ?? Date.now;
  const store = options.store;

  let keys: Promise<{ kid: string; privateKey: CryptoKey; publicKey: CryptoKey; jwk: JsonWebKey }> | undefined;
  const key = () =>
    (keys ??= (async () => {
      let saved = await store.get<{ kid: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }>("auth:key");
      if (!saved) {
        saved = await generatePlatformKey();
        await store.put("auth:key", saved);
      }
      return {
        ...(await importSigningKey(saved.kid, saved.privateJwk)),
        publicKey: (await importVerifyingKey(saved.kid, saved.publicJwk)).publicKey,
        jwk: saved.publicJwk,
      };
    })().catch((e) => {
      keys = undefined;
      throw e;
    }));

  const live = <T extends { expiresAt: number }>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([, v]) => v.expiresAt > now()));
  const devices = async () => live((await store.get<Record<string, Device>>("auth:devices")) ?? {});
  /** The logins that live. One kept without a key, from before each had one, has ended: its CLI signs in again. */
  const kept = async () => Object.fromEntries(Object.entries(live((await store.get<Record<string, Kept>>("auth:logins")) ?? {})).filter(([, l]) => l.jkt));
  // A change to the logins or device codes reads the whole map and writes it back, so changes take turns: else a
  // refresh that read the logins before a revoke wrote them writes the revoked login back.
  let turns: Promise<unknown> = Promise.resolve();
  const serial = <T>(change: () => Promise<T>): Promise<T> => {
    const done = turns.then(change);
    turns = done.catch(() => {});
    return done;
  };

  async function accessToken(login: string, scopes: AgentScope[] = [], jkt: string): Promise<string> {
    const u = options.user;
    const payload = {
      iss: issuer,
      sub: u.id,
      aud: origin,
      azp: origin,
      client_id: origin,
      scope: ["openid", "profile", "offline_access", ...scopes].join(" "),
      sid: login,
      ...(cleanName(u.name) ? { name: cleanName(u.name) } : {}),
      ...(cleanImage(u.image) ? { picture: cleanImage(u.image) } : {}),
      cnf: { jkt },
    };
    return (await signPlatformJwt(await key(), "at+jwt", payload, ACCESS_S, now())).token;
  }

  /**
   * A new login's first refresh token and access token (the device-code grant). `take` gives the login, or the answer
   * that refuses it, in the same turn as the write: from the logins as they are.
   */
  async function issue(take: (all: Record<string, Kept>) => Promise<Omit<Kept, "expiresAt" | "refresh"> | Response>) {
    const refresh = randomId(32);
    const hash = await sha256B64(refresh);
    const login = await serial(async () => {
      const all = await kept();
      const login = await take(all);
      if (login instanceof Response) return login;
      all[login.id] = { ...login, refresh: hash, expiresAt: now() + REFRESH_S * 1000 };
      await store.put("auth:logins", all);
      return login;
    });
    if (login instanceof Response) return login;
    return json({ access_token: await accessToken(login.id, login.scopes, login.jkt), refresh_token: refresh, token_type: "DPoP", expires_in: ACCESS_S });
  }

  /** Whether `hash` is one of the login's newest refresh tokens. */
  const newest = (l: Kept, hash: string) => l.refresh === hash || !!l.also?.includes(hash);
  /** Whether `hash` is a refresh token the login has or remembers: one the grant decides about (rotate). */
  const knows = (l: Kept, hash: string) => newest(l, hash) || l.was?.hash === hash || !!l.spent?.includes(hash);

  /**
   * The refresh_token grant. A refresh token is spent only once its successor has been used: until then nothing says
   * that the answer which carried the successor arrived (a host that restarts, a line that drops), so the one before
   * is taken again. All of it in one turn, and the answer only after the store took it.
   * - One of the newest (`refresh`, `also`): a new one for the login; the presented one becomes `was`, and the `was`
   *   before it is spent. The login's days run from here.
   * - `was`: one more newest beside those there, which stay good: another process of the same CLI may hold one. The
   *   first that comes back decides.
   * - One spent: refused, and the login stays: only the device with the key can have sent it.
   * - Any other: refused.
   * They are taken only with a proof from the login's key, whichever they are.
   */
  async function rotate(token: string, jkt: string) {
    const hash = await sha256B64(token);
    const refresh = randomId(32);
    const next = await sha256B64(refresh);
    const login = await serial(async () => {
      const all = await kept();
      const l = Object.values(all).find((l) => knows(l, hash));
      if (!l) return oauthError(400, "invalid_grant");
      if (l.jkt !== jkt) return oauthError(400, "invalid_dpop_proof");
      let to: Kept;
      if (newest(l, hash)) {
        const spent = [...(l.spent ?? []), ...(l.was ? [l.was.hash] : [])].slice(-SPENT_MAX);
        const { also: _, ...rest } = l;
        to = { ...rest, refresh: next, was: { hash, at: now() }, ...(spent.length ? { spent } : {}), used: now(), expiresAt: now() + REFRESH_S * 1000 };
      } else if (l.was?.hash === hash) {
        // The first newest is never dropped: its answer may have arrived. The later ones make room for each other.
        to = { ...l, also: [...(l.also ?? []), next].slice(-ALSO_MAX) };
      } else return oauthError(400, "invalid_grant");
      all[l.id] = to;
      await store.put("auth:logins", all);
      return to;
    });
    if (login instanceof Response) return login;
    return json({ access_token: await accessToken(login.id, login.scopes, login.jkt), refresh_token: refresh, token_type: "DPoP", expires_in: ACCESS_S });
  }

  /** The person a token names with its login, and the key it is bound to (`cnf.jkt`). */
  async function check(token: string): Promise<{ person: Person & { login: Login }; jkt: string } | null> {
    try {
      const t = now();
      const c = await verifyPlatformJwt(token, [await key()], "at+jwt", ACCESS_S, t);
      // 30 seconds' skew past exp, not the platform's 60.
      if (c.iss !== issuer || c.aud !== origin || c.sub !== options.user.id || c.exp + 30 < Math.floor(t / 1000)) return null;
      // A login that ended (revoked, or its refresh token expired) ends its access tokens too.
      const login = typeof c.sid === "string" && LOGIN_ID.test(c.sid) ? (await kept())[c.sid] : undefined;
      if (!login) return null;
      const jkt = (c.cnf as { jkt?: unknown } | undefined)?.jkt;
      if (typeof jkt !== "string" || jkt !== login.jkt) return null;
      const u = options.user;
      const person = { id: u.id, ...(cleanName(u.name) ? { name: cleanName(u.name) } : {}), ...(cleanImage(u.image) ? { image: cleanImage(u.image) } : {}), login: view(login) };
      return { person, jkt };
    } catch {
      return null;
    }
  }

  async function verifyRequest(request: Request) {
    const token = /^DPoP\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    const proof = request.headers.get("dpop");
    if (!token || !proof || proof.includes(",")) return null;
    const found = await check(token);
    if (!found) return null;
    // The host's public origin, not the request's: a host behind a tunnel sees another.
    const at = `${origin}${new URL(request.url).pathname}`;
    return (await proofKey(proof, request.method, [at], now(), { accessToken: token, jkt: found.jkt })) ? found.person : null;
  }

  const revoke = (id: string) =>
    serial(async () => {
      const all = await kept();
      if (!Object.hasOwn(all, id)) return false;
      delete all[id];
      await store.put("auth:logins", all);
      return true;
    });

  return {
    verifyRequest,
    async pending(code) {
      const d = Object.values(await devices()).find((x) => x.userCode === code.trim().toUpperCase());
      return d ? { ...(d.deviceName ? { deviceName: d.deviceName } : {}), ...(d.app ? { app: d.app } : {}), ...(d.scopes ? { scopes: d.scopes } : {}), expiresAt: d.expiresAt } : null;
    },
    async approve(code, grant) {
      if (!AGENT_NAME.test(grant.agent)) return false;
      return serial(async () => {
        const all = await devices();
        const hit = Object.entries(all).find(([, d]) => d.userCode === code.trim().toUpperCase());
        if (!hit) return false;
        const asked = hit[1];
        let approved: Grant;
        if (asked.scopes) {
          // Exactly the actions the CLI asked for, the same ones in the same order: nothing added, nothing dropped.
          if (!("scopes" in grant) || grant.scopes.join(" ") !== asked.scopes.join(" ")) return false;
          approved = { agent: grant.agent, scopes: [...asked.scopes] };
        } else {
          if (!("app" in grant) || !grant.app || grant.app.length > 512 || (asked.app && asked.app !== grant.app)) return false;
          approved = { agent: grant.agent, app: grant.app };
        }
        all[hit[0]] = { ...asked, approved };
        await store.put("auth:devices", all);
        return true;
      });
    },
    async logins() {
      return Object.values(await kept())
        .sort((a, b) => a.at - b.at)
        .map(view);
    },
    revoke,
    async revokeAll() {
      await serial(async () => {
        await store.put("auth:logins", {});
        await store.put("auth:devices", {});
      });
    },
    async handle(request) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith("/api/auth/")) return null;
      const path = url.pathname.slice("/api/auth".length);
      if (path === "/jwks" && request.method === "GET") {
        const k = await key();
        return json({ keys: [{ kty: "OKP", crv: "Ed25519", x: k.jwk.x, kid: k.kid, alg: "EdDSA", use: "sig" }] });
      }
      if (path === "/oauth2/userinfo" && request.method === "GET") {
        const person = await verifyRequest(request);
        if (!person) return oauthError(401, "invalid_token");
        return json({ sub: person.id, name: person.name ?? null, picture: person.image ?? null, email: null });
      }
      if (!path.startsWith("/device/")) return null;
      if (request.method !== "POST") return oauthError(405, "method_not_allowed");
      // Never from a page: a site can't start or finish a device login through someone's browser.
      if (request.headers.get("origin") !== null && request.headers.get("origin") !== origin) return oauthError(403, "cross_origin");
      const body = await readRequestCapped(request, 16 * 1024).catch(() => undefined);
      if (!body) return oauthError(413, "invalid_request");
      const form = new URLSearchParams(new TextDecoder().decode(body));
      if (path === "/device/code") {
        const deviceCode = randomId(32);
        const code = newUserCode();
        const deviceName = cleanText(form.get("device_name"), 64);
        // The app the CLI signs in for, as RFC 8707 names a token's resource; a CLI from before names the host's origin.
        const resource = form.get("resource") ?? "";
        const app = resource.length <= 512 && parseDid(resource) ? resource : undefined;
        // Host actions instead of an app (AGENT_SCOPES): one this host doesn't know, or both at once, is refused.
        const scopes = agentScopes(form.get("scope"));
        if (!scopes || (scopes.length && app)) return oauthError(400, "invalid_scope");
        const id = await sha256B64(deviceCode);
        const full = await serial(async () => {
          const all = await devices();
          if (Object.keys(all).length >= 20) return true;
          all[id] = { userCode: code, ...(deviceName ? { deviceName } : {}), ...(app ? { app } : {}), ...(scopes.length ? { scopes } : {}), expiresAt: now() + DEVICE_S * 1000 };
          await store.put("auth:devices", all);
          return false;
        });
        if (full) return oauthError(429, "slow_down");
        const page = options.verificationUri ?? `${origin}/device`;
        return json({ device_code: deviceCode, user_code: code, verification_uri: page, verification_uri_complete: `${page}?user_code=${code}`, expires_in: DEVICE_S, interval: 2 });
      }
      if (path === "/device/token") {
        const grant = form.get("grant_type");
        if (grant !== DEVICE_GRANT && grant !== "refresh_token") return oauthError(400, "unsupported_grant_type");
        // Only a code the owner approved, or a refresh token a login has or remembers, gets as far as the proof: each
        // proof is remembered so that it is good once, and that memory is not a stranger's to fill. Whether the code or
        // token is still good is asked again below, in the turn that spends it, after the proof.
        if (grant === DEVICE_GRANT) {
          const d = (await devices())[await sha256B64(form.get("device_code") ?? "")];
          if (!d) return oauthError(400, "expired_token");
          if (!d.approved) return oauthError(400, "authorization_pending");
        } else {
          const hash = await sha256B64(form.get("refresh_token") ?? "");
          if (!Object.values(await kept()).some((l) => knows(l, hash))) return oauthError(400, "invalid_grant");
        }
        // A proof binds the login to its key. aui-auth/cli signs it for accounts' token endpoint, which this one stands in for.
        const proof = request.headers.get("dpop");
        const jkt = proof === null ? null : await proofKey(proof, "POST", [`${issuer}/oauth2/token`, `${issuer}/device/token`], now());
        if (jkt === null) return oauthError(400, "invalid_dpop_proof");
        if (grant === DEVICE_GRANT) {
          const id = await sha256B64(form.get("device_code") ?? "");
          // The code is spent in the turn its login is kept, so a revokeAll ends both or neither.
          return issue(async () => {
            const all = await devices();
            const d = all[id];
            if (!d) return oauthError(400, "expired_token");
            if (!d.approved) return oauthError(400, "authorization_pending");
            delete all[id];
            await store.put("auth:devices", all);
            return { id: randomId(12), ...d.approved, ...(d.deviceName ? { device: d.deviceName } : {}), at: now(), jkt };
          });
        }
        return rotate(form.get("refresh_token") ?? "", jkt);
      }
      if (path === "/device/revoke") {
        // By any refresh token the login still takes: a client that lost an answer signs out with the one it has.
        const hash = await sha256B64(form.get("token") ?? "");
        const login = Object.values(await kept()).find((l) => newest(l, hash) || l.was?.hash === hash);
        if (login) await revoke(login.id);
        return new Response(null, { status: 200 });
      }
      return null;
    },
  };
}
