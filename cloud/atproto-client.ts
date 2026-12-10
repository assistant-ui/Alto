// One user's Atmosphere account in appOS (01-spec/10-atproto.md), on any host: the sealed atproto OAuth session, who
// it is, the account their assistant-ui account links (accounts' atproto_did claim), and which apps they allowed with
// what ceiling. Every PDS call an app makes through appOS runs here (call), so the session never leaves: no route
// returns it and nothing logs it. The cloud keeps one per user in a Durable Object (cloud/atproto-account.ts); a
// personal host gives it its own storage and sealing (host/kit.ts).
//
// The OAuth client is @atcute/oauth-node-client: PAR, PKCE, DPoP with server nonces, private_key_jwt client
// assertions and refresh, over web crypto and fetch only, with sessions that store as JSON. No Workers imports here,
// so unit tests run it against the fake Atmosphere (tests/fake-atproto.ts).
import { Keyset, OAuthClient, OAuthCallbackError, buildClientMetadata, OAuthResolverError, OAuthResponseError, TokenInvalidError, TokenRefreshError, TokenRevokedError } from "@atcute/oauth-node-client";
import type { ClientAssertionPrivateJwk, StoredSession, StoredState } from "@atcute/oauth-node-client";
import {
  CompositeDidDocumentResolver,
  CompositeHandleResolver,
  DohJsonHandleResolver,
  LocalActorResolver,
  PlcDidDocumentResolver,
  WebDidDocumentResolver,
  WellKnownHandleResolver,
} from "@atcute/identity-resolver";
import { isValidDid, isValidHandle } from "@atproto/syntax";
import { ceilingOf, parseAtproto, type AtprotoInfo } from "../src/lib/swbn/manifest";
import {
  AtprotoRefusal,
  MAX_ATPROTO_ANSWER,
  checkRequest,
  clientMetadataInput,
  refusal,
  scopeCovers,
  scopeFor,
  type AtprotoPolicy,
  type AtprotoRefusalCode,
} from "./atproto";
import { readResponseCapped } from "./bodies";

/** A sign-in started in Settings has this long to come back. */
export const CONNECT_TTL_MS = 10 * 60_000;

/** This user's storage: synchronous and durable, theirs alone (a Durable Object's kv, a host's own). */
export interface AtprotoStore {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): void;
}

export interface Sealed {
  iv: string;
  ct: string;
}

/**
 * Which atproto OAuth client a host is. A host whose origin the public internet reaches over https (the cloud) is a
 * confidential client: its own key, its client metadata served at <origin>/atproto-client/<scope>.json
 * (atprotoClientMetadata), sessions as long as the PDS allows. A host nothing outside reaches (a personal host on a
 * Mac) is a loopback client: no key and no metadata to serve, a redirect to 127.0.0.1 that only a browser on the same
 * machine can follow, and sessions of at most two weeks.
 */
export type AtprotoClientConfig =
  | { kind: "confidential"; key: ClientAssertionPrivateJwk; origin: string; redirectOrigins: string[] }
  | { kind: "loopback"; redirectUri: string };

/** What a host gives one user's account. */
export interface AtprotoHost {
  store: AtprotoStore;
  /** Encrypts and decrypts what only this user's account may open (the session, sign-ins in flight). */
  seal(plain: string): Promise<Sealed>;
  open(sealed: Sealed): Promise<string>;
  /** The host as an OAuth client. Without one the service is "not-configured". */
  client?: AtprotoClientConfig;
  plc: string;
  doh: string;
  fetch?: typeof fetch;
  /** Which apps may use spaces (a pilot, off unless the host names the app): for the rest, spaces don't count. */
  spacesPilot?: (app: string) => boolean;
}

/** Who the user's assistant-ui account links (accounts' atproto_did and atproto_handle claims). */
export interface AtprotoLink {
  did: string;
  handle?: string;
}

export interface AtprotoConnected {
  did: string;
  handle?: string;
  at: number;
  /** What the PDS granted: the scope the session's client_id carries. */
  scope: string;
}

export interface AtprotoSummary {
  configured: boolean;
  linked: AtprotoLink | null;
  connected: AtprotoConnected | null;
  apps: Record<string, AtprotoPolicy>;
}

/** What one call of an app's carries besides the request: whose app, and what its manifest declares. */
export interface AtprotoCaller {
  app: string;
  declared: AtprotoInfo | undefined;
}

/** The PDS's answer, as the app gets it. */
export interface AtprotoAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** The user's DID and handle, for whoami. */
export interface AtprotoWho {
  did: string;
  handle?: string;
}

export type AtprotoRefused = { refused: AtprotoRefusalCode; message: string };
export type AtprotoResult = { ok: AtprotoAnswer } | { whoami: AtprotoWho } | AtprotoRefused;

/** A call: whoami, or an XRPC request (cloud/atproto.ts AtprotoRequest). */
export type AtprotoCall = { whoami: true } | Record<string, unknown>;

interface Connection extends AtprotoConnected {
  /** The session's key in the store: each sign-in is its own, so the one before can be revoked after. */
  session: string;
}

interface PendingState {
  sealed: Sealed;
  scope: string;
  expiresAt: number;
}

const ANSWER_HEADERS = ["content-type", "ratelimit-limit", "ratelimit-remaining", "ratelimit-reset", "retry-after"];
const asRefused = (e: unknown): AtprotoRefused => {
  if (e instanceof AtprotoRefusal) return { refused: e.code, message: e.message };
  throw e;
};

export class AtprotoAccountCore {
  readonly #host: AtprotoHost;
  /** One client per scope: each set of grants is its own client_id (cloud/atproto.ts ATPROTO_CLIENT_PREFIX). */
  readonly #clients = new Map<string, OAuthClient>();
  #resolver?: LocalActorResolver;

  constructor(host: AtprotoHost) {
    this.#host = host;
  }

  get #kv() {
    return this.#host.store;
  }

  #bind(user: string) {
    const had = this.#kv.get<string>("user");
    if (had && had !== user) throw new Error("AtprotoAccount user mismatch");
    if (!had) this.#kv.put("user", user);
  }

  get #actors(): LocalActorResolver {
    const f = this.#host.fetch;
    return (this.#resolver ??= new LocalActorResolver({
      handleResolver: new CompositeHandleResolver({
        methods: { dns: new DohJsonHandleResolver({ dohUrl: this.#host.doh, ...(f ? { fetch: f } : {}) }), http: new WellKnownHandleResolver(f ? { fetch: f } : {}) },
      }),
      didDocumentResolver: new CompositeDidDocumentResolver({
        methods: { plc: new PlcDidDocumentResolver({ apiUrl: this.#host.plc, ...(f ? { fetch: f } : {}) }), web: new WebDidDocumentResolver(f ? { fetch: f } : {}) },
      }),
    }));
  }

  #client(scope: string): OAuthClient {
    const config = this.#host.client;
    if (!config) throw refusal("not-configured");
    let client = this.#clients.get(scope);
    if (client) return client;
    const kv = this.#kv;
    const host = this.#host;
    client = new OAuthClient({
      ...(config.kind === "confidential"
        ? { metadata: clientMetadataInput(config.origin, config.redirectOrigins, scope), keyset: [config.key] }
        : { metadata: { redirect_uris: [config.redirectUri] as [string], scope } }),
      actorResolver: this.#actors,
      ...(host.fetch ? { fetch: host.fetch } : {}),
      createSessionId: () => crypto.randomUUID(),
      stores: {
        sessions: {
          async get(id) {
            const sealed = kv.get<Sealed>(`session:${id}`);
            return sealed ? (JSON.parse(await host.open(sealed)) as StoredSession) : undefined;
          },
          async set(id, session) {
            kv.put(`session:${id}`, await host.seal(JSON.stringify(session)));
          },
          delete(id) {
            kv.delete(`session:${id}`);
          },
          clear() {},
        },
        states: {
          async get(id) {
            const s = (kv.get<Record<string, PendingState>>("states") ?? {})[id];
            return s && s.expiresAt > Date.now() ? (JSON.parse(await host.open(s.sealed)) as StoredState) : undefined;
          },
          async set(id, state) {
            const now = Date.now();
            const states = Object.fromEntries(Object.entries(kv.get<Record<string, PendingState>>("states") ?? {}).filter(([, s]) => s.expiresAt > now));
            states[id] = { sealed: await host.seal(JSON.stringify(state)), scope, expiresAt: Math.min(state.expiresAt, now + CONNECT_TTL_MS) };
            kv.put("states", states);
          },
          delete(id) {
            const states = kv.get<Record<string, PendingState>>("states") ?? {};
            delete states[id];
            kv.put("states", states);
          },
          clear() {},
        },
      },
    });
    this.#clients.set(scope, client);
    return client;
  }

  #connection(): Connection | undefined {
    return this.#kv.get<Connection>("connected");
  }

  /** The sign-in gone: the PDS stopped accepting it, or the user disconnected. Settings shows Connect again. */
  #forget() {
    const c = this.#connection();
    if (c) this.#kv.delete(`session:${c.session}`);
    this.#kv.delete("connected");
  }

  summary(): AtprotoSummary {
    const c = this.#connection();
    return {
      configured: !!this.#host.client,
      linked: this.#kv.get<AtprotoLink>("linked") ?? null,
      connected: c ? { did: c.did, ...(c.handle ? { handle: c.handle } : {}), at: c.at, scope: c.scope } : null,
      apps: this.#kv.get<Record<string, AtprotoPolicy>>("policies") ?? {},
    };
  }

  /** What the user's assistant-ui account links now, from the token of a request they made (written when it changes). */
  link(user: string, linked: AtprotoLink | null) {
    this.#bind(user);
    const had = this.#kv.get<AtprotoLink>("linked");
    if (JSON.stringify(had ?? null) === JSON.stringify(linked)) return;
    if (linked) this.#kv.put("linked", linked);
    else this.#kv.delete("linked");
  }

  /**
   * Starts a sign-in: the PDS's authorization URL, asking for what every app the user allowed needs, and `add` (an app
   * being allowed now). The account is `identifier` (a handle or DID the user typed), else the one connected, else the
   * one their assistant-ui account links.
   */
  /** An app's ceiling as this host takes it: without spaces unless the app is in the spaces pilot. */
  #inPilot(app: string | undefined, ceiling: AtprotoInfo): AtprotoInfo {
    if (!ceiling.spaces || (app && this.#host.spacesPilot?.(app))) return ceiling;
    const { spaces: _, ...rest } = ceiling;
    return rest;
  }

  async startConnect(user: string, redirectUri: string, opts: { identifier?: string; add?: AtprotoInfo; app?: string } = {}): Promise<{ url: string } | AtprotoRefused> {
    this.#bind(user);
    try {
      const identifier = (opts.identifier?.trim().replace(/^@/, "") || undefined) ?? this.#connection()?.did ?? this.#kv.get<AtprotoLink>("linked")?.did;
      if (!identifier) throw refusal("bad-request", "Enter your Atmosphere handle, like alice.bsky.social.");
      if (!isValidDid(identifier) && !isValidHandle(identifier.toLowerCase())) throw refusal("bad-request", "That isn't a handle or a DID.");
      const allowed = Object.entries(this.#kv.get<Record<string, AtprotoPolicy>>("policies") ?? {}).flatMap(([app, p]) => (p.allowed ? [this.#inPilot(app, p)] : []));
      const scope = scopeFor([...allowed, ...(opts.add ? [this.#inPilot(opts.app, opts.add)] : [])]);
      const client = this.#client(scope);
      const { url } = await client.authorize({ target: { type: "account", identifier: (isValidDid(identifier) ? identifier : identifier.toLowerCase()) as never }, redirectUri, scope });
      return { url: url.toString() };
    } catch (e) {
      if (e instanceof OAuthResolverError) return { refused: "bad-request", message: "appOS couldn't find that Atmosphere account. Check the handle." };
      if (e instanceof OAuthResponseError) return { refused: "unavailable", message: `The Atmosphere account's server refused the sign-in: ${e.message.slice(0, 200)}` };
      return asRefused(e);
    }
  }

  /** Finishes a sign-in with the query the PDS sent the browser back with (code, state, iss, or an error). */
  async finishConnect(user: string, params: URLSearchParams): Promise<AtprotoWho | AtprotoRefused> {
    this.#bind(user);
    try {
      const pending = (this.#kv.get<Record<string, PendingState>>("states") ?? {})[params.get("state") ?? ""];
      if (!pending || pending.expiresAt < Date.now()) throw refusal("bad-request", "That sign-in expired or isn't this account's. Connect again.");
      const { session } = await this.#client(pending.scope).callback(params);
      const before = this.#connection();
      const resolved = await this.#actors.resolve(session.did).catch(() => undefined);
      const handle = resolved && resolved.handle !== "handle.invalid" ? resolved.handle : undefined;
      this.#kv.put("connected", { did: session.did, ...(handle ? { handle } : {}), at: Date.now(), scope: pending.scope, session: session.sessionId } satisfies Connection);
      // The sign-in before this one (fewer grants, or another account): ended at its PDS, best effort.
      if (before && before.session !== session.sessionId) await this.#client(before.scope).revoke(before.session).catch(() => this.#kv.delete(`session:${before.session}`));
      return { did: session.did, ...(handle ? { handle } : {}) };
    } catch (e) {
      if (e instanceof OAuthCallbackError) return { refused: "bad-request", message: e.message.slice(0, 300) };
      if (e instanceof OAuthResponseError || e instanceof OAuthResolverError) return { refused: "unavailable", message: `The sign-in didn't finish: ${e.message.slice(0, 200)}` };
      return asRefused(e);
    }
  }

  /** Disconnects: the PDS ends appOS's session (best effort), and it is gone from here either way. */
  async disconnect(): Promise<{ revoked: boolean }> {
    const c = this.#connection();
    let revoked = false;
    if (c && this.#host.client) revoked = await this.#client(c.scope).revoke(c.session).then(() => true, () => false);
    this.#forget();
    return { revoked };
  }

  /** Sets (or with null, forgets: ask again) each app's decision. */
  setPolicies(user: string, patch: Record<string, AtprotoPolicy | null>) {
    this.#bind(user);
    const all = this.#kv.get<Record<string, AtprotoPolicy>>("policies") ?? {};
    for (const [did, p] of Object.entries(patch)) {
      if (p) all[did] = p;
      else delete all[did];
    }
    this.#kv.put("policies", all);
  }

  /**
   * One call of an app's: checked against what the app declares and what the user allowed it, then made with the
   * user's session. whoami answers from the connected account, or the one their assistant-ui account links.
   */
  async call(caller: AtprotoCaller, request: AtprotoCall): Promise<AtprotoResult> {
    try {
      if (!this.#host.client) throw refusal("not-configured");
      if (!caller.declared) throw refusal("not-declared");
      const declared = this.#inPilot(caller.app, caller.declared);
      const c = this.#connection();
      const linked = this.#kv.get<AtprotoLink>("linked");
      const isWhoami = (request as { whoami?: unknown }).whoami === true;
      if (!c && !(isWhoami && linked)) throw refusal("not-connected");
      const policy = (this.#kv.get<Record<string, AtprotoPolicy>>("policies") ?? {})[caller.app];
      if (!policy) throw refusal("ask");
      if (!policy.allowed) throw refusal("denied");
      if (isWhoami) {
        const who = c ?? linked!;
        return { whoami: { did: who.did, ...(who.handle ? { handle: who.handle } : {}) } };
      }
      // Outside the declaration: the app may never. Declared but not in what the user allowed (a newer build asks for
      // more): the user is asked again.
      checkRequest(request, declared, c!.did);
      let req;
      try {
        req = checkRequest(request, ceilingOf(declared, policy), c!.did);
      } catch (e) {
        throw e instanceof AtprotoRefusal && e.code === "scope" ? refusal("ask", "This app now asks for more of the Atmosphere account than the user allowed. Ask again with appos.permissions.request(\"atproto\").") : e;
      }
      if (!scopeCovers(c!.scope, req.needs)) throw refusal("more-scope");
      return { ok: await this.#send(c!, req) };
    } catch (e) {
      return asRefused(e);
    }
  }

  async #send(c: Connection, req: ReturnType<typeof checkRequest>): Promise<AtprotoAnswer> {
    let res: Response;
    try {
      const session = await this.#client(c.scope).restore(c.session);
      res = await session.handle(req.path, { method: req.method, headers: req.headers, ...(req.body !== null ? { body: req.body } : {}) });
    } catch (e) {
      // The account moved to a PDS behind another authorization server: the library's refresh refuses the old issuer
      // with a plain TypeError, keeps the session, and would refuse it again on every call. Like a revoked grant, the
      // session is over: the person connects again, at their new host.
      const movedHost = e instanceof TypeError && e.message.startsWith("issuer mismatch");
      if (e instanceof TokenRefreshError || e instanceof TokenRevokedError || e instanceof TokenInvalidError || movedHost) {
        this.#forget();
        throw refusal("reconnect");
      }
      if (e instanceof AtprotoRefusal) throw e;
      throw refusal("unavailable");
    }
    // The library already refreshed and tried again: the PDS saying invalid_token now means it no longer takes this
    // session. Only the PDS's own word counts: a proxied service's 401 (an app's declared service answering as it
    // likes) goes back to the app as its answer, and the session stays.
    const proxied = "atproto-proxy" in req.headers;
    if (res.status === 401 && !proxied && /error="invalid_token"/.test(res.headers.get("www-authenticate") ?? "")) {
      await res.body?.cancel().catch(() => {});
      this.#forget();
      throw refusal("reconnect");
    }
    const bytes = await readResponseCapped(res, MAX_ATPROTO_ANSWER);
    if (!bytes) throw refusal("too-large");
    const text = new TextDecoder().decode(bytes);
    if (res.status === 403 && !proxied && /"error"\s*:\s*"(ScopeMissingError|InsufficientScope)"/.test(text)) throw refusal("more-scope");
    const headers: Record<string, string> = {};
    for (const h of ANSWER_HEADERS) {
      const v = res.headers.get(h);
      if (v) headers[h] = v;
    }
    return { status: res.status, headers, body: text };
  }
}

/**
 * A confidential client's metadata document for `scope`, as a PDS's authorization server reads it at the client_id
 * (scopeOfClientPath gives a request path's scope): public keys only.
 */
export function atprotoClientMetadata(config: Extract<AtprotoClientConfig, { kind: "confidential" }>, scope: string) {
  return buildClientMetadata(clientMetadataInput(config.origin, config.redirectOrigins, scope) as Parameters<typeof buildClientMetadata>[0], new Keyset([config.key]));
}

/** A policy as the shell sends it, or undefined; null forgets it. */
export function parseAtprotoPolicy(v: unknown): AtprotoPolicy | null | undefined {
  if (v === null) return null;
  const p = v as { allowed?: unknown } | undefined;
  if (typeof p?.allowed !== "boolean") return undefined;
  const info = parseAtproto(v);
  return info ? { allowed: p.allowed, ...info } : undefined;
}
