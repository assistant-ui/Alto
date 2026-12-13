// GitHub, the first provider of appOS's connections (workers/cloud/connections.ts, 01-spec/09-github.md): what an app may ask
// GitHub for, and how. The user connects GitHub once (Settings → GitHub, an OAuth sign-in to appOS's GitHub App);
// their token stays in their account (workers/cloud/connections-account.ts), and appOS makes each call for the app. Apps send
// a request without credentials and get GitHub's answer back: status, a few headers, the body. No route returns the
// token.
//
// This file is the rules, with no Workers imports: which requests a scope allows, which headers
// go out and come back, and GitHub's OAuth calls (sign-in, refresh, revoke). `github` at the end is its row of the
// provider table.
import { parseGithub, type GithubScope } from "../dashboard/src/lib/swbn/manifest";
import { MAX_ANSWER, MAX_REQUEST_BODY, Refusal, withCredential, clientSession, type Bases, type ClientSpec, type OAuthApp, type Provider, type RefusalCode, type Tokens } from "./connections";

const GITHUB_API = "https://api.github.com";
const GITHUB_WEB = "https://github.com";
/** Where its token may go, and nowhere else. */
const HOSTS = [new URL(GITHUB_API).hostname];

/** Where GitHub is. */
const BASES: Bases = { api: GITHUB_API, web: GITHUB_WEB };

/** An app's call as it sends it. */
interface GithubRequest {
  method?: string;
  /** "/repos/o/r/pulls/1?per_page=100", or the same as a full https://api.github.com URL (GitHub's Link headers). */
  path: string;
  headers?: Record<string, string>;
  body?: string | null;
}

/** The words each refusal goes out with: what the person or the app can do about it. */
const REFUSAL_MESSAGES: Record<RefusalCode, string> = {
  "bad-request": "That isn't a GitHub API request appOS sends.",
  "not-configured": "GitHub isn't set up on this appOS yet.",
  "not-connected": "Connect GitHub in appOS Settings first.",
  "not-declared": "This app doesn't declare appos.github in its manifest, so appOS makes no GitHub calls for it.",
  ask: "The user hasn't allowed this app to use their GitHub yet. Ask with appos.permissions.request(\"github\"), or they allow it in appOS Settings.",
  denied: "GitHub is turned off for this app. The user can turn it on in appOS Settings.",
  scope: "This app may only read from GitHub: the user allowed it read access, or it declares only \"read\".",
  reconnect: "GitHub no longer accepts appOS's sign-in for this user. Connect GitHub again in appOS Settings.",
  "too-large": `GitHub's answer is over ${MAX_ANSWER >> 20} MB.`,
  unavailable: "GitHub didn't answer. Try again.",
  "no-caller": "env.appos.github calls GitHub as the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
  "not-found": "GitHub is the connection \"github\".",
  host: "GitHub's token goes only to api.github.com.",
};

const refusal = (code: RefusalCode, message = REFUSAL_MESSAGES[code]) => new Refusal(code, message);

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
/** A path and query as GitHub's REST API spells them: no scheme, no host, no dot segments, no control characters. */
const PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%\/-]*(\?[\x21-\x7e]*)?$/;
/**
 * Never for an app, whatever its scope: the endpoints that manage tokens and the App itself, and the user's private
 * email addresses (no email reaches an app through appOS, 08-live-workers.md "Profiles").
 */
const BLOCKED = [/^\/applications(\/|$)/i, /^\/authorizations(\/|$)/i, /^\/app(\/|$)/i, /^\/user\/(emails|public_emails)(\/|$|\?)/i, /^\/installation(\/|$)/i];
/** Request headers an app may set; appOS sets authorization and user-agent itself. */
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
 * reads it (October 2021, "Language"), or anything appOS can't read that way. A pattern over the text isn't enough:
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

/** The request as appOS sends it, if `scopes` allow it; else a refusal. */
function checkRequest(req: unknown, scopes: readonly GithubScope[]): { method: string; path: string; headers: Record<string, string>; body: string | null } {
  const r = req as GithubRequest | null;
  if (!r || typeof r !== "object" || typeof r.path !== "string") throw refusal("bad-request", "Send { method, path, headers?, body? }.");
  const method = (typeof r.method === "string" ? r.method : "GET").toUpperCase();
  if (!METHODS.has(method)) throw refusal("bad-request", `appOS doesn't send ${method} to GitHub.`);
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
  if (BLOCKED.some((re) => re.test(decoded))) throw refusal("bad-request", `appOS doesn't send ${decoded} for apps.`);
  const body = r.body === undefined || r.body === null ? null : r.body;
  if (body !== null && typeof body !== "string") throw refusal("bad-request", "body is a string (JSON for GitHub's API).");
  if (body !== null && new TextEncoder().encode(body).length > MAX_REQUEST_BODY) throw refusal("bad-request", "The request body is over 1 MB.");
  if ((method === "GET" || method === "HEAD") && body !== null) throw refusal("bad-request", `${method} has no body.`);
  const reads = method === "GET" || method === "HEAD" || (method === "POST" && bare === "/graphql" && !isGraphqlWrite(body));
  if (!reads && !scopes.includes("write")) throw refusal("scope");
  if (!scopes.includes("read")) throw refusal("scope");
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.headers ?? {})) {
    const name = k.toLowerCase();
    if (REQUEST_HEADERS.has(name) && typeof v === "string" && v.length <= 512 && !/[\r\n]/.test(v)) headers[name] = v;
  }
  return { method, path, headers, body };
}

/** The headers a call goes out with: the app's few, then appOS's. The token joins them in withCredential alone. */
function outgoingHeaders(app: Record<string, string>): Headers {
  const h = new Headers(app);
  if (!h.has("accept")) h.set("accept", "application/vnd.github+json");
  if (!h.has("x-github-api-version")) h.set("x-github-api-version", "2022-11-28");
  h.set("user-agent", "appOS");
  return h;
}

// --- OAuth: the user's sign-in to appOS's GitHub App (user-to-server tokens)

/** GitHub's authorize page for this sign-in. */
function authorizeUrl(app: Pick<OAuthApp, "clientId" | "bases">, redirectUri: string, state: string): string {
  const u = new URL(`${app.bases.web}/login/oauth/authorize`);
  u.searchParams.set("client_id", app.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("allow_signup", "false");
  return u.toString();
}

/** A token answer from GitHub's access_token endpoint, as tokens; throws on its error. */
function tokensOf(body: unknown, now = Date.now()): Tokens {
  const b = body as { access_token?: unknown; expires_in?: unknown; refresh_token?: unknown; refresh_token_expires_in?: unknown; error?: unknown; error_description?: unknown } | null;
  if (!b || typeof b.access_token !== "string" || !b.access_token) {
    const why = typeof b?.error_description === "string" ? b.error_description : typeof b?.error === "string" ? b.error : "no token";
    throw refusal(b?.error === "bad_verification_code" || b?.error === "bad_refresh_token" ? "reconnect" : "unavailable", `GitHub refused the sign-in: ${why}.`);
  }
  return {
    access: b.access_token,
    ...(typeof b.expires_in === "number" && b.expires_in > 0 ? { expiresAt: now + b.expires_in * 1000 } : {}),
    ...(typeof b.refresh_token === "string" && b.refresh_token ? { refresh: b.refresh_token } : {}),
    ...(typeof b.refresh_token_expires_in === "number" && b.refresh_token_expires_in > 0 ? { refreshExpiresAt: now + b.refresh_token_expires_in * 1000 } : {}),
  };
}

async function tokenCall(app: OAuthApp, form: Record<string, string>): Promise<Tokens> {
  const f = app.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${app.bases.web}/login/oauth/access_token`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded", "user-agent": "appOS" },
      body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...form }),
    });
  } catch {
    throw refusal("unavailable");
  }
  return tokensOf(await res.json().catch(() => null));
}

/** Trades the code GitHub sent the browser back with for the user's tokens. */
const exchangeCode = (app: OAuthApp, code: string, redirectUri: string) => tokenCall(app, { code, redirect_uri: redirectUri });

/** New tokens for ones near their end (GitHub rotates the refresh token too). */
const refreshTokens = (app: OAuthApp, refresh: string) => tokenCall(app, { grant_type: "refresh_token", refresh_token: refresh });

/** Ends the user's authorization of appOS's App at GitHub: every token it gave appOS stops working. Best effort. */
async function revokeGrant(app: OAuthApp, access: string): Promise<boolean> {
  const f = app.fetch ?? fetch;
  try {
    const res = await f(`${app.bases.api}/applications/${encodeURIComponent(app.clientId)}/grant`, {
      method: "DELETE",
      headers: {
        authorization: `Basic ${btoa(`${app.clientId}:${app.clientSecret}`)}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "user-agent": "appOS",
      },
      body: JSON.stringify({ access_token: access }),
    });
    return res.status === 204 || res.status === 404;
  } catch {
    return false;
  }
}

/** Who the token signs in as: their login, id and avatar (never an email). */
async function whoIs(app: Pick<OAuthApp, "bases" | "fetch">, access: string): Promise<{ login: string; id: number; avatar?: string }> {
  const f = app.fetch ?? fetch;
  const headers = withCredential(new URL(`${GITHUB_API}/user`), HOSTS, outgoingHeaders({}), access);
  const res = await f(`${app.bases.api}/user`, { headers }).catch(() => undefined);
  if (!res?.ok) throw refusal(res?.status === 401 ? "reconnect" : "unavailable");
  const u = (await res.json()) as { login?: unknown; id?: unknown; avatar_url?: unknown };
  if (typeof u.login !== "string" || typeof u.id !== "number") throw refusal("unavailable");
  return { login: u.login, id: u.id, ...(typeof u.avatar_url === "string" && u.avatar_url.startsWith("https://") ? { avatar: u.avatar_url } : {}) };
}

/** The GitHub App this cloud signs in to (its client id and secret are Worker secrets), or undefined while it has none. */
function githubApp(env: { GITHUB_CLIENT_ID?: unknown; GITHUB_CLIENT_SECRET?: unknown }, f?: typeof fetch): OAuthApp | undefined {
  if (typeof env.GITHUB_CLIENT_ID !== "string" || !env.GITHUB_CLIENT_ID || typeof env.GITHUB_CLIENT_SECRET !== "string" || !env.GITHUB_CLIENT_SECRET) return undefined;
  return { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET, bases: BASES, ...(f ? { fetch: f } : {}) };
}

/** How appOS signs people in to its GitHub App. */
const CLIENT: ClientSpec = { label: "GitHub", hosts: HOSTS, refusals: REFUSAL_MESSAGES, app: githubApp, authorizeUrl, exchangeCode, refreshTokens, revoke: revokeGrant, whoIs };

/** GitHub's row of the provider table (workers/cloud/providers.ts). */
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
  session: (store, env) => clientSession(CLIENT, store, env),
  extras(env) {
    const slug = env.GITHUB_APP_SLUG;
    const extras: Record<string, string> = {};
    if (typeof slug === "string" && /^[a-z0-9-]{1,64}$/.test(slug)) extras.install = `https://github.com/apps/${slug}/installations/new`;
    return extras;
  },
};
