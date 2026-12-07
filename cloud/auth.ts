// Who is calling: the auth adapter every appOS host plugs in (docs/host-contract.md, "Auth").
//
// Apps and CLIs see one contract on every host: sign-in, device login for CLIs (RFC 8628 through the host's
// own /api/auth/device/* routes), an access token the host verifies, and from it the person's id, name and
// avatar. Who stands behind that contract is the host's choice:
//   - the appOS cloud: assistant-ui accounts (accountsAuth; the dashboard's aui-auth serves the routes);
//   - a personal host (a Mac): its one account (singleUserAuth below), with no accounts service at all.
// Nothing above this file knows which one it is.
import { createVerifier } from "aui-auth/verify";
import { parseDid } from "../src/lib/swbn/identity";
import { fromBase64, toBase64Url } from "../src/lib/swbn/keys";
import { cleanImage, cleanName } from "./token";
import { handleFrom } from "./handles";
import { isMember } from "../dashboard/store";
import { AGENT_SCOPES, agentScopes, type AgentScope } from "../src/lib/agent-scopes";
import { isValidDid, isValidHandle } from "@atproto/syntax";

/** A person as a host knows them: an opaque id, and what to show. Never an email. */
export interface Person {
  id: string;
  name?: string;
  image?: string;
  /** The handle to claim on their first sign-in (cloud/handles.ts): the email's local part made URL-safe, never the email. */
  handle?: string;
  /**
   * Whether they are an App Store member (dashboard/store.ts), given the extra members' emails. Only accounts'
   * sign-ins say; the email stays in here.
   */
  member?(extraMembers: string): boolean;
  /**
   * The Atmosphere account their assistant-ui account links (accounts' atproto_did and atproto_handle claims): the DID
   * alone counts, and the handle is a hint (accounts verified it when it was linked). Absent when none is linked.
   */
  atproto?: { did: string; handle?: string };
}

/** accounts' atproto_did and atproto_handle claims, when the DID is one: the handle is kept only beside a DID. */
export function atprotoClaims(claims: Record<string, unknown>): Person["atproto"] {
  const did = claims.atproto_did;
  if (typeof did !== "string" || !isValidDid(did)) return undefined;
  const handle = claims.atproto_handle;
  return { did, ...(typeof handle === "string" && isValidHandle(handle) ? { handle } : {}) };
}

/** On a CLI's request while appOS is for members only: the extra members' emails (the dashboard's STORE_EXTRA_MEMBERS). */
export const MEMBERS_ONLY = "x-appos-members-only";

/** The sign-in is good, but appOS is for members only and this person isn't one (dashboard/members-only.ts): a 403. */
export class NotAMember extends Error {}

export interface AuthAdapter {
  /** The person an access token names, or null for a token that isn't good here. */
  verify(accessToken: string): Promise<Person | null>;
  /**
   * The provider's own routes (under /api/auth/): device login for CLIs, userinfo, keys. Null for a path that
   * isn't the provider's. A host whose routes are served elsewhere (the cloud's dashboard) leaves it out.
   */
  handle?(request: Request): Promise<Response | null>;
}

/** assistant-ui accounts: access tokens for this host's audience, verified against accounts' key set. */
export function accountsAuth(config: { issuer: string; audience: string | string[] }): AuthAdapter {
  const verifier = createVerifier(config);
  return {
    async verify(token) {
      const p = await verifier.verify(token);
      if (!p || p.kind !== "user" || p.actor) return null;
      const atproto = atprotoClaims(p.claims);
      return {
        id: p.sub,
        ...(cleanName(p.name) ? { name: cleanName(p.name) } : {}),
        ...(cleanImage(p.picture) ? { image: cleanImage(p.picture) } : {}),
        ...(p.email ? { handle: handleFrom(p.email) } : {}),
        ...(atproto ? { atproto } : {}),
        member: (extraMembers) => isMember({ staff: p.staff, email: p.email, emailVerified: p.claims.email_verified === true }, extraMembers),
      };
    },
  };
}

/** A token couldn't be checked (the issuer's keys didn't load): the host answers 503, never a sign-out. */
export class SignInUnavailable extends Error {}

/**
 * One adapter shared between requests, safely. A verifier shares one in-flight load of the issuer's keys between
 * requests; on Workers, a request that ends while it loads leaves the others on a promise that never settles, and
 * the verifier never loads again. So `keep` (ctx.waitUntil) holds the calling request until its verify is done,
 * and a verify that throws is tried once more on a new adapter, which replaces the shared one once it answered.
 * Throws SignInUnavailable when that fails too.
 */
export function sharedVerify(make: () => AuthAdapter, onRetry?: (error: string) => void) {
  let shared: AuthAdapter | undefined;
  return async (token: string, keep: (promise: Promise<unknown>) => void): Promise<Person | null> => {
    const verify = (adapter: AuthAdapter) => {
      const verifying = adapter.verify(token);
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

/** Where the provider keeps its key, device codes and logins: small JSON values by name. */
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
 * host actions (`scopes`), never both. Never the person themselves: what its tokens reach is that agent's
 * (docs/host-contract.md, "People").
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
  /** The person an access token names, with its login; null for a token that isn't good here or a login that ended. */
  verify(accessToken: string): Promise<(Person & { login: Login }) | null>;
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
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const LOGIN_ID = /^[A-Za-z0-9_-]{16}$/;
const enc = new TextEncoder();
const b64 = (v: unknown) => toBase64Url(enc.encode(JSON.stringify(v)));
const rand = (n: number) => toBase64Url(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (s: string) => toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const oauthError = (status: number, error: string) => json({ error, error_description: error }, status);

type Grant = { agent: string; app: string } | { agent: string; scopes: AgentScope[] };
type Device = { userCode: string; deviceName?: string; app?: string; scopes?: AgentScope[]; expiresAt: number; approved?: Grant };
/** A login as kept: its current refresh token's hash beside it. */
type Kept = Login & { refresh: string };
const view = ({ refresh: _, ...login }: Kept): Login => login;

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
 * tokens rotate and are kept as hashes. The same client code signs in against it as against accounts (aui-auth/cli
 * with issuer = app = the host's origin).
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
        const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
        const publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
        saved = { kid: (await sha(publicJwk.x!)).slice(0, 16), privateJwk: (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey, publicJwk };
        await store.put("auth:key", saved);
      }
      return {
        kid: saved.kid,
        privateKey: await crypto.subtle.importKey("jwk", saved.privateJwk, { name: "Ed25519" }, false, ["sign"]),
        publicKey: await crypto.subtle.importKey("jwk", saved.publicJwk, { name: "Ed25519" }, false, ["verify"]),
        jwk: saved.publicJwk,
      };
    })().catch((e) => {
      keys = undefined;
      throw e;
    }));

  const live = <T extends { expiresAt: number }>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([, v]) => v.expiresAt > now()));
  const devices = async () => live((await store.get<Record<string, Device>>("auth:devices")) ?? {});
  const kept = async () => live((await store.get<Record<string, Kept>>("auth:logins")) ?? {});

  async function accessToken(login: string, scopes: AgentScope[] = []): Promise<string> {
    const k = await key();
    const iat = Math.floor(now() / 1000);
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
      iat,
      exp: iat + ACCESS_S,
      jti: rand(12),
    };
    const input = `${b64({ alg: "EdDSA", typ: "at+jwt", kid: k.kid })}.${b64(payload)}`;
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, k.privateKey, enc.encode(input)));
    return `${input}.${toBase64Url(sig)}`;
  }

  /** A new refresh token for a login (a new one, or the one a spent refresh token belonged to), and an access token. */
  async function issue(login: Omit<Login, "expiresAt">) {
    const refresh = rand(32);
    const all = await kept();
    all[login.id] = { ...login, refresh: await sha(refresh), expiresAt: now() + REFRESH_S * 1000 };
    await store.put("auth:logins", all);
    return json({ access_token: await accessToken(login.id, login.scopes), refresh_token: refresh, token_type: "Bearer", expires_in: ACCESS_S });
  }

  /** The login a refresh token is the current one of, with its id. */
  const byRefresh = async (token: string) => {
    const hash = await sha(token);
    return Object.values(await kept()).find((l) => l.refresh === hash);
  };

  async function verify(token: string): Promise<(Person & { login: Login }) | null> {
    const parts = token.split(".");
    if (parts.length !== 3 || token.length > 4096) return null;
    try {
      const header = JSON.parse(new TextDecoder().decode(fromBase64(parts[0]!))) as { alg?: string; typ?: string; kid?: string };
      const k = await key();
      if (header.alg !== "EdDSA" || header.typ !== "at+jwt" || header.kid !== k.kid) return null;
      const ok = await crypto.subtle.verify({ name: "Ed25519" }, k.publicKey, fromBase64(parts[2]!) as BufferSource, enc.encode(`${parts[0]}.${parts[1]}`));
      if (!ok) return null;
      const c = JSON.parse(new TextDecoder().decode(fromBase64(parts[1]!))) as { iss?: string; aud?: string; sub?: string; exp?: number; sid?: unknown };
      const t = Math.floor(now() / 1000);
      if (c.iss !== issuer || c.aud !== origin || c.sub !== options.user.id || typeof c.exp !== "number" || c.exp + 30 < t) return null;
      // A login that ended (revoked, or its refresh token expired) ends its access tokens too.
      const login = typeof c.sid === "string" && LOGIN_ID.test(c.sid) ? (await kept())[c.sid] : undefined;
      if (!login) return null;
      const u = options.user;
      return { id: u.id, ...(cleanName(u.name) ? { name: cleanName(u.name) } : {}), ...(cleanImage(u.image) ? { image: cleanImage(u.image) } : {}), login: view(login) };
    } catch {
      return null;
    }
  }

  const userCode = () => {
    const letters = "BCDFGHJKLMNPQRSTVWXZ";
    const pick = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => letters[b % letters.length]).join("");
    return `${pick(4)}-${pick(4)}`;
  };

  return {
    verify,
    async pending(code) {
      const d = Object.values(await devices()).find((x) => x.userCode === code.trim().toUpperCase());
      return d ? { ...(d.deviceName ? { deviceName: d.deviceName } : {}), ...(d.app ? { app: d.app } : {}), ...(d.scopes ? { scopes: d.scopes } : {}), expiresAt: d.expiresAt } : null;
    },
    async approve(code, grant) {
      if (!AGENT_NAME.test(grant.agent)) return false;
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
    },
    async logins() {
      return Object.values(await kept())
        .sort((a, b) => a.at - b.at)
        .map(view);
    },
    async revoke(id) {
      const all = await kept();
      if (!all[id]) return false;
      delete all[id];
      await store.put("auth:logins", all);
      return true;
    },
    async revokeAll() {
      await store.put("auth:logins", {});
      await store.put("auth:devices", {});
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
        const auth = request.headers.get("authorization") ?? "";
        const person = auth.startsWith("Bearer ") ? await verify(auth.slice(7)) : null;
        if (!person) return oauthError(401, "invalid_token");
        return json({ sub: person.id, name: person.name ?? null, picture: person.image ?? null, email: null });
      }
      if (!path.startsWith("/device/")) return null;
      if (request.method !== "POST") return oauthError(405, "method_not_allowed");
      // Never from a page: a site can't start or finish a device login through someone's browser.
      if (request.headers.get("origin") !== null && request.headers.get("origin") !== origin) return oauthError(403, "cross_origin");
      const form = new URLSearchParams(await request.text());
      if (path === "/device/code") {
        const all = await devices();
        if (Object.keys(all).length >= 20) return oauthError(429, "slow_down");
        const deviceCode = rand(32);
        const code = userCode();
        const deviceName = form.get("device_name")?.trim().slice(0, 64) || undefined;
        // The app the CLI signs in for, as RFC 8707 names a token's resource; a CLI from before names the host's origin.
        const resource = form.get("resource") ?? "";
        const app = resource.length <= 512 && parseDid(resource) ? resource : undefined;
        // Host actions instead of an app (AGENT_SCOPES): one this host doesn't know, or both at once, is refused.
        const scopes = agentScopes(form.get("scope"));
        if (!scopes || (scopes.length && app)) return oauthError(400, "invalid_scope");
        all[await sha(deviceCode)] = { userCode: code, ...(deviceName ? { deviceName } : {}), ...(app ? { app } : {}), ...(scopes.length ? { scopes } : {}), expiresAt: now() + DEVICE_S * 1000 };
        await store.put("auth:devices", all);
        const page = options.verificationUri ?? `${origin}/device`;
        return json({ device_code: deviceCode, user_code: code, verification_uri: page, verification_uri_complete: `${page}?user_code=${code}`, expires_in: DEVICE_S, interval: 2 });
      }
      if (path === "/device/token") {
        const grant = form.get("grant_type");
        if (grant === DEVICE_GRANT) {
          const all = await devices();
          const id = await sha(form.get("device_code") ?? "");
          const d = all[id];
          if (!d) return oauthError(400, "expired_token");
          if (!d.approved) return oauthError(400, "authorization_pending");
          delete all[id];
          await store.put("auth:devices", all);
          return issue({ id: rand(12), ...d.approved, ...(d.deviceName ? { device: d.deviceName } : {}), at: now() });
        }
        if (grant === "refresh_token") {
          const login = await byRefresh(form.get("refresh_token") ?? "");
          if (!login) return oauthError(400, "invalid_grant");
          // Rotation: the one presented is spent; the login goes on with the new one.
          const { refresh: _, expiresAt: __, ...rest } = login;
          return issue({ ...rest, used: now() });
        }
        return oauthError(400, "unsupported_grant_type");
      }
      if (path === "/device/revoke") {
        const login = await byRefresh(form.get("token") ?? "");
        if (login) {
          const all = await kept();
          delete all[login.id];
          await store.put("auth:logins", all);
        }
        return new Response(null, { status: 200 });
      }
      return null;
    },
  };
}
