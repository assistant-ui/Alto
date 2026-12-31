// The person's Atmosphere account (an AT Protocol account, such as Bluesky's), a provider of Alto's connections
// (workers/cloud/integrations/connections/connections.ts). An app uses it within the scopes it declares and the person
// allowed, in atproto's own permission syntax (packages/app-bundle/src/swbn/manifest.ts AtprotoScope): it adds, changes
// and deletes records of its collections in the person's own repo (repo:), uploads blobs of its types (blob:), and calls
// the methods it names at other services through the person's server (rpc:), or all that a permission set its
// namespace's owner publishes holds (include:, atproto-sets.ts). Nothing else on their server is in reach: no reads of
// the PDS itself, no account or identity changes.
//
// That holds twice. `check` lets only those calls through, and the sign-in asks the person's server for no more than
// the apps they allowed declare (atproto-client.ts signInScope), so a token Alto holds can't do more either. An app the
// person allows that needs more makes Alto ask their server again ("approve"), and that sign-in replaces the last.
//
// Each person's account is on a server of their own (their PDS), found from their handle, so there is no client to
// register ahead: Alto is a public OAuth client whose metadata each shell origin serves at /atproto-client.json
// (workers/cloud/integrations/connections/atproto-client.ts). Sign-ins are bound to a key that stays in the account (DPoP), and a PDS ends a public
// client's sign-in after two weeks: the person connects again.
//
// The OAuth client is @atcute/oauth-node-client (PAR, PKCE, DPoP with server nonces, refresh), over web crypto and
// fetch. No Workers imports here.
import { OAuthCallbackError, OAuthClient, OAuthResolverError, TokenInvalidError, TokenRefreshError, TokenRevokedError, type StoredSession, type StoredState } from "@atcute/oauth-node-client";
import {
  CompositeDidDocumentResolver,
  CompositeHandleResolver,
  DohJsonHandleResolver,
  LocalActorResolver,
  PlcDidDocumentResolver,
  WebDidDocumentResolver,
  WellKnownHandleResolver,
} from "@atcute/identity-resolver";
import type { ScopePermissions } from "@atproto/oauth-scopes";
import { OWN_SERVER_METHOD, atprotoScope, parseAtproto } from "../../../../packages/app-bundle/src/swbn/manifest";
import { atprotoClientMetadata, signInScope } from "./atproto-client";
import { permissionsOf, servicesOf } from "./atproto-sets";
import { log } from "../../platform/log";
import { ANSWER_MS, CONNECT_TTL_MS, MAX_BLOB, MAX_REQUEST_BODY, PROVIDER_REFUSALS, Refusal, SIGN_IN_MS, noAnswer, type CheckedRequest, type ProviderSession, type Provider, type RefusalCode, type SessionStore, type Who } from "./connections";

const REFUSALS = PROVIDER_REFUSALS.atproto;

const refusal = (code: RefusalCode, message = REFUSALS[code]) => new Refusal(code, message);

/** The repo's writes, and the actions each needs of a repo scope: putRecord makes the record when there is none. */
const WRITES = { "com.atproto.repo.createRecord": ["create"], "com.atproto.repo.putRecord": ["create", "update"], "com.atproto.repo.deleteRecord": ["delete"] } as const;
/**
 * Methods the person's server runs itself, checking the sign-in's grant at a service other than the one the call names
 * (registerPush: its body's serviceDid) or writing its own data whatever it names (the preferences): an app holds
 * each service the sign-in has the method at, or it would use another app's. The server's routes ignore case, so
 * these are spelled only as they are.
 */
const RUN_BY_PDS = ["app.bsky.actor.getPreferences", "app.bsky.actor.putPreferences", "app.bsky.notification.registerPush", "app.bsky.notification.unregisterPush"];
const UPLOAD = "com.atproto.repo.uploadBlob";
const XRPC = /^\/xrpc\/([a-zA-Z][a-zA-Z0-9.-]{2,316})$/;
const ANSWER_HEADERS = ["content-type", "ratelimit-limit", "ratelimit-remaining", "ratelimit-reset", "retry-after"];
/** What a sign-in from before Alto asked per app holds (atproto-client.ts). */
const LEGACY_SCOPES = ["repo:*"];

/** A request's own header, as an app sent it ({ name: value }). */
const headerOf = (headers: unknown, name: string): string | undefined => {
  if (!headers || typeof headers !== "object") return undefined;
  const v = Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1];
  return typeof v === "string" ? v : undefined;
};

/**
 * The request as Alto sends it to the PDS of `who`, if `scopes` (AtprotoScope each) allow it and the person's sign-in
 * covers it:
 * - a POST of createRecord, putRecord or deleteRecord for a collection of a repo: scope. Alto names the repo itself,
 *   the person's own, and sends the body it read, not the app's text, so the server sees exactly what was checked.
 * - a POST of uploadBlob, its body the blob's bytes, of a type a blob: scope names, MAX_BLOB at most.
 * - any other method an rpc: scope (or an included set's) names: a GET, or a POST of JSON, sent on to the service it
 *   names (atproto-proxy). An app that may call the method at more than one service names the one in atproto-proxy.
 * Allowed for the app but not yet asked of the person's server: "approve".
 */
async function checkRequest(req: unknown, scopes: readonly string[], who: Who, f: typeof fetch): Promise<CheckedRequest> {
  const r = req as { method?: unknown; url?: unknown; headers?: unknown; body?: unknown } | null;
  if (!r || typeof r !== "object" || typeof r.url !== "string" || r.url.length > 2048 || !URL.canParse(r.url)) throw refusal("bad-request", "Send { method, url, body }: url is a full https URL on the Atmosphere account's server.");
  const url = new URL(r.url);
  const pds = new URL(who.url ?? "https://invalid.invalid");
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || url.hostname !== pds.hostname) throw refusal("host", `${REFUSALS.host} It is ${pds.hostname}.`);
  const nsid = XRPC.exec(url.pathname)?.[1];
  if (!nsid) throw refusal("scope", `${REFUSALS.scope} It doesn't send ${url.pathname.slice(0, 120)}.`);
  const method = (typeof r.method === "string" ? r.method : "GET").toUpperCase();
  const [own, held] = await Promise.all([permissionsOf(scopes, f), permissionsOf(who.scopes ?? LEGACY_SCOPES, f)]);
  const [app, signIn] = [own.may, held.may];
  /** Throws unless the app may (`what`, as it would declare it), and the sign-in has it. */
  const allowed = (may: (p: ScopePermissions) => boolean, what: string) => {
    if (!may(app)) throw refusal("scope", `This app may not do that: it doesn't declare ${what.slice(0, 200)} in alto.connections.atproto, or the user allowed it before it did (they allow it again in Alto Settings).`);
    if (!may(signIn)) throw refusal("approve");
  };
  if (Object.hasOwn(WRITES, nsid)) {
    if (url.search) throw refusal("bad-request", `${nsid} takes no query.`);
    if (method !== "POST") throw refusal("bad-request", "Publishing is a POST.");
    if (typeof r.body !== "string" || new TextEncoder().encode(r.body).length > MAX_REQUEST_BODY) throw refusal("bad-request", "body is a JSON string, 1 MB at most.");
    let input: Record<string, unknown> | undefined;
    try {
      const v = JSON.parse(r.body) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) input = v as Record<string, unknown>;
    } catch {}
    if (!input) throw refusal("bad-request", "body is a JSON object.");
    if (input.repo !== undefined && input.repo !== who.id) throw refusal("bad-request", "Alto publishes to the person's own repo. Leave repo out.");
    const collection = typeof input.collection === "string" ? input.collection.slice(0, 317) : "";
    const actions = WRITES[nsid as keyof typeof WRITES];
    allowed((p) => actions.every((action) => p.allowsRepo({ collection: collection as never, action })), `repo:${collection}?${actions.map((a) => `action=${a}`).join("&")}`);
    return { method: "POST", url, headers: new Headers({ "content-type": "application/json" }), body: JSON.stringify({ ...input, repo: who.id }) };
  }
  if (nsid === UPLOAD) {
    if (method !== "POST" || url.search) throw refusal("bad-request", `${UPLOAD} is a POST with the blob's bytes as its body.`);
    const body = r.body instanceof ArrayBuffer ? r.body : ArrayBuffer.isView(r.body) ? new Uint8Array(r.body.buffer, r.body.byteOffset, r.body.byteLength).slice().buffer : undefined;
    if (!body) throw refusal("bad-request", `${UPLOAD}'s body is the blob's bytes (a Blob, an ArrayBuffer or a typed array).`);
    if (body.byteLength > MAX_BLOB) throw refusal("bad-request", `A blob is ${MAX_BLOB >> 20} MB at most.`);
    const mime = (headerOf(r.headers, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/.test(mime)) throw refusal("bad-request", "Name the blob's type in content-type, such as image/jpeg.");
    allowed((p) => p.allowsBlob({ mime }), `blob:${mime}`);
    return { method: "POST", url, headers: new Headers({ "content-type": mime }), body };
  }
  // Its own server's other methods run there, whatever service the call names: a permission set may still list them.
  if (OWN_SERVER_METHOD.test(nsid)) throw refusal("scope", `${REFUSALS.scope} ${nsid.slice(0, 120)} is a method of the account's own server.`);
  if (method !== "GET" && method !== "POST") throw refusal("bad-request", "A method of another service is a GET (a query) or a POST (a procedure).");
  // The service: the app's own choice, else the one service its scopes allow the method at.
  const services = [...new Set(scopes.flatMap((s) => {
    const a = atprotoScope(s);
    return a && (a.kind === "rpc" || a.kind === "include") && a.aud ? [a.aud] : [];
  }))].filter((aud) => app.allowsRpc({ lxm: nsid as never, aud: aud as never }));
  const proxy = headerOf(r.headers, "atproto-proxy") ?? (services.length === 1 ? services[0] : undefined);
  if (!proxy) throw refusal(services.length ? "bad-request" : "scope", services.length ? `This app may call ${nsid} at more than one service: name one in atproto-proxy.` : `This app may not call ${nsid.slice(0, 120)}: it declares no rpc:${nsid.slice(0, 120)}?aud=<service> in alto.connections.atproto, or the user allowed it before it did.`);
  allowed((p) => p.allowsRpc({ lxm: nsid as never, aud: proxy as never }), `rpc:${nsid}?aud=${proxy}`);
  const byPds = RUN_BY_PDS.find((m) => m.toLowerCase() === nsid.toLowerCase());
  if (byPds && byPds !== nsid) throw refusal("bad-request", `Spell it ${byPds}.`);
  if (byPds) {
    const elsewhere = servicesOf(held.scopes, nsid).filter((aud) => aud === "*" || !app.allowsRpc({ lxm: nsid as never, aud: aud as never }));
    if (elsewhere.length) throw refusal("scope", `${nsid} runs on the account's own server, where the sign-in has it for another app too (${elsewhere[0]!.slice(0, 120)}). This app may call it only where it declares every service the sign-in has it at.`);
  }
  const headers = new Headers({ "atproto-proxy": proxy });
  if (method === "GET") {
    if (r.body !== undefined && r.body !== null) throw refusal("bad-request", "GET has no body.");
    return { method, url, headers, body: null };
  }
  if (typeof r.body !== "string" || new TextEncoder().encode(r.body).length > MAX_REQUEST_BODY) throw refusal("bad-request", "body is a JSON string, 1 MB at most.");
  headers.set("content-type", "application/json");
  return { method, url, headers, body: r.body };
}

/**
 * The sign-in as the account's "token" row holds it, and one under way in its "states" row: each with the client it is
 * of, by its shell origin and the scope it asked for (signInScope; none for one from before Alto asked per app).
 */
interface Kept {
  origin: string;
  scope?: string;
  session: StoredSession;
}
interface Pending {
  origin: string;
  scope?: string;
  state: StoredState;
}

/** Marks a call's own request on its way through the library, so send() knows whether it went out. Never sent on. */
const CALL = "x-alto-call";

/** One person's sign-in: @atcute's client over the account's two sealed rows. */
function session(store: SessionStore, egress: typeof fetch): ProviderSession {
  /** The calls whose request went out (CALL). */
  const out = new Set<string>();
  /** Each request within its limit, its answer's body too: a call as any connection's, all else as part of a sign-in. */
  const f: typeof fetch = (input, init) => {
    const req = new Request(input, init);
    const call = req.headers.get(CALL);
    if (call) out.add(call);
    req.headers.delete(CALL);
    const limit = AbortSignal.timeout(call ? ANSWER_MS : SIGN_IN_MS);
    return egress(req, { signal: AbortSignal.any([req.signal, limit]) });
  };
  const actors = new LocalActorResolver({
    handleResolver: new CompositeHandleResolver({ methods: { dns: new DohJsonHandleResolver({ dohUrl: "https://cloudflare-dns.com/dns-query", fetch: f }), http: new WellKnownHandleResolver({ fetch: f }) } }),
    didDocumentResolver: new CompositeDidDocumentResolver({ methods: { plc: new PlcDidDocumentResolver({ fetch: f }), web: new WebDidDocumentResolver({ fetch: f }) } }),
  });
  const kept = async () => JSON.parse((await store.get("token")) ?? "null") as Kept | null;
  const pending = async () => {
    const all = JSON.parse((await store.get("states")) ?? "{}") as Record<string, Pending>;
    const now = Date.now();
    return Object.fromEntries(Object.entries(all).filter(([, p]) => p.state.expiresAt > now));
  };
  const clients = new Map<string, OAuthClient>();
  /**
   * The client of one shell origin and scope: each origin is its own client_id, since a client's redirect is on its own
   * origin, and each scope too (atproto-client.ts clientScopeOf).
   */
  const client = (origin: string, scope: string | undefined) => {
    const key = `${origin} ${scope ?? ""}`;
    let c = clients.get(key);
    if (!c) clients.set(key, (c = newClient(origin, scope, f)));
    return c;
  };
  /** `ending`: a sign-in taken out of the row, for the client that ends it. */
  const newClient = (origin: string, scope: string | undefined, via: typeof fetch, ending?: StoredSession) =>
    new OAuthClient({
      metadata: atprotoClientMetadata(origin, scope),
      actorResolver: actors,
      fetch: via,
      stores: {
        // One sign-in per person: the row is it, whatever id (the DID) the library names it by.
        sessions: {
          get: async () => ending ?? (await kept())?.session,
          set: async (_id, s) => store.put("token", JSON.stringify({ origin, ...(scope ? { scope } : {}), session: s } satisfies Kept)),
          delete: () => (ending ? (ending = undefined) : store.delete("token")),
          clear() {},
        },
        states: {
          async get(id) {
            const all = await pending();
            return Object.hasOwn(all, id) ? all[id]!.state : undefined;
          },
          async set(id, state) {
            await store.put("states", JSON.stringify({ ...(await pending()), [id]: { origin, ...(scope ? { scope } : {}), state: { ...state, expiresAt: Math.min(state.expiresAt, Date.now() + CONNECT_TTL_MS) } } satisfies Pending }));
          },
          async delete(id) {
            const all = await pending();
            delete all[id];
            await store.put("states", JSON.stringify(all));
          },
          clear() {},
        },
      },
    });
  const notRenewed = () => refusal("unavailable", "Alto's Atmosphere sign-in couldn't be checked or refreshed just now. Try again.");
  const self: ProviderSession = {
    async start(redirectUri, account, scopes) {
      const origin = new URL(redirectUri).origin;
      // A client_id is a public https URL a PDS fetches: nothing to connect from a local or http page.
      if (!origin.startsWith("https://") || redirectUri !== atprotoClientMetadata(origin).redirect_uris[0]) throw refusal("not-configured");
      const identifier = account.trim().replace(/^@/, "").toLowerCase();
      if (!/^(did:[a-z]+:[a-zA-Z0-9._:%-]{1,512}|(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?)$/.test(identifier)) {
        throw refusal("bad-request", "Enter your Atmosphere handle, like alice.bsky.social.");
      }
      try {
        const scope = signInScope(scopes);
        return (await client(origin, scope).authorize({ target: { type: "account", identifier: identifier as never }, redirectUri, scope })).url.href;
      } catch (e) {
        if (e instanceof Refusal) throw e;
        if (e instanceof OAuthResolverError) throw refusal("bad-request", "Alto couldn't find that Atmosphere account just now. Check the handle, or try again.");
        throw refusal("unavailable", `The sign-in didn't start: ${e instanceof Error ? e.message.slice(0, 200) : "no answer"}`);
      }
    },
    async finish(query) {
      const all = await pending();
      const state = query.get("state") ?? "";
      const p = Object.hasOwn(all, state) ? all[state] : undefined;
      if (!p) throw refusal("bad-request", "That Atmosphere sign-in expired or isn't this account's. Connect again.");
      try {
        const before = await kept();
        const { session: s } = await client(p.origin, p.scope).callback(query);
        // The sign-in it replaces ends where it was made: Alto keeps one, and holds no token it won't use.
        if (before && before.session.tokenSet.access_token !== (await kept())?.session.tokenSet.access_token) {
          void self.end(Promise.resolve(JSON.stringify(before)), AbortSignal.timeout(SIGN_IN_MS)).then((failed) => failed && log("atproto-replaced-unrevoked", { failed }));
        }
        const [info, actor] = await Promise.all([s.getTokenInfo(false), actors.resolve(s.did).catch(() => undefined)]);
        const handle = actor && actor.handle !== "handle.invalid" ? actor.handle : undefined;
        return { login: handle ?? s.did, id: s.did, url: new URL(info.aud).origin, scopes: p.scope?.split(" ").slice(1) ?? [] };
      } catch (e) {
        if (e instanceof Refusal) throw e;
        if (e instanceof OAuthCallbackError) throw refusal("bad-request", `The sign-in didn't finish: ${e.message.slice(0, 200)}`);
        throw refusal("unavailable", `The sign-in didn't finish: ${e instanceof Error ? e.message.slice(0, 200) : "no answer"}`);
      }
    },
    async send(req) {
      const k = await kept();
      if (!k) throw refusal("not-connected");
      let res: Response;
      const call = crypto.randomUUID();
      const headers = new Headers(req.headers);
      headers.set(CALL, call);
      try {
        const s = await client(k.origin, k.scope).restore(k.session.tokenSet.sub);
        res = await s.handle(`${req.url.pathname}${req.url.search}`, { method: req.method, headers, body: req.body });
        out.delete(call);
      } catch (e) {
        // The library renews the sign-in in restore() and again in handle(), before the call goes out: only one that went
        // out may have gone through.
        const sent = out.delete(call);
        // The sign-in is over: it ran out, was revoked, or the account moved behind another authorization server
        // (the library's refresh refuses the old issuer with a plain TypeError and would on every call).
        const moved = e instanceof TypeError && e.message.startsWith("issuer mismatch");
        if (e instanceof TokenRefreshError || e instanceof TokenRevokedError || e instanceof TokenInvalidError || moved) throw refusal("reconnect");
        if (e instanceof Refusal) throw e;
        throw sent ? noAnswer(req.method) : notRenewed();
      }
      // The library asked for a new token first. It took the sign-in out of the row if the server refused that, or the new
      // token: the PDS no longer takes it.
      if (res.status === 401 && /error="invalid_token"/.test(res.headers.get("www-authenticate") ?? "")) {
        await res.body?.cancel().catch(() => {});
        if (store.row("token") === undefined) throw refusal("reconnect");
        // Still there: the renewal got no answer, or the account moved to another server, which that says nothing of.
        const { sub, aud } = k.session.tokenSet;
        const now = await actors.resolve(sub).catch(() => undefined);
        throw now && new URL(now.pds).origin !== new URL(aud).origin ? refusal("reconnect") : notRenewed();
      }
      return res;
    },
    async end(taken, signal) {
      const k = JSON.parse((await taken) ?? "null") as Kept | null;
      if (!k) return "unreadable";
      // revoke() keeps every failure to itself, so a client of its own watches the one POST it makes (sent again when
      // the server wants another DPoP nonce): none is made to a server that names no revocation endpoint.
      let failed: string | undefined = "not asked";
      const watched: typeof fetch = async (input, init) => {
        const req = new Request(input, init);
        if (req.method !== "POST") return f(req);
        failed = "unreachable";
        const res = await f(req);
        failed = res.ok ? undefined : `status ${res.status}`;
        return res;
      };
      await newClient(k.origin, k.scope, watched, k.session).revoke(k.session.tokenSet.sub, { signal });
      return failed;
    },
  };
  return self;
}

/** The Atmosphere account's row of the provider table (workers/cloud/integrations/connections/providers.ts). */
export const atproto: Provider = {
  id: "atproto",
  label: "Atmosphere account",
  scopesOf: (list) => parseAtproto({ scopes: list })?.scopes ?? [],
  refusals: REFUSALS,
  check: checkRequest,
  answerHeader: (name) => ANSWER_HEADERS.includes(name),
  session: (store, _env, f) => session(store, f),
};
