// appOS as an OAuth server for agents (cloud/oauth.ts, cloud/agents.ts, docs/oauth.md): the pure parts. Clients'
// metadata and redirect URIs, PKCE, resources, codes and refresh tokens, and a file's grants over a Map.
import { describe, expect, it } from "vitest";
import { AgentGrants, isRefusal } from "../../cloud/agents";
import { ipKey } from "../../cloud/oauth-routes";
import {
  OAUTH,
  capRole,
  clientDocTtl,
  clientDocUrl,
  clientFrom,
  formatSecret,
  parseResource,
  parseResourcePath,
  parseSecret,
  redirectMatches,
  redirectWith,
  resourceMetadataUrl,
  serverMetadata,
  sha256B64,
  underResource,
  viaFor,
} from "../../cloud/oauth";
import { FILE_TOKEN_TYPE, TOKEN_TYPE, generatePlatformKey, importSigningKey, importVerifyingKey, mintAppToken, signPlatformJwt, verifyAppToken, verifyFileToken } from "../../cloud/token";

const ORIGIN = "https://appos.example";

describe("metadata", () => {
  it("says what MCP clients check: PKCE S256, iss in responses, client metadata documents, public clients", () => {
    const m = serverMetadata(ORIGIN);
    expect(m.issuer).toBe(ORIGIN);
    expect(m.code_challenge_methods_supported).toEqual(["S256"]);
    expect(m.authorization_response_iss_parameter_supported).toBe(true);
    expect(m.client_id_metadata_document_supported).toBe(true);
    expect(m.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(m.registration_endpoint).toBe(`${ORIGIN}/oauth/register`);
  });

  it("puts a resource's metadata at the well-known path before its path (RFC 9728 §3.1)", () => {
    expect(resourceMetadataUrl(`${ORIGIN}/ada/Notes/mcp`)).toBe(`${ORIGIN}/.well-known/oauth-protected-resource/ada/Notes/mcp`);
  });
});

describe("resources", () => {
  it("takes an address on this origin, or a URL under one, in one spelling", () => {
    expect(parseResource(`${ORIGIN}/ada/Work/Q4%20plan/mcp`, ORIGIN)).toEqual({ handle: "ada", segments: ["Work", "Q4 plan", "mcp"], url: `${ORIGIN}/ada/Work/Q4%20plan/mcp` });
    for (const bad of [
      `https://evil.example/ada/Notes`,
      `${ORIGIN}/ada`,
      `${ORIGIN}/ada/`,
      `${ORIGIN}/ada/Notes?x=1`,
      `${ORIGIN}/ada/Notes#f`,
      `${ORIGIN}/Ada/Notes`,
      `${ORIGIN}/api/Notes`,
      `${ORIGIN}/ada//Notes`,
      `${ORIGIN}/ada/%2e%2e/x`,
      `${ORIGIN}/ada/a%2Fb`,
      `https://u:p@appos.example/ada/Notes`,
      "ada/Notes",
      42,
    ]) {
      expect(parseResource(bad, ORIGIN), String(bad)).toBeUndefined();
    }
    expect(parseResourcePath("/ada/Notes", ORIGIN)?.url).toBe(`${ORIGIN}/ada/Notes`);
    // One spelling: percent-encoding decoded, one trailing slash dropped.
    expect(parseResource(`${ORIGIN}/ada/Q4%20plan/`, ORIGIN)?.url).toBe(`${ORIGIN}/ada/Q4%20plan`);
    expect(parseResource(`${ORIGIN}/ada/%51%34%20plan`, ORIGIN)?.segments).toEqual(["Q4 plan"]);
    expect(parseResource(`${ORIGIN}/ada/Notes//`, ORIGIN)).toBeUndefined();
    // Dot segments are resolved as URLs resolve them (WHATWG), then compared: never a way out of the address.
    expect(parseResource(`${ORIGIN}/ada/./Notes`, ORIGIN)?.url).toBe(`${ORIGIN}/ada/Notes`);
    expect(parseResource(`${ORIGIN}/ada/x/%2e%2e/Notes`, ORIGIN)?.url).toBe(`${ORIGIN}/ada/Notes`);
    expect(parseResource(`${ORIGIN}/ada/..`, ORIGIN)).toBeUndefined();
    expect(parseResourcePath("/ada/x/../Notes", ORIGIN)).toBeUndefined();
  });

  it("a token for a resource covers it and what is under it, never a sibling", () => {
    expect(underResource(["Notes"], ["Notes", "mcp"])).toBe(true);
    expect(underResource(["Notes"], ["notes"])).toBe(true);
    expect(underResource(["Notes", "mcp"], ["Notes"])).toBe(false);
    expect(underResource(["Notes", "mcp"], ["Notes", "git"])).toBe(false);
    expect(underResource(["Notes"], ["Notes2"])).toBe(false);
    expect(underResource(["notes"], ["notes-2"])).toBe(false);
    expect(underResource(["notes"], ["notesX", "mcp"])).toBe(false);
    expect(underResource(["Work", "notes"], ["Work", "notes", "mcp"])).toBe(true);
    expect(underResource(["Work", "notes"], ["Work"])).toBe(false);
  });

  it("a git resource is reached as git, anything else as its client says (mcp by default)", () => {
    expect(viaFor(parseResource(`${ORIGIN}/ada/repo.git`, ORIGIN)!, undefined)).toBe("git");
    expect(viaFor(parseResource(`${ORIGIN}/ada/Notes/mcp`, ORIGIN)!, undefined)).toBe("mcp");
    expect(viaFor(parseResource(`${ORIGIN}/ada/Notes`, ORIGIN)!, "cli")).toBe("cli");
    expect(viaFor(parseResource(`${ORIGIN}/ada/Notes`, ORIGIN)!, "root")).toBe("mcp");
  });

  it("an agent never does more than its person may now", () => {
    expect(capRole("owner", "viewer")).toBe("viewer");
    expect(capRole("viewer", "owner")).toBe("viewer");
    expect(capRole("editor", "editor")).toBe("editor");
  });
});

describe("clients", () => {
  it("a client_id is a metadata document's URL only as https on 443 at a public host, with a path", () => {
    expect(clientDocUrl("https://agent.example/client.json")?.href).toBe("https://agent.example/client.json");
    for (const bad of [
      "http://agent.example/client.json",
      "https://agent.example",
      "https://agent.example/",
      "https://agent.example:8443/client.json",
      "https://localhost/client.json",
      "https://10.0.0.1/client.json",
      "https://agent.example/a/../client.json",
      "https://agent.example/client.json?x",
      "https://agent.example/client.json#x",
      "https://u@agent.example/client.json",
      "https://AGENT.example/client.json",
    ]) {
      expect(clientDocUrl(bad), bad).toBeUndefined();
    }
  });

  const doc = { client_id: "https://agent.example/client.json", client_name: "Agent", redirect_uris: ["http://127.0.0.1:3000/cb", "https://agent.example/cb"], grant_types: ["authorization_code", "refresh_token"] };

  it("takes a document whose client_id is its own URL, with https or loopback redirect URIs, public", () => {
    const c = clientFrom(doc, "cimd", doc.client_id);
    expect(c).toMatchObject({ client_name: "Agent", kind: "cimd", redirect_uris: doc.redirect_uris, grant_types: ["authorization_code", "refresh_token"] });
    expect(() => clientFrom({ ...doc, client_id: "https://evil.example/client.json" }, "cimd", doc.client_id)).toThrow(/own URL/);
    expect(() => clientFrom({ ...doc, redirect_uris: ["http://agent.example/cb"] }, "cimd", doc.client_id)).toThrow(/https/);
    expect(() => clientFrom({ ...doc, redirect_uris: ["https://agent.example/cb#x"] }, "cimd", doc.client_id)).toThrow();
    expect(() => clientFrom({ ...doc, redirect_uris: [] }, "cimd", doc.client_id)).toThrow();
    expect(() => clientFrom({ ...doc, token_endpoint_auth_method: "private_key_jwt" }, "cimd", doc.client_id)).toThrow(/public/);
    expect(() => clientFrom({ ...doc, grant_types: ["client_credentials"] }, "cimd", doc.client_id)).toThrow();
    expect(() => clientFrom([], "dcr", "dcr_x")).toThrow();
  });

  it("cleans the name it shows: no control or direction characters, at most 80", () => {
    const c = clientFrom({ ...doc, client_name: "Claude‮ edoC\n" + "x".repeat(200) }, "cimd", doc.client_id);
    expect(c.client_name).not.toMatch(/[\u0000-\u001f‮]/);
    expect(c.client_name.length).toBeLessThanOrEqual(80);
    expect(clientFrom({ ...doc, client_name: " " }, "cimd", doc.client_id).client_name).toBe("agent.example");
  });

  it("matches a redirect URI exactly; a native client's loopback one at any port (RFC 8252), a web client's never", () => {
    const reg = ["http://127.0.0.1:3000/cb", "https://agent.example/cb"];
    for (const native of [true, false]) {
      expect(redirectMatches(reg, "https://agent.example/cb", native)).toBe(true);
      expect(redirectMatches(reg, "http://127.0.0.1:3000/cb", native)).toBe(true);
      expect(redirectMatches(reg, "http://127.0.0.1:51234/other", native)).toBe(false);
      expect(redirectMatches(reg, "http://localhost:3000/cb", native)).toBe(false);
      expect(redirectMatches(reg, "https://agent.example/cb/", native)).toBe(false);
      expect(redirectMatches(reg, "https://agent.example:443/cb?x=1", native)).toBe(false);
      expect(redirectMatches(reg, "https://evil.example/cb", native)).toBe(false);
      expect(redirectMatches(reg, "https://agent.example:8443/cb", native)).toBe(false);
      expect(redirectMatches(reg, undefined, native)).toBe(false);
    }
    expect(redirectMatches(reg, "http://127.0.0.1:51234/cb", true)).toBe(true);
    expect(redirectMatches(reg, "http://127.0.0.1:51234/cb", false)).toBe(false);
  });

  it("a client is native when it says so, or says nothing and returns only to loopback", () => {
    const loop = { ...doc, redirect_uris: ["http://127.0.0.1:3000/cb"] };
    expect(clientFrom(loop, "cimd", doc.client_id).native).toBe(true);
    expect(clientFrom({ ...loop, application_type: "web" }, "cimd", doc.client_id).native).toBe(false);
    expect(clientFrom(doc, "cimd", doc.client_id).native).toBe(false);
    expect(clientFrom({ ...doc, application_type: "native" }, "cimd", doc.client_id).native).toBe(true);
    expect(() => clientFrom({ ...doc, application_type: "service" }, "cimd", doc.client_id)).toThrow();
  });

  it("keeps a document as its Cache-Control says, within bounds", () => {
    expect(clientDocTtl("max-age=3600")).toBe(3600_000);
    expect(clientDocTtl("max-age=1")).toBe(OAUTH.clientDocMinS * 1000);
    expect(clientDocTtl("public, max-age=99999999")).toBe(OAUTH.clientDocMaxS * 1000);
    expect(clientDocTtl(null)).toBe(OAUTH.clientDocMinS * 1000);
  });

  it("sends the person back with the answer and the issuer (RFC 9207)", () => {
    const u = new URL(redirectWith("http://127.0.0.1:3000/cb?keep=1", { code: "c", state: "s", error: undefined }, ORIGIN));
    expect(Object.fromEntries(u.searchParams)).toEqual({ keep: "1", code: "c", state: "s", iss: ORIGIN });
  });
});

describe("codes and refresh tokens", () => {
  it("name their file and grant, and nothing else parses as one", () => {
    const s = { kind: "ac" as const, app: "did:key:zApp", id: "cloud-Probe-abc", grant: "A".repeat(16), secret: "B".repeat(43) };
    const raw = formatSecret(s);
    expect(parseSecret(raw, "ac")).toEqual(s);
    expect(parseSecret(raw, "rt")).toBeUndefined();
    expect(parseSecret(raw + "x", "ac")).toBeUndefined();
    expect(parseSecret(raw.replace(/\.[^.]+$/, ".short"), "ac")).toBeUndefined();
    expect(parseSecret("eyJ.eyJ.sig", "ac")).toBeUndefined();
  });
});

describe("tokens", () => {
  it("a file token and an app token never pass as each other", async () => {
    const k = await generatePlatformKey();
    const signing = await importSigningKey(k.kid, k.privateJwk);
    const verifying = await importVerifyingKey(k.kid, k.publicJwk);
    const claims = { iss: ORIGIN, sub: "ada", aud: `${ORIGIN}/ada/Notes`, client_id: "https://agent.example/client.json", via: "mcp", role: "editor", app: "did:key:zApp", lw: "cloud-Probe-abc", gid: "g".repeat(16) };
    const file = await signPlatformJwt(signing, FILE_TOKEN_TYPE, claims, OAUTH.accessS);
    expect(await verifyFileToken(file.token, [verifying], OAUTH.accessS)).toMatchObject(claims);
    await expect(verifyAppToken(file.token, [verifying])).rejects.toThrow(/type/);
    const app = await mintAppToken(signing, { sub: "ada", aud: "did:key:zApp", lbl: "x" });
    await expect(verifyFileToken(app.token, [verifying], OAUTH.accessS)).rejects.toThrow(/type/);
    // Same claims under the app token's type: still not a file token.
    const forged = await signPlatformJwt(signing, TOKEN_TYPE, claims, OAUTH.accessS);
    await expect(verifyFileToken(forged.token, [verifying], OAUTH.accessS)).rejects.toThrow(/type/);
  });

  it("refuses an expired file token, a long-lived one, another key's, and odd claims", async () => {
    const k = await generatePlatformKey();
    const signing = await importSigningKey(k.kid, k.privateJwk);
    const verifying = await importVerifyingKey(k.kid, k.publicJwk);
    const other = await generatePlatformKey();
    const otherVerifying = await importVerifyingKey(k.kid, other.publicJwk);
    const claims = { iss: ORIGIN, sub: "ada", aud: `${ORIGIN}/ada/Notes`, client_id: "c", via: "mcp", role: "editor", app: "did:key:zApp", lw: "cloud-Probe-abc", gid: "g".repeat(16) };
    const old = await signPlatformJwt(signing, FILE_TOKEN_TYPE, claims, OAUTH.accessS, Date.now() - 2 * 3600_000);
    await expect(verifyFileToken(old.token, [verifying], OAUTH.accessS)).rejects.toThrow(/expired/);
    const long = await signPlatformJwt(signing, FILE_TOKEN_TYPE, claims, OAUTH.accessS * 24);
    await expect(verifyFileToken(long.token, [verifying], OAUTH.accessS)).rejects.toThrow(/too long/);
    const ok = await signPlatformJwt(signing, FILE_TOKEN_TYPE, claims, OAUTH.accessS);
    await expect(verifyFileToken(ok.token, [otherVerifying], OAUTH.accessS)).rejects.toThrow(/signature/);
    const odd = await signPlatformJwt(signing, FILE_TOKEN_TYPE, { ...claims, via: "root" }, OAUTH.accessS);
    await expect(verifyFileToken(odd.token, [verifying], OAUTH.accessS)).rejects.toThrow();
    const noRole = await signPlatformJwt(signing, FILE_TOKEN_TYPE, { ...claims, role: "admin" }, OAUTH.accessS);
    await expect(verifyFileToken(noRole.token, [verifying], OAUTH.accessS)).rejects.toThrow();
  });
});

describe("a file's grants", () => {
  const store = () => {
    const m = new Map<string, unknown>();
    return {
      m,
      get: <T>(k: string) => structuredClone(m.get(k)) as T | undefined,
      put: (k: string, v: unknown) => void m.set(k, structuredClone(v)),
      delete: (k: string) => m.delete(k),
      list: <T>({ prefix }: { prefix: string }) => [...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)] as [string, T]),
    };
  };
  const verifier = "v".repeat(50);
  const base = { user: "ada", client: "https://agent.example/client.json", name: "Agent", kind: "cimd" as const, via: "mcp" as const, role: "editor" as const, resource: `${ORIGIN}/ada/Notes`, redirect: "http://127.0.0.1:3000/cb" };
  const editor = () => "editor" as const;

  async function consented(now = { t: 1_000_000 }) {
    const kv = store();
    const grants = new AgentGrants(kv, () => now.t);
    const made = await grants.consent({ ...base, challenge: await sha256B64(verifier) });
    return { grants, made, now, kv };
  }
  const redeemInput = (made: { grant: string; secret: string }, extra: Record<string, unknown> = {}) => ({
    grant: made.grant,
    secret: made.secret,
    client: base.client,
    redirect: base.redirect,
    verifier,
    roleOf: editor as (u: string) => "editor" | "viewer" | "owner" | null,
    ...extra,
  });
  async function redeemed() {
    const c = await consented();
    const r = await c.grants.redeem(redeemInput(c.made));
    if (isRefusal(r)) throw new Error(r.description);
    return { ...c, refresh: r.refresh };
  }

  it("keeps one key per grant", async () => {
    const { kv, made } = await consented();
    expect([...kv.m.keys()]).toEqual([`agent:${made.grant}`]);
  });

  it("redeems a code once, with the verifier, at the redirect URI, for its client; tokens carry the capped role", async () => {
    const { grants, made } = await consented();
    expect(grants.list()).toEqual([]);
    const r = await grants.redeem({ ...redeemInput(made), roleOf: () => "viewer" });
    expect(isRefusal(r)).toBe(false);
    if (isRefusal(r)) return;
    expect(r.role).toBe("viewer");
    expect(r.refresh).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(grants.list()).toMatchObject([{ id: made.grant, user: "ada", name: "Agent", via: "mcp", role: "editor" }]);
    expect(JSON.stringify(grants.list())).not.toContain("hash");
  });

  it("refuses a wrong verifier, a missing one, another redirect URI, another client, another resource, a late code", async () => {
    for (const [extra, error] of [
      [{ verifier: "w".repeat(50) }, "invalid_grant"],
      [{ verifier: undefined }, "invalid_grant"],
      [{ redirect: "http://127.0.0.1:4000/cb" }, "invalid_grant"],
      [{ client: "https://evil.example/client.json" }, "invalid_grant"],
      [{ resource: `${ORIGIN}/ada/Other` }, "invalid_target"],
      [{ secret: "x".repeat(43) }, "invalid_grant"],
    ] as const) {
      const { grants, made } = await consented();
      const r = await grants.redeem(redeemInput(made, extra));
      expect(isRefusal(r) && r.error, JSON.stringify(extra)).toBe(error);
    }
    const { grants, made, now } = await consented();
    now.t += (OAUTH.codeS + 1) * 1000;
    expect(isRefusal(await grants.redeem(redeemInput(made)))).toBe(true);
  });

  it("a code presented a second time revokes its grant, and so the token it gave", async () => {
    const { grants, made } = await consented();
    expect(isRefusal(await grants.redeem(redeemInput(made)))).toBe(false);
    expect(grants.check(made.grant, "ada", base.client, base.resource)).toBeDefined();
    const again = await grants.redeem(redeemInput(made));
    expect(isRefusal(again) && again.revoked?.id).toBe(made.grant);
    expect(grants.check(made.grant, "ada", base.client, base.resource)).toBeUndefined();
  });

  it("refresh rotates; any refresh token rotated out, however long ago, revokes the grant when replayed", async () => {
    const { grants, made, refresh } = await redeemed();
    const first = refresh;
    let current = refresh;
    // Past the 8 the first version remembered.
    for (let i = 0; i < 12; i++) {
      const next = await grants.refresh({ grant: made.grant, secret: current, client: base.client, roleOf: editor });
      if (isRefusal(next)) throw new Error(next.description);
      expect(next.refresh).not.toBe(current);
      current = next.refresh;
    }
    expect(isRefusal(await grants.refresh({ grant: made.grant, secret: current, client: "https://evil.example/c.json", roleOf: editor }))).toBe(true);
    const replay = await grants.refresh({ grant: made.grant, secret: first, client: base.client, roleOf: editor });
    expect(isRefusal(replay) && replay.revoked?.id).toBe(made.grant);
    expect(isRefusal(await grants.refresh({ grant: made.grant, secret: current, client: base.client, roleOf: editor }))).toBe(true);
  });

  it("a made-up refresh token revokes nothing", async () => {
    const { grants, made, refresh } = await redeemed();
    expect(isRefusal(await grants.refresh({ grant: made.grant, secret: "z".repeat(43), client: base.client, roleOf: editor }))).toBe(true);
    expect(grants.get(made.grant)).toBeDefined();
    expect(isRefusal(await grants.refresh({ grant: made.grant, secret: refresh, client: base.client, roleOf: editor }))).toBe(false);
  });

  it("revocation needs a token of the grant: a made-up secret or another client revokes nothing (RFC 7009)", async () => {
    const { grants, made, refresh } = await redeemed();
    expect(await grants.revokeWith(made.grant, base.client, { secret: "z".repeat(43) })).toBeUndefined();
    expect(await grants.revokeWith(made.grant, "https://evil.example/c.json", { secret: refresh })).toBeUndefined();
    expect(grants.get(made.grant)).toBeDefined();
    // A rotated-out refresh token is still its own: it may end it.
    const next = await grants.refresh({ grant: made.grant, secret: refresh, client: base.client, roleOf: editor });
    if (isRefusal(next)) throw new Error(next.description);
    expect((await grants.revokeWith(made.grant, base.client, { secret: refresh }))?.id).toBe(made.grant);
    expect(grants.get(made.grant)).toBeUndefined();
    // An access token whose signature was checked, for its client.
    const other = await redeemed();
    expect((await other.grants.revokeWith(other.made.grant, base.client, { verified: true }))?.id).toBe(other.made.grant);
  });

  it("someone with no role left gets nothing, and their grant goes", async () => {
    const { grants, made } = await consented();
    const r = await grants.redeem({ ...redeemInput(made), roleOf: () => null });
    expect(isRefusal(r) && r.revoked?.id).toBe(made.grant);
  });

  it("check: only the grant's person, client and resource, and only once redeemed and while it lives; revoke ends it", async () => {
    const { grants, made } = await consented();
    expect(grants.check(made.grant, "ada", base.client, base.resource)).toBeUndefined();
    await grants.redeem(redeemInput(made));
    expect(grants.check(made.grant, "bob", base.client, base.resource)).toBeUndefined();
    expect(grants.check(made.grant, "ada", "https://evil.example/c.json", base.resource)).toBeUndefined();
    expect(grants.check(made.grant, "ada", base.client, `${ORIGIN}/ada/Other`)).toBeUndefined();
    expect(grants.check(made.grant, "ada", base.client, base.resource)?.id).toBe(made.grant);
    expect(grants.revoke(made.grant)?.id).toBe(made.grant);
    expect(grants.check(made.grant, "ada", base.client, base.resource)).toBeUndefined();
    expect(grants.list()).toEqual([]);
  });

  it("a person keeps at most OAUTH.grantsPerUser grants on a file; codes never redeemed go", async () => {
    const now = { t: 1_000_000 };
    const grants = new AgentGrants(store(), () => now.t);
    const ids: string[] = [];
    for (let i = 0; i < OAUTH.grantsPerUser + 3; i++) {
      now.t += 1000;
      const made = await grants.consent({ ...base, challenge: await sha256B64(verifier) });
      await grants.redeem(redeemInput(made));
      ids.push(made.grant);
    }
    const live = grants.list().map((g) => g.id);
    expect(live.length).toBe(OAUTH.grantsPerUser);
    expect(live).not.toContain(ids[0]);
    // The consent that made room says which went, so the runner ends what they have open.
    now.t += 1000;
    const next = await grants.consent({ ...base, challenge: await sha256B64(verifier) });
    expect(next.evicted.map((g) => g.id)).toEqual([live[0]]);
    const stale = await grants.consent({ ...base, user: "bob", challenge: await sha256B64(verifier) });
    now.t += (OAUTH.codeS + 1) * 1000;
    const after = await grants.consent({ ...base, user: "bob", challenge: await sha256B64(verifier) });
    expect(grants.get(stale.grant)).toBeUndefined();
    expect(after.evicted.map((g) => g.id)).toContain(stale.grant);
    // Ada's newest consent made room and was never redeemed, so it ran out too: one fewer than the cap is left.
    expect(after.evicted.map((g) => g.id)).toContain(next.grant);
    expect(grants.revokeUser("ada").length).toBe(OAUTH.grantsPerUser - 1);
  });
});

describe("rate limits", () => {
  it("count an IPv6 address by its /64, an IPv4 address as itself", () => {
    expect(ipKey("203.0.113.7")).toBe("203.0.113.7");
    expect(ipKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:db8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:0db8:0001:0002:ffff::1")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
  });
});
