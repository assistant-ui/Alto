// appOS's GitHub service rules (cloud/github.ts): what each scope lets an app send, what goes out and comes back,
// GitHub's token answers, and appos.github in the manifest (src/lib/swbn/manifest.ts).
import { describe, expect, it } from "vitest";
import { MAX_ANSWER, Refusal, answerOf, grantedScopes, needsRefresh, withCredential } from "../../cloud/connections";
import { authorizeUrl, checkRequest, github, githubBases, isGraphqlWrite, outgoingHeaders, tokensOf } from "../../cloud/github";
import { PROVIDERS } from "../../cloud/providers";
import { parseGithub } from "../../src/lib/swbn/manifest";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof Refusal ? e.code : `threw ${String(e)}`;
  }
  return "ok";
};

describe("checkRequest", () => {
  const read = ["read"] as const;
  const write = ["read", "write"] as const;

  it("reads with read scope, and writes only with write", () => {
    expect(checkRequest({ path: "/repos/o/r/pulls/1" }, read)).toEqual({ method: "GET", path: "/repos/o/r/pulls/1", headers: {}, body: null });
    expect(code(() => checkRequest({ method: "HEAD", path: "/repos/o/r" }, read))).toBe("ok");
    expect(code(() => checkRequest({ method: "POST", path: "/repos/o/r/issues", body: "{}" }, read))).toBe("scope");
    expect(code(() => checkRequest({ method: "DELETE", path: "/repos/o/r/git/refs/heads/x" }, read))).toBe("scope");
    expect(code(() => checkRequest({ method: "POST", path: "/repos/o/r/issues", body: "{}" }, write))).toBe("ok");
    // No scope at all: nothing.
    expect(code(() => checkRequest({ path: "/repos/o/r" }, []))).toBe("scope");
  });

  it("takes GraphQL queries as reads and anything else as writes", () => {
    const q = (query: unknown) => JSON.stringify({ query });
    expect(code(() => checkRequest({ method: "POST", path: "/graphql", body: q("query { viewer { login } }") }, read))).toBe("ok");
    expect(code(() => checkRequest({ method: "POST", path: "/graphql", body: q('{ search(query: "mutation") { issueCount } }') }, read))).toBe("ok");
    expect(code(() => checkRequest({ method: "POST", path: "/graphql", body: q("mutation { addStar(input: {}) { clientMutationId } }") }, read))).toBe("scope");
    expect(code(() => checkRequest({ method: "POST", path: "/graphql", body: q("# a comment\nmutation X { x }") }, read))).toBe("scope");
    expect(isGraphqlWrite("not json")).toBe(true);
    expect(isGraphqlWrite(JSON.stringify({ query: 3 }))).toBe(true);
    expect(isGraphqlWrite(JSON.stringify({ query: '"""mutation""" query { a }' }))).toBe(false);
  });

  it("sends only API paths on api.github.com", () => {
    expect(checkRequest({ path: "https://api.github.com/repos/o/r/pulls?page=2" }, read).path).toBe("/repos/o/r/pulls?page=2");
    for (const path of ["https://evil.example/x", "//evil.example/x", "repos/o/r", "/repos/o/../../user", "/repos/o/%2e%2e/x", "/repos/o/r%2fx", "/a b", "/x\n", "/" + "a".repeat(2100)]) {
      expect(code(() => checkRequest({ path }, read)), path).toBe("bad-request");
    }
  });

  it("never sends the token and App endpoints or the user's emails", () => {
    for (const path of ["/applications/1/grant", "/applications/x/token", "/authorizations", "/app", "/app/installations", "/installation/repositories", "/user/emails", "/user/public_emails"]) {
      expect(code(() => checkRequest({ path }, write)), path).toBe("bad-request");
    }
    expect(code(() => checkRequest({ path: "/apps/some-app" }, read))).toBe("ok");
    expect(code(() => checkRequest({ path: "/user" }, read))).toBe("ok");
  });

  it("keeps only the app's harmless headers, and checks bodies", () => {
    const r = checkRequest({ path: "/x", headers: { Authorization: "Bearer stolen", Accept: "application/vnd.github.raw+json", "If-None-Match": '"e"', Cookie: "c", "X-Evil": "1\r\nInjected: 1" } }, read);
    expect(r.headers).toEqual({ accept: "application/vnd.github.raw+json", "if-none-match": '"e"' });
    expect(code(() => checkRequest({ path: "/x", body: "x" }, read))).toBe("bad-request");
    expect(code(() => checkRequest({ method: "POST", path: "/x", body: "x".repeat(1024 * 1024 + 1) }, write))).toBe("bad-request");
    expect(code(() => checkRequest({ method: "POST", path: "/x", body: { a: 1 } as never }, write))).toBe("bad-request");
    expect(code(() => checkRequest({ method: "TRACE", path: "/x" }, write))).toBe("bad-request");
    expect(code(() => checkRequest(null, read))).toBe("bad-request");
  });

  it("goes out with appOS's authorization, whatever the app sent", () => {
    const h = withCredential(new URL("https://api.github.com/user"), github.hosts, outgoingHeaders({ accept: "text/plain" }), "tok");
    expect(h.get("authorization")).toBe("Bearer tok");
    expect(h.get("accept")).toBe("text/plain");
    expect(h.get("x-github-api-version")).toBe("2022-11-28");
    expect(outgoingHeaders({}).get("accept")).toBe("application/vnd.github+json");
    // The headers GitHub's own rules build carry no token: only withCredential adds one.
    expect(outgoingHeaders({ authorization: "Bearer stolen" }).get("authorization")).toBe("Bearer stolen");
    expect(h.get("authorization")).not.toContain("stolen");
  });

  it("is the provider table's github row: a request by path or by full URL, the token for api.github.com alone", () => {
    expect(PROVIDERS.github).toBe(github);
    expect(github.hosts).toEqual(["api.github.com"]);
    expect(github.check({ path: "/repos/o/r" }, read).url.href).toBe("https://api.github.com/repos/o/r");
    expect(github.check({ url: "https://api.github.com/repos/o/r?page=2" }, read).url.href).toBe("https://api.github.com/repos/o/r?page=2");
    expect(code(() => github.check({ url: "https://evil.example/repos/o/r" }, read))).toBe("bad-request");
    expect(code(() => github.check({ method: "POST", url: "https://api.github.com/repos/o/r/issues", body: "{}" }, read))).toBe("scope");
    expect(github.scopesOf(["write", "admin"])).toEqual(["read", "write"]);
  });
});

describe("answers", () => {
  it("passes GitHub's status, a few headers and the body", async () => {
    const res = new Response('{"a":1}', { status: 404, headers: { "content-type": "application/json", etag: '"x"', "set-cookie": "s=1", "x-ratelimit-remaining": "9" } });
    expect(await answerOf(res, github.answerHeader)).toEqual({ status: 404, headers: { "content-type": "application/json", etag: '"x"', "x-ratelimit-remaining": "9" }, body: '{"a":1}' });
  });

  it("refuses an answer past the cap", async () => {
    const big = new Response(new Uint8Array(MAX_ANSWER + 1));
    await expect(answerOf(big, github.answerHeader)).rejects.toMatchObject({ code: "too-large" });
  });
});

describe("OAuth", () => {
  it("builds GitHub's sign-in URL", () => {
    const u = new URL(authorizeUrl({ clientId: "Iv1.x", bases: githubBases() }, "https://app-os.example/settings/github", "st"));
    expect(u.origin + u.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(u.searchParams)).toEqual({ client_id: "Iv1.x", redirect_uri: "https://app-os.example/settings/github", state: "st", allow_signup: "false" });
    expect(githubBases("http://mock/gh")).toEqual({ api: "http://mock/gh/api", web: "http://mock/gh/web" });
  });

  it("reads GitHub's token answers, expiring or not, and its errors", () => {
    expect(tokensOf({ access_token: "a" }, 0)).toEqual({ access: "a" });
    expect(tokensOf({ access_token: "a", expires_in: 28800, refresh_token: "r", refresh_token_expires_in: 100 }, 1000)).toEqual({
      access: "a",
      expiresAt: 1000 + 28800_000,
      refresh: "r",
      refreshExpiresAt: 1000 + 100_000,
    });
    expect(code(() => tokensOf({ error: "bad_verification_code" }))).toBe("reconnect");
    expect(code(() => tokensOf({ error: "bad_refresh_token" }))).toBe("reconnect");
    expect(code(() => tokensOf(null))).toBe("unavailable");
  });

  it("refreshes a token within five minutes of its end, never one that doesn't expire", () => {
    expect(needsRefresh({ access: "a" }, 0)).toBe(false);
    expect(needsRefresh({ access: "a", expiresAt: 10 * 60_000 }, 0)).toBe(false);
    expect(needsRefresh({ access: "a", expiresAt: 4 * 60_000 }, 0)).toBe(true);
  });
});

describe("scopes", () => {
  it("runs a call with what the app declares and the person allowed, both", () => {
    expect(grantedScopes(["read", "write"], ["read"])).toEqual(["read"]);
    expect(grantedScopes(["read"], ["read", "write"])).toEqual(["read"]);
    expect(grantedScopes(undefined, ["read"])).toEqual([]);
    expect(grantedScopes(["read"], [])).toEqual([]);
  });

  it("reads appos.github from the manifest", () => {
    expect(parseGithub({ scopes: ["read"] })).toEqual({ scopes: ["read"] });
    expect(parseGithub({ scopes: ["write"] })).toEqual({ scopes: ["read", "write"] });
    expect(parseGithub(true)).toEqual({ scopes: ["read"] });
    expect(parseGithub({ scopes: ["admin", "read"] })).toEqual({ scopes: ["read"] });
    for (const v of [undefined, false, "read", ["read"], { scopes: [] }, { scopes: ["admin"] }, { scopes: "read" }]) expect(parseGithub(v)).toBeUndefined();
  });
});
