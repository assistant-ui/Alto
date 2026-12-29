// The person's Atmosphere account (an AT Protocol account, such as Bluesky's), a provider of Alto's connections
// (workers/cloud/integrations/connections/connections.ts). An app publishes through it: it adds, changes and deletes records
// of the collections it declares, in the person's own repo. Nothing else on their server is in reach of an app: no
// reads, no DMs, no account or identity changes, no calls passed on to other services.
//
// That holds twice. `check` lets only those three calls through, and the sign-in itself asks the person's server for
// no more than writing records (workers/cloud/integrations/connections/atproto-client.ts), so a token Alto holds can't do more either.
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
import { parseAtproto } from "../../../../packages/app-bundle/src/swbn/manifest";
import { atprotoClientMetadata } from "./atproto-client";
import { ANSWER_MS, CONNECT_TTL_MS, MAX_REQUEST_BODY, PROVIDER_REFUSALS, Refusal, SIGN_IN_MS, noAnswer, type CheckedRequest, type ProviderSession, type Provider, type RefusalCode, type SessionStore, type Who } from "./connections";

const REFUSALS = PROVIDER_REFUSALS.atproto;

const refusal = (code: RefusalCode, message = REFUSALS[code]) => new Refusal(code, message);

/** Everything an app may call: writes to the repo. Each takes a JSON object naming one collection. */
const WRITES = /^\/xrpc\/com\.atproto\.repo\.(createRecord|putRecord|deleteRecord)$/;
const ANSWER_HEADERS = ["content-type", "ratelimit-limit", "ratelimit-remaining", "ratelimit-reset", "retry-after"];

/**
 * The request as Alto sends it to the PDS of `who`, if `scopes` ("repo:<collection>" each) allow it: a POST of
 * createRecord, putRecord or deleteRecord for one of those collections. Alto names the repo itself, the person's
 * own, and sends the body it read, not the app's text, so the server sees exactly what was checked.
 */
function checkRequest(req: unknown, scopes: readonly string[], who: Who): CheckedRequest {
  const r = req as { method?: unknown; url?: unknown; body?: unknown } | null;
  if (!r || typeof r !== "object" || typeof r.url !== "string" || r.url.length > 2048 || !URL.canParse(r.url)) throw refusal("bad-request", "Send { method, url, body }: url is a full https URL on the Atmosphere account's server.");
  const url = new URL(r.url);
  const pds = new URL(who.url ?? "https://invalid.invalid");
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || url.hostname !== pds.hostname) throw refusal("host", `${REFUSALS.host} It is ${pds.hostname}.`);
  if (!WRITES.test(url.pathname) || url.search) throw refusal("scope", `${REFUSALS.scope} It doesn't send ${`${url.pathname}${url.search}`.slice(0, 120)}.`);
  if ((typeof r.method === "string" ? r.method : "GET").toUpperCase() !== "POST") throw refusal("bad-request", "Publishing is a POST.");
  if (typeof r.body !== "string" || new TextEncoder().encode(r.body).length > MAX_REQUEST_BODY) throw refusal("bad-request", "body is a JSON string, 1 MB at most.");
  let input: Record<string, unknown> | undefined;
  try {
    const v = JSON.parse(r.body) as unknown;
    if (v && typeof v === "object" && !Array.isArray(v)) input = v as Record<string, unknown>;
  } catch {}
  if (!input) throw refusal("bad-request", "body is a JSON object.");
  if (input.repo !== undefined && input.repo !== who.id) throw refusal("bad-request", "Alto publishes to the person's own repo. Leave repo out.");
  const collection = typeof input.collection === "string" ? input.collection : "";
  if (!scopes.includes(`repo:${collection}`)) throw refusal("scope", `This app may not publish ${collection.slice(0, 120) || "that"}: it doesn't declare repo:${collection.slice(0, 120)} in alto.connections.atproto, or the user allowed it before it did (they allow it again in Alto Settings).`);
  return { method: "POST", url, headers: new Headers({ "content-type": "application/json" }), body: JSON.stringify({ ...input, repo: who.id }) };
}

/** The sign-in as the account's "token" row holds it, and one under way in its "states" row: each with the shell origin whose client it is. */
interface Kept {
  origin: string;
  session: StoredSession;
}
interface Pending {
  origin: string;
  state: StoredState;
}

/** One person's sign-in: @atcute's client over the account's two sealed rows. */
function session(store: SessionStore, egress: typeof fetch): ProviderSession {
  /** Each request within its limit, its answer's body too: a call as any connection's, all else as part of a sign-in. */
  const f: typeof fetch = (input, init) => {
    const req = new Request(input, init);
    const limit = AbortSignal.timeout(WRITES.test(new URL(req.url).pathname) ? ANSWER_MS : SIGN_IN_MS);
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
  /** The client of one shell origin: each origin is its own client_id, since a client's redirect is on its own origin. */
  const client = (origin: string) => {
    let c = clients.get(origin);
    if (!c) clients.set(origin, (c = newClient(origin, f)));
    return c;
  };
  /** `ending`: a sign-in taken out of the row, for the client that ends it. */
  const newClient = (origin: string, via: typeof fetch, ending?: StoredSession) =>
    new OAuthClient({
      metadata: atprotoClientMetadata(origin),
      actorResolver: actors,
      fetch: via,
      stores: {
        // One sign-in per person: the row is it, whatever id (the DID) the library names it by.
        sessions: {
          get: async () => ending ?? (await kept())?.session,
          set: async (_id, s) => store.put("token", JSON.stringify({ origin, session: s } satisfies Kept)),
          delete: () => (ending ? (ending = undefined) : store.delete("token")),
          clear() {},
        },
        states: {
          get: async (id) => (await pending())[id]?.state,
          async set(id, state) {
            await store.put("states", JSON.stringify({ ...(await pending()), [id]: { origin, state: { ...state, expiresAt: Math.min(state.expiresAt, Date.now() + CONNECT_TTL_MS) } } satisfies Pending }));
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
  return {
    async start(redirectUri, account) {
      const origin = new URL(redirectUri).origin;
      // A client_id is a public https URL a PDS fetches: nothing to connect from a local or http page.
      if (!origin.startsWith("https://") || redirectUri !== atprotoClientMetadata(origin).redirect_uris[0]) throw refusal("not-configured");
      const identifier = account.trim().replace(/^@/, "").toLowerCase();
      if (!/^(did:[a-z]+:[a-zA-Z0-9._:%-]{1,512}|(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?)$/.test(identifier)) {
        throw refusal("bad-request", "Enter your Atmosphere handle, like alice.bsky.social.");
      }
      try {
        return (await client(origin).authorize({ target: { type: "account", identifier: identifier as never }, redirectUri })).url.href;
      } catch (e) {
        if (e instanceof Refusal) throw e;
        if (e instanceof OAuthResolverError) throw refusal("bad-request", "Alto couldn't find that Atmosphere account just now. Check the handle, or try again.");
        throw refusal("unavailable", `The sign-in didn't start: ${e instanceof Error ? e.message.slice(0, 200) : "no answer"}`);
      }
    },
    async finish(query) {
      const p = (await pending())[query.get("state") ?? ""];
      if (!p) throw refusal("bad-request", "That Atmosphere sign-in expired or isn't this account's. Connect again.");
      try {
        const { session: s } = await client(p.origin).callback(query);
        const [info, actor] = await Promise.all([s.getTokenInfo(false), actors.resolve(s.did).catch(() => undefined)]);
        const handle = actor && actor.handle !== "handle.invalid" ? actor.handle : undefined;
        return { login: handle ?? s.did, id: s.did, url: new URL(info.aud).origin };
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
      let sent = false;
      try {
        const s = await client(k.origin).restore(k.session.tokenSet.sub);
        sent = true;
        res = await s.handle(req.url.pathname, { method: req.method, headers: req.headers, body: req.body });
      } catch (e) {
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
      await newClient(k.origin, watched, k.session).revoke(k.session.tokenSet.sub, { signal });
      return failed;
    },
  };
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
