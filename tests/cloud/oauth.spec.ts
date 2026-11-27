// appOS as the OAuth server for agents (docs/oauth.md): metadata, the consent page's API, the token endpoint,
// refresh and revocation, Client ID Metadata Documents and dynamic registration. Every refusal the spec names: a
// missing PKCE, a mismatched redirect, the iss parameter, a non-member, role capping, a code or refresh token
// replayed. Using a token at a file is tests/cloud/agents.spec.ts. Same stack as api.spec.ts.
import { expect, test } from "@playwright/test";
import { DASHBOARD } from "./apps";
import { Frame, Shell } from "./client";
import { REDIRECT, authorizeQuery, checkRequest, claimsOf, clientDoc, connect, decide, ownedFile, pkce, post, token, uniq } from "./agent";

test.describe("metadata", () => {
  test("the server's (RFC 8414): PKCE S256, iss in responses, client metadata documents, public clients", async () => {
    const res = await fetch(`${DASHBOARD}/.well-known/oauth-authorization-server`);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const m = await res.json();
    expect(m).toMatchObject({
      issuer: DASHBOARD,
      authorization_endpoint: `${DASHBOARD}/oauth/authorize`,
      token_endpoint: `${DASHBOARD}/oauth/token`,
      registration_endpoint: `${DASHBOARD}/oauth/register`,
      revocation_endpoint: `${DASHBOARD}/oauth/revoke`,
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
      token_endpoint_auth_methods_supported: ["none"],
    });
  });

  test("a resource's (RFC 9728) answers for any address alike, file or not; the origin's own stays the CLI's", async () => {
    const { address } = await ownedFile();
    const path = new URL(address).pathname;
    for (const p of [`${path}/mcp`, path, `/nobody-${uniq()}/nothing/mcp`]) {
      const res = await fetch(`${DASHBOARD}/.well-known/oauth-protected-resource${p}`);
      expect(res.status, p).toBe(200);
      expect(await res.json()).toEqual({ resource: `${DASHBOARD}${p}`, authorization_servers: [DASHBOARD], bearer_methods_supported: ["header"] });
    }
    expect((await fetch(`${DASHBOARD}/.well-known/oauth-protected-resource/api/x`)).status).toBe(404);
    const root = await (await fetch(`${DASHBOARD}/.well-known/oauth-protected-resource`)).json();
    expect(root.authorization_servers).not.toContain(DASHBOARD);
  });
});

test.describe("authorization code", () => {
  test("a member consents; the client gets a file token (role capped, aud the resource) and a refresh token", async () => {
    const { app, address, shell, owner, liveWorker } = await ownedFile();
    const bob = `bob-${uniq()}`;
    expect((await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "viewer" }))).status).toBe(200);
    const bobShell = await Shell.as(bob);
    const resource = `${address}/mcp`;
    const got = await connect(bobShell, resource);
    expect(got.checked).toMatchObject({ client: { name: "Test Agent", kind: "cimd", url: got.client_id, redirectHost: "127.0.0.1:43210", localhost: true }, role: "viewer", via: "mcp" });
    expect(got.checked.file.path).toBe(resource);
    const c = claimsOf(got.access);
    expect(c).toMatchObject({ iss: DASHBOARD, sub: bob, aud: resource, client_id: got.client_id, via: "mcp", role: "viewer", app: app.did });
    expect(got.refresh).toMatch(/^rt\./);
    // The owner's own: owner.
    const mine = await connect(shell, address);
    expect(claimsOf(mine.access).role).toBe("owner");
  });

  test("Deny sends access_denied back, with state and iss; nothing is granted", async () => {
    const { shell, address } = await ownedFile();
    const client_id = await clientDoc();
    const { challenge } = await pkce();
    const checked = await checkRequest(shell, authorizeQuery({ client_id, resource: address, code_challenge: challenge, state: "s1" }));
    const back = await decide(shell, checked.body.request, false);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ error: "access_denied", state: "s1", iss: DASHBOARD });
    expect(back.searchParams.has("code")).toBe(false);
  });

  test("refused on the page, never sent anywhere: an unknown client, a redirect URI it didn't register", async () => {
    const { shell, address } = await ownedFile();
    const { challenge } = await pkce();
    for (const client_id of ["agent", "http://agent.example/client.json", `https://agent-${uniq()}.example/missing.json`]) {
      const r = await checkRequest(shell, authorizeQuery({ client_id, resource: address, code_challenge: challenge }));
      expect(r.status, client_id).toBe(400);
      expect(r.body.error).toBe("invalid_client");
      expect(r.body.redirect).toBeUndefined();
    }
    // appOS's own hosts never publish a client (the store, the shell, apps' origins).
    for (const own of ["https://appos.assistant-ui.workers.dev/apps/x/client.json", `https://${"a".repeat(52)}.apps.auiusercontent.com/client.json`]) {
      const r = await checkRequest(shell, authorizeQuery({ client_id: own, resource: address, code_challenge: challenge }));
      expect(r.body.error, own).toBe("invalid_client");
      expect(r.body.message, own).toContain("appOS's own hosts");
    }
    // A document whose client_id is another URL's.
    const liar = await clientDoc({ client_id: "https://claude.ai/oauth/client.json" });
    expect((await checkRequest(shell, authorizeQuery({ client_id: liar, resource: address, code_challenge: challenge }))).body.error).toBe("invalid_client");
    const client_id = await clientDoc();
    for (const redirect_uri of ["https://evil.example/callback", "http://127.0.0.1:43210/other", "http://evil.example:43210/callback"]) {
      const r = await checkRequest(shell, authorizeQuery({ client_id, resource: address, code_challenge: challenge, redirect_uri }));
      expect(r.status, redirect_uri).toBe(400);
      expect(r.body.redirect).toBeUndefined();
    }
    // A loopback redirect URI at another port is the same client's (RFC 8252).
    expect((await checkRequest(shell, authorizeQuery({ client_id, resource: address, code_challenge: challenge, redirect_uri: "http://127.0.0.1:50000/callback" }))).status).toBe(200);
  });

  test("refused back to the client, with iss: no PKCE, plain PKCE, another response type, no resource", async () => {
    const { shell, address } = await ownedFile();
    const client_id = await clientDoc();
    const { challenge } = await pkce();
    for (const [params, error] of [
      [{ code_challenge: undefined }, "invalid_request"],
      [{ code_challenge: challenge, code_challenge_method: undefined }, "invalid_request"],
      [{ code_challenge: challenge, code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge: "short" }, "invalid_request"],
      [{ code_challenge: challenge, response_type: "token" }, "unsupported_response_type"],
      [{ code_challenge: challenge, resource: undefined }, "invalid_target"],
      [{ code_challenge: challenge, resource: "https://evil.example/ada/x" }, "invalid_target"],
    ] as const) {
      const r = await checkRequest(shell, authorizeQuery({ client_id, resource: address, state: "st", ...params }));
      expect(r.status, JSON.stringify(params)).toBe(400);
      expect(r.body.error).toBe(error);
      const back = new URL(r.body.redirect);
      expect(back.origin + back.pathname).toBe(REDIRECT);
      expect(Object.fromEntries(back.searchParams)).toMatchObject({ error, state: "st", iss: DASHBOARD });
    }
  });

  test("a file not shared with you is the same refusal as nothing at all", async () => {
    const { address } = await ownedFile();
    const stranger = await Shell.as(`stranger-${uniq()}`);
    const client_id = await clientDoc();
    const { challenge } = await pkce();
    const theirs = await checkRequest(stranger, authorizeQuery({ client_id, resource: `${address}/mcp`, code_challenge: challenge }));
    const nothing = await checkRequest(stranger, authorizeQuery({ client_id, resource: `${DASHBOARD}/nobody-${uniq()}/x/mcp`, code_challenge: challenge }));
    expect(theirs.body.error).toBe("invalid_target");
    expect(nothing.body.error).toBe("invalid_target");
    expect(theirs.body.message.replace(/https?:\S+/, "URL")).toBe(nothing.body.message.replace(/https?:\S+/, "URL"));
  });

  test("signed out: no request is checked; a request is its own person's", async () => {
    const { shell, address } = await ownedFile();
    const client_id = await clientDoc();
    const { challenge } = await pkce();
    const query = authorizeQuery({ client_id, resource: address, code_challenge: challenge });
    expect((await checkRequest(Shell.anonymous(), query)).status).toBe(401);
    const r = await checkRequest(shell, query);
    const other = await Shell.as(`other-${uniq()}`);
    const res = await other.fetch("/api/cloud/oauth/decide", post({ request: r.body.request, allow: true }));
    expect(res.status).toBe(403);
    // Another site can't decide for them: the dashboard refuses writes from other origins.
    const cross = await fetch(`${DASHBOARD}/api/cloud/oauth/decide`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ request: r.body.request, allow: true }) });
    expect(cross.status).toBe(403);
  });
});

test.describe("token endpoint", () => {
  async function codeFor(shell: Shell, resource: string, client_id?: string) {
    const client = client_id ?? (await clientDoc());
    const { verifier, challenge } = await pkce();
    const checked = await checkRequest(shell, authorizeQuery({ client_id: client, resource, code_challenge: challenge }));
    const back = await decide(shell, checked.body.request, true);
    return { client_id: client, verifier, code: back.searchParams.get("code")! };
  }

  test("refuses a wrong or missing verifier, another client, another redirect URI, another resource", async () => {
    const { shell, address } = await ownedFile();
    for (const [change, error] of [
      [{ code_verifier: "x".repeat(43) }, "invalid_grant"],
      [{ code_verifier: undefined }, "invalid_grant"],
      [{ client_id: "https://evil.example/client.json" }, "invalid_grant"],
      [{ redirect_uri: "http://127.0.0.1:43211/callback" }, "invalid_grant"],
      [{ resource: `${address}/other` }, "invalid_target"],
    ] as const) {
      const c = await codeFor(shell, address);
      const form: Record<string, string> = { grant_type: "authorization_code", code: c.code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: c.verifier };
      for (const [k, v] of Object.entries(change)) if (v === undefined) delete form[k];
      else form[k] = v;
      const t = await token(form);
      expect(t.status, JSON.stringify(change)).toBe(400);
      expect(t.body.error).toBe(error);
      expect(t.headers.get("cache-control")).toBe("no-store");
    }
    expect((await token({ grant_type: "password", client_id: "x" })).body.error).toBe("unsupported_grant_type");
    expect((await token({ grant_type: "authorization_code", client_id: "x", code: "nope" })).body.error).toBe("invalid_grant");
    // A parameter twice is malformed.
    const twice = await fetch(`${DASHBOARD}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=authorization_code&grant_type=refresh_token&client_id=x" });
    expect((await twice.json()).error).toBe("invalid_request");
  });

  test("a code redeemed twice revokes what it gave: the refresh token stops working", async () => {
    const { shell, address } = await ownedFile();
    const c = await codeFor(shell, address);
    const form = { grant_type: "authorization_code", code: c.code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: c.verifier };
    const first = await token(form);
    expect(first.status).toBe(200);
    const again = await token(form);
    expect(again.body.error).toBe("invalid_grant");
    expect((await token({ grant_type: "refresh_token", refresh_token: first.body.refresh_token, client_id: c.client_id })).body.error).toBe("invalid_grant");
  });

  test("refresh rotates; an old refresh token replayed revokes the grant; only its client refreshes", async () => {
    const { shell, address } = await ownedFile();
    const got = await connect(shell, address);
    const refresh = (rt: string, client_id = got.client_id) => token({ grant_type: "refresh_token", refresh_token: rt, client_id });
    expect((await refresh(got.refresh, "https://evil.example/client.json")).body.error).toBe("invalid_grant");
    const next = await refresh(got.refresh);
    expect(next.status).toBe(200);
    expect(next.body.refresh_token).not.toBe(got.refresh);
    expect(claimsOf(next.body.access_token)).toMatchObject({ aud: address, role: "owner" });
    expect((await refresh(got.refresh)).body.error).toBe("invalid_grant");
    // The replay ended the grant: the newest refresh token is dead too.
    expect((await refresh(next.body.refresh_token)).body.error).toBe("invalid_grant");
  });

  test("losing your role ends your agents: refresh is refused, and a role lowered caps the next token", async () => {
    const { owner, liveWorker, address } = await ownedFile();
    const bob = `bob-${uniq()}`;
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
    const bobShell = await Shell.as(bob);
    const got = await connect(bobShell, address);
    expect(claimsOf(got.access).role).toBe("editor");
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "viewer" }));
    const lowered = await token({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id });
    expect(claimsOf(lowered.body.access_token).role).toBe("viewer");
    await owner.json(`${liveWorker}/_members`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: bob }) });
    expect((await token({ grant_type: "refresh_token", refresh_token: lowered.body.refresh_token, client_id: got.client_id })).body.error).toBe("invalid_grant");
  });

  test("revocation needs a real token: a refresh token made up from an access token's claims revokes nothing", async () => {
    const { shell, address } = await ownedFile();
    const got = await connect(shell, address);
    const c = claimsOf(got.access) as { app: string; lw: string; gid: string };
    const forged = `rt.${Buffer.from(`${c.app}\n${c.lw}`).toString("base64url")}.${c.gid}.${"A".repeat(43)}`;
    const res = await fetch(`${DASHBOARD}/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: forged, client_id: got.client_id }).toString() });
    expect(res.status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id })).status).toBe(200);
    // Nor does a forged refresh token on the token endpoint: refused, and the grant lives on.
    expect((await token({ grant_type: "refresh_token", refresh_token: forged, client_id: got.client_id })).body.error).toBe("invalid_grant");
  });

  test("a file that is gone answers as any token that isn't valid", async () => {
    const { shell, owner, liveWorker, address } = await ownedFile();
    const got = await connect(shell, address);
    const other = await ownedFile();
    const theirs = await connect(other.shell, other.address);
    const c = claimsOf(theirs.access) as { app: string; lw: string };
    const made = `rt.${Buffer.from(`${c.app}\n${c.lw}`).toString("base64url")}.${"G".repeat(16)}.${"A".repeat(43)}`;
    const unknown = await token({ grant_type: "refresh_token", refresh_token: made, client_id: got.client_id });
    expect((await owner.json(`${liveWorker}/_delete`, post({}))).status).toBe(200);
    const gone = await token({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id });
    expect(gone.status).toBe(400);
    expect(gone.body).toEqual(unknown.body);
  });

  test("revocation (RFC 7009): a client revokes its own grant by either token; 200 whatever it sent", async () => {
    const { shell, address } = await ownedFile();
    const revoke = (form: Record<string, string>) =>
      fetch(`${DASHBOARD}/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
    const a = await connect(shell, address);
    // Another client can't revoke it.
    expect((await revoke({ token: a.refresh, client_id: "https://evil.example/client.json" })).status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: a.refresh, client_id: a.client_id })).status).toBe(200);
    const b = await connect(shell, address);
    expect((await revoke({ token: b.access, client_id: b.client_id })).status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: b.refresh, client_id: b.client_id })).body.error).toBe("invalid_grant");
    expect((await revoke({ token: "nonsense", client_id: "x" })).status).toBe(200);
  });
});

test.describe("dynamic registration (RFC 7591)", () => {
  test("a client registers, signs in like any other, and is shown as unverified", async () => {
    const { shell, address } = await ownedFile();
    const res = await fetch(`${DASHBOARD}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-client-ip": `ip-${uniq()}` },
      body: JSON.stringify({ client_name: "Old Agent", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none" }),
    });
    expect(res.status).toBe(201);
    const reg = await res.json();
    expect(reg).toMatchObject({ client_name: "Old Agent", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
    expect(reg.client_id).toMatch(/^dcr_/);
    const got = await connect(shell, address, reg.client_id);
    expect(got.checked.client).toMatchObject({ name: "Old Agent", kind: "dcr" });
    expect(got.checked.client.host).toBeUndefined();
    expect(got.checked.client.url).toBeUndefined();
    // Its redirect URI is unverified: a refusal shows on the page only, and Deny sends nobody there.
    const { challenge } = await pkce();
    const refused = await checkRequest(shell, authorizeQuery({ client_id: reg.client_id, resource: address }));
    expect(refused.body.error).toBe("invalid_request");
    expect(refused.body.redirect).toBeUndefined();
    const asked = await checkRequest(shell, authorizeQuery({ client_id: reg.client_id, resource: address, code_challenge: challenge }));
    const denied = await shell.fetch("/api/cloud/oauth/decide", post({ request: asked.body.request, allow: false }));
    expect(await denied.json()).toEqual({ denied: true });
  });

  test("refuses confidential clients, bad redirect URIs, and more than 20 from one place", async () => {
    const register = (ip: string, body: unknown) => fetch(`${DASHBOARD}/oauth/register`, { method: "POST", headers: { "content-type": "application/json", "x-test-client-ip": ip }, body: JSON.stringify(body) });
    const bad = `ip-${uniq()}`;
    expect((await (await register(bad, { redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" })).json()).error).toBe("invalid_client_metadata");
    expect((await (await register(bad, { redirect_uris: ["http://evil.example/cb"] })).json()).error).toBe("invalid_redirect_uri");
    expect((await (await register(bad, { redirect_uris: [] })).json()).error).toBe("invalid_redirect_uri");
    // Every attempt counts at the dashboard (20 a minute), and every registration in the cloud (20 an hour).
    const ip = `ip-${uniq()}`;
    for (let i = 0; i < 20; i++) expect((await register(ip, { redirect_uris: [REDIRECT] })).status).toBe(201);
    expect((await register(ip, { redirect_uris: [REDIRECT] })).status).toBe(429);
  });

  test("an IPv6 address counts as its /64", async () => {
    const net = `2001:db8:${Math.floor(Math.random() * 65535).toString(16)}:${Math.floor(Math.random() * 65535).toString(16)}`;
    const register = (ip: string) =>
      fetch(`${DASHBOARD}/oauth/register`, { method: "POST", headers: { "content-type": "application/json", "x-test-client-ip": ip }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    for (let i = 0; i < 20; i++) expect((await register(`${net}::${(i + 1).toString(16)}`)).status).toBe(201);
    expect((await register(`${net}:ffff:1:2:3`)).status).toBe(429);
  });
});

test("the consent page can't be framed, and deciding is a same-origin POST only", async () => {
  const page = await fetch(`${DASHBOARD}/oauth/authorize?client_id=x`);
  expect(page.status).toBe(200);
  expect(page.headers.get("content-type")).toContain("text/html");
  expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(page.headers.get("x-frame-options")).toBe("DENY");
  const { shell, address } = await ownedFile();
  const client_id = await clientDoc();
  const { challenge } = await pkce();
  const r = await checkRequest(shell, authorizeQuery({ client_id, resource: address, code_challenge: challenge }));
  expect((await shell.fetch(`/api/cloud/oauth/decide?request=${r.body.request}&allow=true`)).status).toBe(405);
  // No Origin at all (a form from nowhere, a script): refused as a write from another site.
  const bare = await fetch(`${DASHBOARD}/api/cloud/oauth/decide`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request: r.body.request, allow: true }) });
  expect(bare.status).toBe(403);
});

test("a client document is read with a size cap: one too big is no client", async () => {
  const { shell, address } = await ownedFile();
  const big = await clientDoc({ padding: "x".repeat(20_000) });
  const { challenge } = await pkce();
  const r = await checkRequest(shell, authorizeQuery({ client_id: big, resource: address, code_challenge: challenge }));
  expect(r.body.error).toBe("invalid_client");
  expect(r.body.message).toContain("too big");
});

test("registration, tokens and revocation answer only at their public paths, past the rate limit", async () => {
  const { shell, address } = await ownedFile();
  const got = await connect(shell, address);
  // Through the dashboard's /api/cloud proxy, with the person's session and the dashboard's own Origin (a script can
  // send that): nothing.
  const form = (body: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  const reg = await shell.fetch("/api/cloud/oauth/register", post({ redirect_uris: [REDIRECT] }));
  expect(reg.status).toBe(404);
  const tok = await shell.fetch("/api/cloud/oauth/token", form({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id }));
  expect(tok.status).toBe(404);
  const rev = await shell.fetch("/api/cloud/oauth/revoke", form({ token: got.refresh, client_id: got.client_id }));
  expect(rev.status).toBe(404);
  // The refresh token was neither used nor revoked there.
  expect((await token({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id })).status).toBe(200);
});

test("an app's own frame can't reach the consent API with the person's session", async () => {
  const { app, shell, address } = await ownedFile();
  const frame = await Frame.open(shell, app, "1.0.0");
  const client_id = await clientDoc();
  const { challenge } = await pkce();
  // The app's origin, with the person's cookie: refused like any other site.
  const res = await fetch(`${DASHBOARD}/api/cloud/oauth/request`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: frame.origin },
    body: JSON.stringify({ query: authorizeQuery({ client_id, resource: address, code_challenge: challenge }) }),
  });
  expect(res.status).toBe(403);
});
