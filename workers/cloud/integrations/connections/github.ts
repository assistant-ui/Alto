// GitHub, the first provider of Alto's connections (workers/cloud/integrations/connections/connections.ts): what an app may ask
// GitHub for, and how. The user connects GitHub once (Settings → Connections, an OAuth sign-in to Alto's GitHub App);
// their token stays in their account (workers/cloud/integrations/connections/account.ts), and Alto makes each call for the app. Apps send
// a request without credentials and get GitHub's answer back: status, a few headers, the body. No route returns the
// token.
//
// This file is the rules, with no Workers imports: which requests a scope allows, which headers
// go out and come back, and GitHub's OAuth calls (sign-in, refresh, revoke). `github` at the end is its row of the
// provider table.
import { parseGithub, type GithubScope } from "../../../../packages/app-bundle/src/swbn/manifest";
import { ANSWER_MS, CONNECT_TTL_MS, MAX_REQUEST_BODY, PROVIDER_REFUSALS, Refusal, SIGN_IN_MS, needsRefresh, noAnswer, withCredential, type OAuthApp, type Provider, type ProviderEnv, type ProviderSession, type RefusalCode, type SessionStore, type Tokens } from "./connections";
import { randomId } from "../../b64";

const GITHUB_API = "https://api.github.com";
const GITHUB_WEB = "https://github.com";
/** Where its token may go, and nowhere else. */
const HOSTS = [new URL(GITHUB_API).hostname];

/** An app's call as it sends it. */
interface GithubRequest {
  method?: string;
  /** "/repos/o/r/pulls/1?per_page=100", or the same as a full https://api.github.com URL (GitHub's Link headers). */
  path: string;
  headers?: Record<string, string>;
  body?: string | null;
}

const REFUSAL_MESSAGES = PROVIDER_REFUSALS.github;

const refusal = (code: RefusalCode, message = REFUSAL_MESSAGES[code]) => new Refusal(code, message);

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
/** A path and query as GitHub's REST API spells them: no scheme, no host, no dot segments, no control characters. */
const PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%\/-]*(\?[\x21-\x7e]*)?$/;
/**
 * Never for an app, whatever its scope: the endpoints that manage tokens and the App itself, and the user's private
 * email addresses (no email reaches an app through Alto, 08-live-workers.md "Profiles").
 */
const BLOCKED = [/^\/applications(\/|$)/i, /^\/authorizations(\/|$)/i, /^\/app(\/|$)/i, /^\/user\/(emails|public_emails)(\/|$|\?)/i, /^\/installation(\/|$)/i];
/** Request headers an app may set; Alto sets authorization and user-agent itself. */
const REQUEST_HEADERS = new Set(["accept", "content-type", "if-none-match", "if-modified-since", "x-github-api-version"]);
/** Answer headers an app gets back. */
const ANSWER_HEADERS = [
  "content-type",
  "etag",
  "last-modified",
  "link",
  "location",
  "retry-after",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-used",
  "x-ratelimit-resource",
  "x-github-request-id",
];

/**
 * A GraphQL document that may change something: anything but query and fragment definitions, as the spec's lexer
 * reads it (October 2021, "Language"), or anything Alto can't read that way. A pattern over the text isn't enough:
 * a comment ends at \r as well as \n, and a block string holds \""" (AUI-888). Where readers of the spec could differ
 * (a block string with a backslash before a quote, a string escape beyond the spec's few), it counts as a write.
 */
function isGraphqlWrite(body: string | null | undefined): boolean {
  let query: unknown;
  try {
    query = (JSON.parse(body ?? "") as { query?: unknown }).query;
  } catch {
    return true;
  }
  if (typeof query !== "string") return true;
  const src = query;
  let i = 0;
  let depth = 0;
  /** Between definitions, at the document's top: what comes next starts one. */
  let between = true;
  let definitions = 0;
  const closes: string[] = [];
  while (i < src.length) {
    const c = src[i]!;
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "," || c === "\ufeff") {
      i++;
      continue;
    }
    if (c === "#") {
      while (i < src.length && src[i] !== "\n" && src[i] !== "\r") i++;
      continue;
    }
    let name: string | undefined;
    if (c === '"') {
      if (src.startsWith('"""', i)) {
        const end = src.indexOf('"""', i + 3);
        if (end < 0) return true;
        const inside = src.slice(i + 3, end);
        if (/\\"/.test(inside) || inside.endsWith("\\")) return true;
        i = end + 3;
      } else {
        i++;
        for (;;) {
          const d = src[i];
          if (d === undefined || d === "\n" || d === "\r") return true;
          if (d === '"') break;
          if (d === "\\") {
            const e = src[i + 1];
            if (e === "u") {
              if (!/^[0-9A-Fa-f]{4}$/.test(src.slice(i + 2, i + 6))) return true;
              i += 6;
            } else if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2;
            else return true;
          } else i++;
        }
        i++;
      }
    } else if (/[_A-Za-z]/.test(c)) {
      const m = /^[_A-Za-z][_0-9A-Za-z]*/.exec(src.slice(i))!;
      name = m[0];
      i += name.length;
    } else if (/[-0-9]/.test(c)) {
      const m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(src.slice(i));
      if (!m || /^[_A-Za-z0-9.]/.test(src.slice(i + m[0].length))) return true;
      i += m[0].length;
    } else if (src.startsWith("...", i)) {
      i += 3;
    } else if ("!$&:=@|".includes(c)) {
      i++;
    } else if ("({[".includes(c)) {
      if (depth === 0 && between) {
        // A definition starts: only a query's selection set may start one bare.
        if (c !== "{") return true;
        between = false;
        definitions++;
      }
      closes.push(c === "(" ? ")" : c === "{" ? "}" : "]");
      depth++;
      i++;
      continue;
    } else if (")}]".includes(c)) {
      if (closes.pop() !== c) return true;
      depth--;
      if (depth === 0 && c === "}") between = true;
      i++;
      continue;
    } else return true;
    if (depth === 0 && between) {
      if (name !== "query" && name !== "fragment") return true;
      between = false;
      definitions++;
    }
  }
  return depth !== 0 || !between || definitions === 0;
}

/** The request as Alto sends it, if `scopes` allow it; else a refusal. */
function checkRequest(req: unknown, scopes: readonly GithubScope[]): { method: string; path: string; headers: Record<string, string>; body: string | null } {
  const r = req as GithubRequest | null;
  if (!r || typeof r !== "object" || typeof r.path !== "string") throw refusal("bad-request", "Send { method, path, headers?, body? }.");
  const method = (typeof r.method === "string" ? r.method : "GET").toUpperCase();
  if (!METHODS.has(method)) throw refusal("bad-request", `Alto doesn't send ${method} to GitHub.`);
  let path = r.path;
  if (path.startsWith(`${GITHUB_API}/`)) path = path.slice(GITHUB_API.length);
  if (path.length > 2048 || !PATH.test(path)) throw refusal("bad-request", "path is a GitHub API path, like /repos/owner/repo.");
  const bare = path.split("?")[0]!;
  if (bare.includes("//") || /(^|\/)\.\.?(\/|$)/.test(bare) || /%2e|%2f|%5c/i.test(bare)) throw refusal("bad-request", "path is a GitHub API path, like /repos/owner/repo.");
  // GitHub decodes a percent-encoded letter (/user/%65mails is /user/emails): the blocks read the path as it does.
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    throw refusal("bad-request", "path is a GitHub API path, like /repos/owner/repo.");
  }
  if (BLOCKED.some((re) => re.test(decoded))) throw refusal("bad-request", `Alto doesn't send ${decoded} for apps.`);
  const body = r.body === undefined || r.body === null ? null : r.body;
  if (body !== null && typeof body !== "string") throw refusal("bad-request", "body is a string (JSON for GitHub's API).");
  if (body !== null && new TextEncoder().encode(body).length > MAX_REQUEST_BODY) throw refusal("bad-request", "The request body is over 1 MB.");
  if ((method === "GET" || method === "HEAD") && body !== null) throw refusal("bad-request", `${method} has no body.`);
  const graphqlRead = method === "POST" && bare === "/graphql" && !isGraphqlWrite(body);
  const reads = method === "GET" || method === "HEAD" || graphqlRead;
  if (!reads && !scopes.includes("write")) throw refusal("scope");
  if (!scopes.includes("read")) throw refusal("scope");
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.headers ?? {})) {
    const name = k.toLowerCase();
    if (REQUEST_HEADERS.has(name) && typeof v === "string" && v.length <= 512 && !/[\r\n]/.test(v)) headers[name] = v;
  }
  if (graphqlRead) {
    // GitHub runs only what was checked: the query we read, as JSON we wrote (a duplicate key, a form body or a query
    // string could carry another), whatever else the app sent.
    if (path !== bare) throw refusal("bad-request", "/graphql takes its query in a JSON body, not the URL.");
    const { query, variables, operationName } = JSON.parse(body!) as { query: string; variables?: unknown; operationName?: unknown };
    headers["content-type"] = "application/json";
    return { method, path, headers, body: JSON.stringify({ query, ...(variables !== undefined ? { variables } : {}), ...(typeof operationName === "string" ? { operationName } : {}) }) };
  }
  return { method, path, headers, body };
}

/** The headers a call goes out with: the app's few, then Alto's. The token joins them in withCredential alone. */
function outgoingHeaders(app: Record<string, string>): Headers {
  const h = new Headers(app);
  if (!h.has("accept")) h.set("accept", "application/vnd.github+json");
  if (!h.has("x-github-api-version")) h.set("x-github-api-version", "2022-11-28");
  h.set("user-agent", "Alto");
  return h;
}

// --- OAuth: the user's sign-in to Alto's GitHub App (user-to-server tokens)

/** GitHub's authorize page for this sign-in. */
function authorizeUrl(app: Pick<OAuthApp, "clientId">, redirectUri: string, state: string): string {
  const u = new URL(`${GITHUB_WEB}/login/oauth/authorize`);
  u.searchParams.set("client_id", app.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("allow_signup", "false");
  return u.toString();
}

/** A token answer from GitHub's access_token endpoint, as tokens; throws on its error. */
function tokensOf(body: unknown): Tokens {
  const now = Date.now();
  const b = body as { access_token?: unknown; expires_in?: unknown; refresh_token?: unknown; refresh_token_expires_in?: unknown; error?: unknown; error_description?: unknown } | null;
  if (!b || typeof b.access_token !== "string" || !b.access_token) {
    const why = typeof b?.error_description === "string" ? b.error_description : typeof b?.error === "string" ? b.error : "no token";
    throw new Refusal(b?.error === "bad_verification_code" || b?.error === "bad_refresh_token" ? "reconnect" : "unavailable", `GitHub refused the sign-in: ${why}.`, { cause: b?.error });
  }
  return {
    access: b.access_token,
    ...(typeof b.expires_in === "number" && b.expires_in > 0 ? { expiresAt: now + b.expires_in * 1000 } : {}),
    ...(typeof b.refresh_token === "string" && b.refresh_token ? { refresh: b.refresh_token } : {}),
    ...(typeof b.refresh_token_expires_in === "number" && b.refresh_token_expires_in > 0 ? { refreshExpiresAt: now + b.refresh_token_expires_in * 1000 } : {}),
  };
}

/** `unanswered`: what to say when GitHub's whole answer didn't come. */
async function tokenCall(app: OAuthApp, form: Record<string, string>, unanswered?: string): Promise<Tokens> {
  let text: string;
  try {
    const res = await fetch(`${GITHUB_WEB}/login/oauth/access_token`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded", "user-agent": "Alto" },
      body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...form }),
      // Never on to where a redirect points: it would get the body, and such an answer is none.
      redirect: "manual",
      signal: AbortSignal.timeout(SIGN_IN_MS),
    });
    if (res.status >= 300 && res.status < 400) throw new Error("redirected");
    text = await res.text();
  } catch {
    throw refusal("unavailable", unanswered);
  }
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {}
  return tokensOf(body);
}

/** Trades the code GitHub sent the browser back with for the user's tokens. */
const exchangeCode = (app: OAuthApp, code: string, redirectUri: string) => tokenCall(app, { code, redirect_uri: redirectUri });

/** New tokens for ones near their end (GitHub rotates the refresh token too). */
const refreshTokens = (app: OAuthApp, refresh: string) => tokenCall(app, { grant_type: "refresh_token", refresh_token: refresh }, "Alto's GitHub sign-in couldn't be refreshed just now. Try again.");

/**
 * Ends the user's authorization of Alto's App at GitHub: every token it gave Alto stops working, the refresh token too.
 * GitHub finds the authorization by `access`, which must still be valid: 404 means it wasn't, and the authorization may
 * stand. Best effort: answers why it failed, if it did.
 */
async function revokeGrant(app: OAuthApp, access: string, signal: AbortSignal): Promise<string | undefined> {
  const res = await fetch(`${GITHUB_API}/applications/${encodeURIComponent(app.clientId)}/grant`, {
    method: "DELETE",
    headers: {
      authorization: `Basic ${btoa(`${app.clientId}:${app.clientSecret}`)}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "Alto",
    },
    body: JSON.stringify({ access_token: access }),
    redirect: "manual",
    signal,
  }).catch(() => undefined);
  if (!res) return "unreachable";
  await res.body?.cancel().catch(() => {});
  return res.status === 204 ? undefined : `status ${res.status}`;
}

/**
 * Who the token signs in as: their login, id and avatar (never an email). Throws "reconnect" when GitHub refuses the
 * token, "unavailable" when it can't say.
 */
async function whoIs(_app: OAuthApp, access: string): Promise<{ login: string; id: number; avatar?: string }> {
  const headers = withCredential(new URL(`${GITHUB_API}/user`), HOSTS, outgoingHeaders({}), access);
  const res = await fetch(`${GITHUB_API}/user`, { headers, redirect: "manual", signal: AbortSignal.timeout(SIGN_IN_MS) }).catch(() => undefined);
  if (!res?.ok) {
    await res?.body?.cancel().catch(() => {});
    throw refusal(res?.status === 401 ? "reconnect" : "unavailable");
  }
  const u = (await res.json().catch(() => null)) as { login?: unknown; id?: unknown; avatar_url?: unknown } | null;
  if (typeof u?.login !== "string" || typeof u.id !== "number") throw refusal("unavailable");
  return { login: u.login, id: u.id, ...(typeof u.avatar_url === "string" && u.avatar_url.startsWith("https://") ? { avatar: u.avatar_url } : {}) };
}

/** The GitHub App this cloud signs in to (its client id and secret are Worker secrets), or undefined while it has none. */
function githubApp(env: { GITHUB_CLIENT_ID?: unknown; GITHUB_CLIENT_SECRET?: unknown }): OAuthApp | undefined {
  if (typeof env.GITHUB_CLIENT_ID !== "string" || !env.GITHUB_CLIENT_ID || typeof env.GITHUB_CLIENT_SECRET !== "string" || !env.GITHUB_CLIENT_SECRET) return undefined;
  return { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
}

/**
 * A person's sign-in at GitHub, through Alto's own GitHub App: the tokens in the "token" row, renewed
 * near their end, one renewal at a time, and joined to a request in withCredential alone.
 */
function githubSession(store: SessionStore, env: ProviderEnv): ProviderSession | undefined {
  const app = githubApp(env);
  if (!app) return undefined;
  const refuse = (code: RefusalCode) => refusal(code);
  const pending = async () => {
    const now = Date.now();
    const all = JSON.parse((await store.get("states")) ?? "{}") as Record<string, { at: number; redirectUri: string }>;
    return Object.fromEntries(Object.entries(all).filter(([, s]) => now - s.at < CONNECT_TTL_MS));
  };
  let refreshing: Promise<Tokens> | undefined;
  /** `t`, renewed. Kept only over the row it was read from (`row`): not once the person disconnected or signed in anew. */
  const renewed = (t: Tokens, row: string | undefined): Promise<Tokens> => {
    if (!t.refresh || (t.refreshExpiresAt !== undefined && t.refreshExpiresAt < Date.now())) throw refuse("reconnect");
    return (refreshing ??= refreshTokens(app, t.refresh)
      .then(async (next) => {
        await store.put("token", JSON.stringify(next), row);
        return next;
      })
      .finally(() => (refreshing = undefined)));
  };
  /** A token to call with now, refreshed first when it is near its end. */
  const access = async (): Promise<string> => {
    const row = store.row("token");
    const t = JSON.parse((await store.get("token")) ?? "null") as Tokens | null;
    if (!t) throw refuse("not-connected");
    if (!needsRefresh(t)) return t.access;
    // Another call's refresh may have ended while this one was opened: its refresh token is spent.
    if (store.row("token") !== row) return access();
    return (await renewed(t, row)).access;
  };
  /**
   * Whether a call's 401 means the sign-in is over: GitHub's /user refuses its `token` too, and nothing newer is kept in
   * place of `row`. A renewal ends the token before it at GitHub, so one under way is waited for. Not while GitHub can't
   * say: forgetting a sign-in can't be undone.
   */
  const signInOver = async (token: string, row: string | undefined): Promise<boolean> => {
    const refused = await whoIs(app, token).then(() => false, (e: unknown) => e instanceof Refusal && e.code === "reconnect");
    if (refused) await refreshing?.catch(() => {});
    return refused && [row, undefined].includes(store.row("token"));
  };
  return {
    async start(redirectUri) {
      const state = randomId(24);
      await store.put("states", JSON.stringify({ ...(await pending()), [state]: { at: Date.now(), redirectUri } }));
      return authorizeUrl(app, redirectUri, state);
    },
    async finish(query) {
      const states = await pending();
      const state = query.get("state") ?? "";
      // One this account began, never a name every object has.
      const s = Object.hasOwn(states, state) ? states[state] : undefined;
      delete states[state];
      await store.put("states", JSON.stringify(states));
      if (!s) throw new Refusal("bad-request", `That GitHub sign-in expired or isn't this account's. Connect again.`);
      const tokens = await exchangeCode(app, query.get("code") ?? "", s.redirectUri);
      const who = await whoIs(app, tokens.access);
      // A sign-in as someone else replaces the last one; its authorization stays at the provider until they revoke it there.
      await store.put("token", JSON.stringify(tokens));
      return { login: who.login, id: who.id, ...(who.avatar ? { avatar: who.avatar } : {}) };
    },
    async send(req) {
      const token = await access();
      const row = store.row("token");
      const headers = withCredential(req.url, HOSTS, req.headers, token);
      let res: Response;
      try {
        // The request's own path, at GitHub's API.
        res = await fetch(`${GITHUB_API}${req.url.pathname}${req.url.search}`, { method: req.method, headers, body: req.body, redirect: "manual", signal: AbortSignal.timeout(ANSWER_MS) });
      } catch {
        throw noAnswer(req.method);
      }
      // An endpoint that takes only a GitHub App's own token answers a good sign-in with 401 too: the app gets that, as any
      // answer. When the sign-in is over, the user connects again.
      if (res.status === 401 && (await signInOver(token, row))) {
        await res.body?.cancel().catch(() => {});
        throw refuse("reconnect");
      }
      return res;
    },
    async end(kept, signal) {
      const t = JSON.parse((await kept) ?? "null") as Tokens | null;
      if (!t) return "unreadable";
      let token = t.access;
      try {
        // No row to keep it in: "" is none's mark.
        if (needsRefresh(t)) token = (await renewed(t, "")).access;
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        // GitHub's own code for it (bad_refresh_token, incorrect_client_credentials) says more than Alto's.
        return `refresh: ${typeof e.cause === "string" && /^[a-z_]{1,60}$/.test(e.cause) ? e.cause : e.code}`;
      }
      // Signed in again meanwhile: ending the authorization would end that too.
      if (store.row("token") !== undefined) return "signed in again";
      return revokeGrant(app, token, signal);
    },
  };
}

/** GitHub's row of the provider table (workers/cloud/integrations/connections/providers.ts). */
export const github: Provider = {
  id: "github",
  label: "GitHub",
  scopesOf: (list) => parseGithub({ scopes: list })?.scopes ?? [],
  refusals: REFUSAL_MESSAGES,
  check(request, scopes) {
    // An app names GitHub's API by path, or by its full URL (connections.fetch, GitHub's Link headers): the same thing.
    const r = request as { url?: unknown; path?: unknown } | null;
    const named = r && typeof r === "object" && typeof r.url === "string" && r.path === undefined ? { ...r, path: r.url } : request;
    const c = checkRequest(named, scopes as readonly GithubScope[]);
    return { method: c.method, url: new URL(`${GITHUB_API}${c.path}`), headers: outgoingHeaders(c.headers), body: c.body };
  },
  answerHeader: (name) => ANSWER_HEADERS.includes(name),
  session: (store, env) => githubSession(store, env),
  extras(env) {
    const slug = env.GITHUB_APP_SLUG;
    const extras: Record<string, string> = {};
    if (typeof slug === "string" && /^[a-z0-9-]{1,64}$/.test(slug)) extras.install = `https://github.com/apps/${slug}/installations/new`;
    return extras;
  },
};
