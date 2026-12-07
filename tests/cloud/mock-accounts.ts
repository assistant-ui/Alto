// A stand-in for assistant-ui accounts and for the public internet, for the
// cloud integration and e2e tests (playwright.cloud.config.ts), on the run's port (ports.ts).
//
// Accounts: aui-auth's own createLocalIssuer (real Ed25519 tokens shaped
// like accounts', PKCE checked, rotating refresh tokens) behind HTTP.
// Authorize signs in whoever the `mock_user` cookie names, or shows a
// one-field form: tests sign in as "alice" or "bob".
//
// Sign-out: like accounts (assistant-internal apps/accounts/lib/oidc/
// logout-hint.ts), tokens carry a `logout_hint` proof of the browser's
// session (`mock_sid`) and the client, and end-session ends the session only
// for a matching proof and the client's own post-logout URI; anything else
// gets a confirmation page and keeps the session.
//
// Public fetches: the cloud's test env sends every DID document, feed and
// bundle fetch to /fetch?url=…; tests register answers with
// POST /__control/route { url, status?, contentType?, body (base64) }.
//
// Anthropic: appOS's AI gateway (cloud/ai.ts) sends its model calls to
// /__mock/anthropic/v1/messages in tests (APPOS_TEST_AI); GET
// /__control/ai-calls lists them.
//
// GitHub: its sign-in and a few API routes under /__mock/github (APPOS_TEST_GITHUB), in mock-github.ts.
//
// Atmosphere: a PLC directory, a PDS and its authorization server under /__mock/atproto (APPOS_TEST_ATPROTO), in
// mock-atproto.ts. ?atproto_did= and ?atproto_handle= on /__control/token give a token accounts' link claims.
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createLocalIssuer } from "aui-auth/testing";
import { fakeAnthropicResponse, type FakeCall } from "./fake-anthropic.ts";
import { mockGithub } from "./mock-github.ts";
import { mockAtproto } from "./mock-atproto.ts";
import { ports } from "./ports.ts";

const PORT = ports.accounts;
const ORIGIN = `http://localhost:${PORT}`;
const issuer = await createLocalIssuer({ issuer: ORIGIN });

/**
 * Who is who: alice signs in with an assistant-ui.com email (the App Store's
 * rule, dashboard/store.ts). carol is in the assistant-ui organization with
 * another email, so the store turns her away. bob has neither. Every email
 * is verified, as accounts' are for anyone who can sign in.
 */
const EMAILS: Record<string, string> = { alice: "alice@assistant-ui.com" };
const emailOf = (sub: string) => EMAILS[sub] ?? `${sub}@test`;
const ORGS: Record<string, { id: string; slug: string; role: string }[]> = {
  carol: [{ id: "org_aui", slug: "assistant-ui", role: "member" }],
};
const orgsOf = (sub: string) => ORGS[sub] ?? [];

/** The accounts session's proof for a client, as accounts signs it into a first-party app's tokens. */
const SECRET = randomBytes(32);
const logoutHint = (sid: string, clientId: string) => createHmac("sha256", SECRET).update(`${sid}\0${clientId}`).digest("base64url");
/** Each client's post-logout URI, from the redirect URI it signed in with (accounts registers `<origin>/api/auth/logout-complete`). */
const postLogout = new Map<string, string>();
/** Sessions end-session ended, for tests. */
const ended: string[] = [];

type Route = { status: number; contentType: string; body: Buffer };
const routes = new Map<string, Route>();
const hits = new Map<string, number>();
const aiCalls: FakeCall[] = [];

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function cookie(req: IncomingMessage, name: string) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

async function send(res: ServerResponse, r: Response) {
  const headers: Record<string, string | string[]> = {};
  r.headers.forEach((v, k) => (headers[k] = v));
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}

const LOGIN_PAGE = (next: string) => `<!doctype html><meta charset="utf-8"><title>Mock accounts</title>
<form method="get" action="/__mock/login"><input type="hidden" name="next" value="${next.replace(/"/g, "&quot;")}">
<label>Sign in as <input name="sub" autofocus></label> <button>Continue</button></form>`;

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", ORIGIN);
    if (url.pathname === "/health") return void res.end("ok");
    // GitHub, for appOS's GitHub service (APPOS_TEST_GITHUB; tests/cloud/mock-github.ts).
    if (await mockGithub(req, res, url, () => body(req))) return;
    // The fake Atmosphere, for appOS's Atmosphere service (APPOS_TEST_ATPROTO; tests/cloud/mock-atproto.ts).
    if (await mockAtproto(req, res, url, () => body(req))) return;

    if (url.pathname === "/__control/route" && req.method === "POST") {
      const r = JSON.parse((await body(req)).toString()) as { url: string; status?: number; contentType?: string; body: string };
      routes.set(r.url, { status: r.status ?? 200, contentType: r.contentType ?? "application/json", body: Buffer.from(r.body, "base64") });
      return void res.end("ok");
    }
    if (url.pathname === "/__control/routes" && req.method === "DELETE") {
      routes.clear();
      hits.clear();
      return void res.end("ok");
    }
    // An access token as accounts would issue it to the test dashboard client
    // (aui-auth's cookie, for API-level tests that skip the browser flow).
    if (url.pathname === "/__control/token") {
      const sub = url.searchParams.get("sub") ?? "alice";
      const clientId = url.searchParams.get("client") ?? "appos-test";
      // ?name= and ?picture= set the profile claims; ?expiresIn= (seconds, may be negative) and ?audience= make a bad token.
      const name = url.searchParams.get("name") ?? sub;
      const picture = url.searchParams.get("picture");
      const expiresIn = url.searchParams.get("expiresIn");
      const audience = url.searchParams.get("audience");
      const atprotoDid = url.searchParams.get("atproto_did");
      const atprotoHandle = url.searchParams.get("atproto_handle");
      res.writeHead(200, { "content-type": "text/plain" });
      return void res.end(
        await issuer.mintAccessToken(
          { sub, clientId, name, ...(picture ? { picture } : {}), email: emailOf(sub), email_verified: true, orgs: orgsOf(sub), ...(atprotoDid ? { atproto_did: atprotoDid } : {}), ...(atprotoHandle ? { atproto_handle: atprotoHandle } : {}) },
          { ...(expiresIn ? { expiresIn: Number(expiresIn) } : {}), ...(audience ? { audience } : {}) },
        ),
      );
    }
    if (url.pathname === "/__mock/anthropic/v1/messages" && req.method === "POST") {
      return void (await send(res, fakeAnthropicResponse(JSON.parse((await body(req)).toString()), aiCalls, String(req.headers["x-api-key"] ?? ""))));
    }
    if (url.pathname === "/__control/ai-calls") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(aiCalls));
    }
    // Whether accounts still honours a refresh token (aui-auth revokes the app's own on sign-out).
    if (url.pathname === "/__control/revoked") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ revoked: issuer.isRevoked(url.searchParams.get("token") ?? "") }));
    }
    if (url.pathname === "/__control/ended") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(ended));
    }
    if (url.pathname === "/__control/hits") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(Object.fromEntries(hits)));
    }
    if (url.pathname === "/fetch") {
      const target = url.searchParams.get("url") ?? "";
      hits.set(target, (hits.get(target) ?? 0) + 1);
      const r = routes.get(target);
      if (!r) {
        res.writeHead(404, { "content-type": "text/plain" });
        return void res.end(`no mock for ${target}`);
      }
      res.writeHead(r.status, { "content-type": r.contentType, "content-length": String(r.body.length) });
      return void res.end(r.body);
    }

    if (url.pathname === "/__mock/login") {
      const sub = url.searchParams.get("sub") ?? "";
      const next = url.searchParams.get("next") ?? "/";
      res.writeHead(302, {
        "set-cookie": [`mock_user=${encodeURIComponent(sub)}; Path=/; HttpOnly`, `mock_sid=${randomBytes(16).toString("base64url")}; Path=/; HttpOnly`],
        location: next,
      });
      return void res.end();
    }
    if (url.pathname === "/api/auth/oauth2/authorize") {
      const sub = cookie(req, "mock_user");
      const sid = cookie(req, "mock_sid");
      if (!sub || !sid) {
        res.writeHead(200, { "content-type": "text/html" });
        return void res.end(LOGIN_PAGE(url.href));
      }
      // An avatar on another host, like accounts' Google and GitHub pictures
      // (tests answer or fail it with a browser route).
      const clientId = url.searchParams.get("client_id") ?? "";
      const redirect = url.searchParams.get("redirect_uri");
      if (redirect) postLogout.set(clientId, new URL("/api/auth/logout-complete", redirect).href);
      const claims = {
        name: sub,
        email: emailOf(sub),
        email_verified: true,
        picture: `https://avatars.mock.test/${encodeURIComponent(sub)}.png`,
        orgs: orgsOf(sub),
        logout_hint: logoutHint(sid, clientId),
      };
      res.writeHead(302, { location: issuer.authorize(url.href, { sub, claims }) });
      return void res.end();
    }
    if (url.pathname === "/api/auth/oauth2/end-session") {
      const q = url.searchParams;
      const sid = cookie(req, "mock_sid");
      const clientId = q.get("client_id") ?? "";
      const back = q.get("post_logout_redirect_uri") ?? "";
      const proven = sid !== undefined && postLogout.get(clientId) === back && q.get("logout_hint") === logoutHint(sid, clientId);
      if (!proven) {
        res.writeHead(200, { "content-type": "text/html" });
        return void res.end(`<!doctype html><meta charset="utf-8"><title>Mock accounts</title><h1>Sign out of assistant-ui?</h1>`);
      }
      ended.push(sid);
      res.writeHead(302, { location: back, "set-cookie": ["mock_user=; Path=/; Max-Age=0", "mock_sid=; Path=/; Max-Age=0"] });
      return void res.end();
    }
    if (url.pathname.startsWith("/api/auth/")) {
      const b = req.method === "POST" ? await body(req) : undefined;
      return void (await send(
        res,
        await issuer.fetch(url.href, {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: b && b.length ? new Uint8Array(b) : undefined,
        }),
      ));
    }
    res.writeHead(404);
    res.end("not found");
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
}).listen(PORT, () => console.log(`mock accounts on ${ORIGIN}`));
