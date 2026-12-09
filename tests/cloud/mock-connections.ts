// The servers custom connections reach, for the cloud suites (APPOS_TEST_CONNECTIONS = <mock>/__mock/hosts): the cloud
// sends a connection's request for https://<host>/<path> to /__mock/hosts/<host>/<path>.
//
// - Any host answers any path with { host, path, method, body } and never says what Authorization it got: a server
//   that doesn't echo credentials. /redirect answers 302 to https://other.connections.test/landed. /keyed answers 401
//   without a bearer token.
// - oauth.connections.test is an MCP server that signs people in (MCP's OAuth): its protected resource metadata names
//   auth.connections.test, which registers public clients (POST /register), signs in whoever asks (GET /authorize
//   sends the browser back with a code), and trades the code, with its PKCE verifier, or a refresh token for an access
//   token (POST /token). oauth.connections.test/mcp answers only a live access token. POST /revoke (RFC 7009) ends
//   a token and records it (GET /__control/connection-revocations). oauth-keeps.connections.test is the same with
//   auth-keeps.connections.test, an authorization server that names no revocation endpoint.
//
// Every request is recorded with the Authorization it carried (GET /__control/connection-calls), so tests see what
// reached which host. POST /__control/connections { host, expire: true } ends every access token authorization server
// `host` issued (refresh tokens stay); { host, expire: "all" } ends its refresh tokens too.
import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

/** A signing-in MCP server's authorization server: oauth[-<name>].connections.test has auth[-<name>].connections.test. */
const authOf = (host: string) => (/^oauth(-[a-z0-9]+)?\.connections\.test$/.test(host) ? host.replace(/^oauth/, "auth") : undefined);
const isAuth = (host: string) => /^auth(-[a-z0-9]+)?\.connections\.test$/.test(host);
/** Every authorization server has a revocation endpoint but auth-keeps. */
const revokes = (host: string) => host !== "auth-keeps.connections.test";
const revocations: { host: string; token: string; hint: string | null; client: string | null; live: boolean }[] = [];

const calls: { host: string; path: string; method: string; authorization: string | null; cookie: string | null; body?: string }[] = [];
const clients = new Map<string, string[]>();
const codes = new Map<string, { client: string; challenge: string; redirect: string }>();
/** Live tokens, each with the authorization server that issued it. */
const access = new Map<string, string>();
const refresh = new Map<string, string>();

function reply(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
  res.end(body === null ? undefined : JSON.stringify(body));
}

function issue(by: string) {
  const a = `mcp_at_${randomBytes(9).toString("hex")}`;
  const r = `mcp_rt_${randomBytes(9).toString("hex")}`;
  access.set(a, by);
  refresh.set(r, by);
  return { access_token: a, token_type: "Bearer", expires_in: 3600, refresh_token: r };
}

/** Answers the request if it is one of the connections' servers' (true), else leaves it (false). */
export async function mockConnections(req: IncomingMessage, res: ServerResponse, url: URL, readBody: () => Promise<Buffer>): Promise<boolean> {
  if (url.pathname === "/__control/connection-calls") return reply(res, 200, calls), true;
  if (url.pathname === "/__control/connection-revocations") return reply(res, 200, revocations), true;
  if (url.pathname === "/__control/connections" && req.method === "POST") {
    const b = JSON.parse((await readBody()).toString()) as { expire?: boolean | "all"; host: string };
    const end = (tokens: Map<string, string>) => [...tokens].forEach(([t, by]) => by === b.host && tokens.delete(t));
    if (b.expire) end(access);
    if (b.expire === "all") end(refresh);
    return reply(res, 200, { ok: true }), true;
  }
  const m = /^\/__mock\/hosts\/([^/]+)(\/.*)?$/.exec(url.pathname);
  if (!m) return false;
  const host = m[1]!;
  const path = m[2] ?? "/";
  const raw = (await readBody()).toString();
  const authorization = req.headers.authorization ?? null;
  calls.push({ host, path: path + url.search, method: req.method ?? "GET", authorization, cookie: req.headers.cookie ?? null, ...(raw ? { body: raw } : {}) });

  if (isAuth(host)) {
    const ISSUER = `https://${host}`;
    if (path === "/.well-known/oauth-authorization-server") {
      reply(res, 200, {
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        registration_endpoint: `${ISSUER}/register`,
        ...(revokes(host) ? { revocation_endpoint: `${ISSUER}/revoke` } : {}),
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    } else if (path === "/register" && req.method === "POST") {
      const meta = JSON.parse(raw) as { redirect_uris?: string[] };
      const id = `client-${randomBytes(6).toString("hex")}`;
      clients.set(id, meta.redirect_uris ?? []);
      reply(res, 201, { ...meta, client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000) });
    } else if (path === "/authorize" && req.method === "GET") {
      const q = url.searchParams;
      const client = q.get("client_id") ?? "";
      const redirect = q.get("redirect_uri") ?? "";
      if (!clients.get(client)?.includes(redirect) || q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) return reply(res, 400, { error: "invalid_request" }), true;
      const code = `code-${randomBytes(6).toString("hex")}`;
      codes.set(code, { client, challenge: q.get("code_challenge")!, redirect });
      const back = new URL(redirect);
      back.searchParams.set("code", code);
      back.searchParams.set("state", q.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      res.end();
    } else if (path === "/token" && req.method === "POST") {
      const form = new URLSearchParams(raw);
      if (form.get("grant_type") === "refresh_token") {
        if (!refresh.delete(form.get("refresh_token") ?? "")) return reply(res, 400, { error: "invalid_grant" }), true;
        reply(res, 200, issue(host));
      } else {
        const c = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
        if (!c || c.client !== form.get("client_id") || c.redirect !== form.get("redirect_uri") || c.challenge !== challenge) return reply(res, 400, { error: "invalid_grant" }), true;
        reply(res, 200, issue(host));
      }
    } else if (path === "/revoke" && req.method === "POST" && revokes(host)) {
      const form = new URLSearchParams(raw);
      const token = form.get("token") ?? "";
      // Both deletes run: a token is one or the other.
      const live = [access.delete(token), refresh.delete(token)].some(Boolean);
      revocations.push({ host, token, hint: form.get("token_type_hint"), client: form.get("client_id"), live });
      reply(res, 200, {});
    } else reply(res, 404, { error: "not_found" });
    return true;
  }
  const RESOURCE = host;
  const ISSUER = `https://${authOf(host) ?? ""}`;

  if (path.startsWith("/.well-known/")) {
    if (authOf(host) && path.startsWith("/.well-known/oauth-protected-resource")) reply(res, 200, { resource: `https://${RESOURCE}/mcp`, authorization_servers: [ISSUER] });
    else reply(res, 404, { error: "not_found" });
    return true;
  }
  if (authOf(host) && !(authorization?.startsWith("Bearer ") && access.has(authorization.slice(7)))) {
    return reply(res, 401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="https://${RESOURCE}/.well-known/oauth-protected-resource"` }), true;
  }
  if (path === "/redirect") {
    res.writeHead(302, { location: "https://other.connections.test/landed" });
    res.end();
    return true;
  }
  if (path === "/keyed" && !authorization?.startsWith("Bearer ")) return reply(res, 401, { error: "needs a key" }), true;
  reply(res, 200, { host, path: path + url.search, method: req.method, ...(raw ? { body: raw } : {}) }, { "set-cookie": "sid=from-the-server", "x-server": host });
  return true;
}
