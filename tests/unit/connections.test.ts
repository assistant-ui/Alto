// Connections' rules (cloud/connections.ts): the one place a credential joins a request and the hosts it refuses,
// what an app may send through a custom connection and get back, and appos.connections in the manifest
// (src/lib/swbn/manifest.ts).
import { describe, expect, it } from "vitest";
import { CUSTOM_ID, MAX_ANSWER, Refusal, answerOf, checkCustomRequest, parseCustomUrl, withCredential } from "../../cloud/connections";
import { PROVIDERS, providerOf } from "../../cloud/providers";
import { connectionsOf, parseConnections } from "../../src/lib/swbn/manifest";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof Refusal ? e.code : `threw ${String(e)}`;
  }
  return "ok";
};

describe("withCredential", () => {
  const hosts = ["api.example.com"];

  it("adds the token for the connection's own host, over https on 443", () => {
    const h = withCredential(new URL("https://api.example.com/v1/things?x=1"), hosts, new Headers({ accept: "application/json" }), "secret");
    expect(h.get("authorization")).toBe("Bearer secret");
    expect(h.get("accept")).toBe("application/json");
  });

  it("refuses every other host, scheme, port and a URL with credentials, so a token has no way there", () => {
    for (const url of [
      "https://evil.example/v1",
      "https://api.example.com.evil.example/v1",
      "https://sub.api.example.com/v1",
      "https://api.example.com:8443/v1",
      "http://api.example.com/v1",
      "https://user:pw@api.example.com/v1",
      "https://API.EXAMPLE.COM.:443/v1",
    ]) {
      expect(code(() => withCredential(new URL(url), hosts, new Headers(), "secret")), url).toBe("host");
    }
    // A connection with no hosts gets its token nowhere.
    expect(code(() => withCredential(new URL("https://api.example.com/"), [], new Headers(), "secret"))).toBe("host");
  });

  it("drops what the caller put where a credential goes", () => {
    const h = withCredential(new URL("https://api.example.com/"), hosts, new Headers({ authorization: "Bearer from-the-app", cookie: "a=1", "proxy-authorization": "Basic x" }), undefined);
    expect([h.get("authorization"), h.get("cookie"), h.get("proxy-authorization")]).toEqual([null, null, null]);
  });
});

describe("a custom connection's requests", () => {
  it("go to its own host only, as full https URLs", () => {
    const r = checkCustomRequest({ method: "post", url: "https://mcp.example.com/mcp?x=1", headers: { "Content-Type": "application/json", "Mcp-Session-Id": "s" }, body: "{}" }, "mcp.example.com");
    expect([r.method, r.url.href, r.body]).toEqual(["POST", "https://mcp.example.com/mcp?x=1", "{}"]);
    expect(Object.fromEntries(r.headers)).toEqual({ "content-type": "application/json", "mcp-session-id": "s" });
    expect(code(() => checkCustomRequest({ url: "https://evil.example/mcp" }, "mcp.example.com"))).toBe("host");
    expect(code(() => checkCustomRequest({ url: "https://mcp.example.com.evil.example/" }, "mcp.example.com"))).toBe("host");
    for (const url of ["http://mcp.example.com/", "https://mcp.example.com:8443/", "https://a:b@mcp.example.com/", "/mcp", "", 5]) {
      expect(code(() => checkCustomRequest({ url }, "mcp.example.com")), String(url)).toBe("bad-request");
    }
  });

  it("carry no credential or hop header of the app's, and bounded bodies", () => {
    const r = checkCustomRequest(
      { url: "https://h.example/", headers: { Authorization: "Bearer mine", Cookie: "c=1", "Proxy-Authorization": "x", Host: "evil.example", "Content-Length": "5", "X-Api-Version": "2", "bad name": "x", "x-long": "v".repeat(5000) } },
      "h.example",
    );
    expect(Object.fromEntries(r.headers)).toEqual({ "x-api-version": "2" });
    expect(code(() => checkCustomRequest({ url: "https://h.example/", body: "x" }, "h.example"))).toBe("bad-request");
    expect(code(() => checkCustomRequest({ method: "POST", url: "https://h.example/", body: "x".repeat(1024 * 1024 + 1) }, "h.example"))).toBe("bad-request");
    expect(code(() => checkCustomRequest({ method: "CONNECT", url: "https://h.example/" }, "h.example"))).toBe("bad-request");
    expect(code(() => checkCustomRequest({ url: "https://h.example/", headers: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`x-${i}`, "1"])) }, "h.example"))).toBe("bad-request");
    expect(code(() => checkCustomRequest(null, "h.example"))).toBe("bad-request");
  });

  it("answer with the status, the headers but never a cookie, and the body up to the cap", async () => {
    const res = new Response("data: 1\n\n", { status: 200, headers: { "content-type": "text/event-stream", "mcp-session-id": "s", "set-cookie": "sid=1" } });
    expect(await answerOf(res, () => true)).toEqual({ status: 200, headers: { "content-type": "text/event-stream", "mcp-session-id": "s" }, body: "data: 1\n\n" });
    await expect(answerOf(new Response(new Uint8Array(MAX_ANSWER + 1)), () => true)).rejects.toMatchObject({ code: "too-large" });
  });

  it("have an address that is https on 443, with no credentials or fragment", () => {
    expect(parseCustomUrl(" https://mcp.example.com/mcp ")?.href).toBe("https://mcp.example.com/mcp");
    for (const bad of ["http://mcp.example.com/", "https://mcp.example.com:444/", "https://a:b@mcp.example.com/", "https://mcp.example.com/#x", "ftp://x/", "", 5, "x".repeat(2100)]) expect(parseCustomUrl(bad)).toBeUndefined();
  });

  it("have ids no provider's name can be", () => {
    expect(CUSTOM_ID.test(`c_${"a".repeat(32)}`)).toBe(true);
    for (const id of Object.keys(PROVIDERS)) expect(CUSTOM_ID.test(id)).toBe(false);
    for (const name of ["__proto__", "constructor", "toString", "custom"]) expect(providerOf(name)).toBeUndefined();
  });
});

describe("appos.connections in the manifest", () => {
  it("names providers with their scopes, and custom", () => {
    expect(parseConnections({ github: { scopes: ["write"] }, custom: true })).toEqual({ github: { scopes: ["read", "write"] }, custom: true });
    expect(parseConnections({ custom: {} })).toEqual({ custom: true });
    expect(parseConnections({ google: { scopes: ["mail"] }, custom: false })).toBeUndefined();
    for (const v of [undefined, null, true, "custom", ["custom"], {}]) expect(parseConnections(v)).toBeUndefined();
  });

  it("reads appos.github as connections.github, for manifests and records from before", () => {
    expect(parseConnections(undefined, { scopes: ["read"] })).toEqual({ github: { scopes: ["read"] } });
    // connections.github wins when both are there.
    expect(parseConnections({ github: { scopes: ["read"] } }, { scopes: ["write"] })).toEqual({ github: { scopes: ["read"] } });
    expect(connectionsOf({ github: { scopes: ["read"] } })).toEqual({ github: { scopes: ["read"] } });
    expect(connectionsOf({ connections: { custom: true }, github: { scopes: ["read"] } })).toEqual({ custom: true });
    expect(connectionsOf({})).toBeUndefined();
    expect(connectionsOf(undefined)).toBeUndefined();
  });
});
