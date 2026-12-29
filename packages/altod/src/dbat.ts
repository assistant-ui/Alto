// App tokens (Alto spec 08-live-workers.md, "App tokens"): every host, the cloud too, hands each app a short token of
// its own through a page of its own (the broker), so the app's calls reach its file's host without passing through the
// shell. The kit carries the cloud's broker, sign-in and record (dbatRoute, DbatRecord, mintFor); this is altod's
// side of them: its one owner, its key, its sign-in sessions, and the shells it lets in.
import { checkedGet, type Lookup } from "./egress.ts";
import {
  APP_SANDBOXES,
  DbatRecord,
  checkingSessions,
  closeBroker,
  dbatRoute,
  endBrokerCookie,
  generatePlatformKey,
  importSigningKey,
  importVerifyingKey,
  mintFor,
  openBroker,
  parseRefreshCookie,
  syncBrokerCookie,
  verifyDbatToken,
  type DbatCloud,
  type DbatClaims,
  type DbatStoreLike,
} from "./kit.ts";
import type { Sessions } from "./session.ts";
import { CLIENT_DOC_BYTES, MAX_CLIENT_FETCHES, readBytes } from "./signin.ts";
import type { Store } from "./store.ts";

/** Where Alto's dashboard runs its apps in development (sandboxOrigin): only for a host on this machine. */
const DEV_SANDBOX = "http://{key}.localhost:10032";

/** The most a broker's request may carry: the kit reads it whole, and its fields are an origin, an id and a short chain. */
const MAX_BODY = 16 * 1024;

const loopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

/** Shells approved over alto-host/v1 need no second consent (the spec: a connected shell counts as approved). */
class HostRecord extends DbatRecord {
  private readonly store: Store;
  constructor(store: Store) {
    super(store.dbat);
    this.store = store;
  }
  override approved(origin: string): boolean {
    return this.store.shellSignedIn(origin) || super.approved(origin);
  }
}

/** The record for a person this host doesn't have: every cookie of theirs is no sign-in. */
const NOBODY: DbatStoreLike = {
  open() {},
  close() {},
  approve() {},
  approved: () => false,
  useRefresh: () => ({ ok: false, error: "login_required" }),
  useBroker: () => ({ ok: false, error: "login_required" }),
};

/** The host's own signing key kept under `k`, made the first time. */
export async function hostKey(store: Store, k: string): ReturnType<typeof generatePlatformKey> {
  const kept = store.meta<Awaited<ReturnType<typeof generatePlatformKey>>>(k);
  if (kept) return kept;
  const made = await generatePlatformKey();
  store.setMeta(k, made);
  return made;
}

export type AppTokens = Awaited<ReturnType<typeof createAppTokens>>;

export async function createAppTokens(o: { store: Store; origin: string; sessions: Sessions; lookup: Lookup; now: () => number }) {
  const kept = await hostKey(o.store, "dbat-key");
  const signing = await importSigningKey(kept.kid, kept.privateJwk);
  const verifying = await importVerifyingKey(kept.kid, kept.publicJwk);
  const { kty = "OKP", crv = "Ed25519", x = "" } = kept.publicJwk;
  const jwk: JsonWebKey & { kid: string } = { kty, crv, x, kid: kept.kid, alg: "EdDSA", use: "sig" };

  const record = new HostRecord(o.store);
  // altod keeps its sign-ins, so each mint checks the one behind its cookie: a new password ends them all.
  const checked = checkingSessions(record, async (sid) => o.sessions.live(sid));
  const owner = () => o.store.owner()!.id;
  const storeOf = (sub: string) => (sub === owner() ? checked : NOBODY);
  const devHost = loopback(new URL(o.origin).hostname);
  const sandboxes = [...APP_SANDBOXES, ...(devHost ? [DEV_SANDBOX] : [])];

  const cloud: DbatCloud = {
    dbatJwks: async () => ({ keys: [jwk] }),
    dbatOpen: async (_token, sid) => (o.sessions.live(sid) ? openBroker(storeOf, owner(), sid, o.now()) : undefined),
    dbatClose: (value) => closeBroker(storeOf, value),
    dbatApprove: async (_token, origin) => {
      record.approve(origin, o.now());
      return true;
    },
    dbatApproved: async (_token, origin) => record.approved(origin),
    dbatMint: async (input) => {
      const minted = await mintFor(storeOf, signing, input, o.now());
      // An app that got its token is a use of the sign-in behind it.
      const cookie = minted.ok ? parseRefreshCookie(minted.refresh) : undefined;
      const sid = cookie ? record.sidOf("family", cookie.family) : null;
      if (sid) o.sessions.used(sid);
      return minted;
    },
  };

  // A shell's client document: from this machine only while the host is on it too, else a public address checked. A
  // few at a time, body and all, as /authorize fetches them: anyone can make the broker ask for one.
  let fetching = 0;
  const cimdFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (fetching >= MAX_CLIENT_FETCHES) throw new Error("too many shells are asking at once. Try again in a moment.");
    fetching += 1;
    try {
      const url = new URL(input instanceof Request ? input.url : input);
      const local = url.protocol === "http:" && loopback(url.hostname) && devHost;
      const res = local ? await fetch(url, init) : await checkedGet(url, o.lookup, { signal: init?.signal ?? null, headers: init?.headers ?? {} });
      if (res.status !== 200) {
        await res.body?.cancel();
        return new Response(null, { status: res.status });
      }
      const body = await readBytes(res, CLIENT_DOC_BYTES);
      if (!body) throw new Error("the shell's client document is too big.");
      return new Response(body, { status: res.status, headers: res.headers });
    } finally {
      fetching -= 1;
    }
  }) as typeof fetch;

  return {
    sandboxes,
    /** The broker's routes (/.well-known/openid-configuration, /.well-known/jwks.json, /dbat/*), or null. */
    route: async (request: Request) => {
      const capped = await bounded(request);
      if (!capped) return Response.json({ error: "too-large", message: `An app token request is at most ${MAX_BODY} bytes.` }, { status: 413 });
      return dbatRoute(capped, {
        cloud,
        sandboxes,
        hostName: new URL(o.origin).host,
        fetch: cimdFetch,
        loginUrl: (back) => `/login?${new URLSearchParams({ return: back })}`,
        session: async () => {
          const s = await o.sessions.signedIn(request);
          return { session: s ? { accessToken: s.sid, sid: s.sid } : null, setCookies: [] };
        },
      });
    },
    /** The broker cookie for a sign-in just made on one of the host's own pages: the cookies to set. */
    brokerCookies: (request: Request, sid: string) => syncBrokerCookie(request, { accessToken: sid, sid }, cloud),
    /** Sign-out: the broker cookie's refresh families end with it. */
    endCookies: (request: Request) => endBrokerCookie(request, cloud),
    /** An app's token: this host's, for an app, unexpired. Throws the kit's TokenError. */
    verify: (token: string): Promise<DbatClaims> => verifyDbatToken(token, [verifying], [o.origin], o.now()),
  };
}

/** The request with its body read here, at most MAX_BODY bytes, or undefined past that. */
async function bounded(request: Request): Promise<Request | undefined> {
  if (request.method === "GET" || request.method === "HEAD") return request;
  const body = await readBytes(request, MAX_BODY);
  return body && new Request(request.url, { method: request.method, headers: request.headers, body, signal: request.signal });
}
