// What every appOS host shares (docs/host-contract.md): schedules over a runtime's one wake primitive, and
// the auth adapter of a host with one account, signed in to by the same client code that signs in to accounts.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cli } from "aui-auth/cli";
import { afterAll, describe, expect, it } from "vitest";
import { agentScopes, singleUserAuth, type AuthStore } from "../../cloud/auth";
import { SCHEDULE_LIMITS, Schedules, type ScheduleExec } from "../../cloud/schedules";
import { generatePlatformKey, importSigningKey, importVerifyingKey, mintAppToken, verifyAppToken } from "../../cloud/token";

const scratch = mkdtempSync(join(tmpdir(), "appos-auth-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function sqlite(): ScheduleExec {
  const db = new DatabaseSync(":memory:");
  return (sql, ...params) => {
    const st = db.prepare(sql);
    if (/^\s*SELECT/i.test(sql)) return st.all(...params) as Record<string, unknown>[];
    st.run(...params);
    return [];
  };
}

describe("schedules (any runtime with SQLite and one wake)", () => {
  function make() {
    let now = 1_000_000;
    const alarms: (number | null)[] = [];
    const logs: string[] = [];
    const s = new Schedules({ exec: sqlite(), setAlarm: (at) => void alarms.push(at), now: () => now, log: (e) => void logs.push(e) });
    return { s, alarms, logs, advance: (ms: number) => (now += ms), now: () => now };
  }

  it("arms the earliest schedule, delivers what is due, and deletes it only after the handler resolved", async () => {
    const { s, alarms, advance, now } = make();
    const late = await s.schedule(now() + 5000, { n: 2 });
    const soon = await s.schedule(now() + 1000, { n: 1 });
    expect(alarms.at(-1)).toBe(now() + 1000);
    const seen: unknown[] = [];
    advance(1000);
    await s.run(async (id, data, info) => void seen.push([id, data, info]));
    expect(seen).toEqual([[soon, { n: 1 }, { attempt: 1 }]]);
    expect(alarms.at(-1)).toBe(now() + 4000);
    expect(await s.cancel(late)).toBe(true);
    expect(alarms.at(-1)).toBeNull();
  });

  it("a handler that throws runs again with the same id, after 5 s doubling to 5 min; a second wake at the same time does nothing", async () => {
    const { s, alarms, logs, advance, now } = make();
    const id = await s.schedule(now(), "x");
    const tries: number[] = [];
    const flaky = async (_id: string, _d: unknown, info: { attempt: number }) => {
      tries.push(info.attempt);
      if (info.attempt < 3) throw new Error("not yet");
    };
    await s.run(flaky);
    expect(alarms.at(-1)).toBe(now() + SCHEDULE_LIMITS.retryMs);
    await s.run(flaky); // too early: nothing is due
    expect(tries).toEqual([1]);
    advance(SCHEDULE_LIMITS.retryMs);
    await s.run(flaky);
    expect(alarms.at(-1)).toBe(now() + 2 * SCHEDULE_LIMITS.retryMs);
    advance(2 * SCHEDULE_LIMITS.retryMs);
    await s.run(flaky);
    expect(tries).toEqual([1, 2, 3]);
    expect(alarms.at(-1)).toBeNull();
    expect(logs).toEqual(["schedule-error", "schedule-error"]);
    void id;
  });

  it("a LiveWorker that can't run keeps its schedules; limits are refused", async () => {
    const { s, now } = make();
    await s.schedule(now(), "kept");
    await s.run(undefined);
    const seen: unknown[] = [];
    await s.run(async (_id, data) => void seen.push(data));
    expect(seen).toEqual(["kept"]);
    await expect(s.schedule("soon", 1)).rejects.toThrow(/delay in ms or a Date/);
    await expect(s.schedule(now() + SCHEDULE_LIMITS.aheadMs + 1000, 1)).rejects.toThrow(/a year/);
    await expect(s.schedule(now(), "x".repeat(SCHEDULE_LIMITS.dataBytes))).rejects.toThrow(/16 KB/);
    for (let i = 0; i < SCHEDULE_LIMITS.pending; i++) await s.schedule(now() + 1000, i);
    await expect(s.schedule(now(), 1)).rejects.toThrow(/at most 100/);
  });

  function count(exec: ScheduleExec) {
    return exec(`SELECT count(*) AS n FROM schedules`)[0]!.n as number;
  }

  it("the schedule being delivered doesn't count toward the cap: a handler at the cap re-arms itself", async () => {
    const exec = sqlite();
    let now = 1_000_000;
    const s = new Schedules({ exec, setAlarm: () => {}, now: () => now });
    await s.schedule(now, { tick: true });
    for (let i = 1; i < SCHEDULE_LIMITS.pending; i++) await s.schedule(now + 60_000, i);
    expect(count(exec)).toBe(SCHEDULE_LIMITS.pending);
    await expect(s.schedule(now, "one more")).rejects.toThrow(/at most 100/);
    const rearmed: string[] = [];
    await s.run(async () => void rearmed.push(await s.schedule(now + 1000, { tick: true })));
    expect(rearmed).toHaveLength(1);
    // The delivered one went; its re-arm took its place.
    expect(count(exec)).toBe(SCHEDULE_LIMITS.pending);
    await expect(s.schedule(now, "one more")).rejects.toThrow(/at most 100/);
    // A second schedule from the same handler is over the cap.
    now += 1000;
    let second: unknown;
    await s.run(async () => {
      await s.schedule(now + 1000, { tick: true });
      second = await s.schedule(now + 2000, "extra").catch((e: Error) => e.message);
    });
    expect(second).toMatch(/at most 100/);
  });

  it("a key replaces the pending schedule with that key, in any number; the earlier one never runs", async () => {
    const exec = sqlite();
    let now = 1_000_000;
    const alarms: (number | null)[] = [];
    const s = new Schedules({ exec, setAlarm: (at) => void alarms.push(at), now: () => now });
    let last = "";
    for (let i = 0; i < 500; i++) last = await s.schedule(now + 1000 + i, { tick: true, i }, { key: "tick" });
    expect(count(exec)).toBe(1);
    expect(alarms.at(-1)).toBe(now + 1000 + 499);
    // Other keys and unkeyed schedules stay.
    await s.schedule(now + 5000, { tick: true }, { key: "other" });
    await s.schedule(now + 5000, { tick: true });
    expect(count(exec)).toBe(3);
    // A later key replaces with its own time, earlier or later.
    const sooner = await s.schedule(now + 10, { tick: true, i: "sooner" }, { key: "tick" });
    expect(count(exec)).toBe(3);
    expect(alarms.at(-1)).toBe(now + 10);
    const seen: unknown[] = [];
    now += 10_000;
    await s.run(async (id, data) => void seen.push([id, data]));
    expect(seen).toEqual([
      [sooner, { tick: true, i: "sooner" }],
      [expect.any(String), { tick: true }],
      [expect.any(String), { tick: true }],
    ]);
    expect(seen.map((x) => (x as [string])[0])).not.toContain(last);
    // At the cap a key that replaces still goes in.
    for (let i = 0; i < SCHEDULE_LIMITS.pending - 1; i++) await s.schedule(now + 1000, i);
    await s.schedule(now + 1000, "keyed", { key: "k" });
    await expect(s.schedule(now, "unkeyed")).rejects.toThrow(/at most 100/);
    await s.schedule(now + 2000, "keyed again", { key: "k" });
    expect(count(exec)).toBe(SCHEDULE_LIMITS.pending);
    await expect(s.schedule(now, 1, { key: "" })).rejects.toThrow(/key/);
    await expect(s.schedule(now, 1, { key: "x".repeat(SCHEDULE_LIMITS.keyChars + 1) })).rejects.toThrow(/key/);
    await expect(s.schedule(now, 1, "tick")).rejects.toThrow(/options/);
  });

  it("a key doesn't replace the schedule being delivered; a schedule replaced before its turn in a batch isn't delivered", async () => {
    const exec = sqlite();
    const now = 1_000_000;
    const s = new Schedules({ exec, setAlarm: () => {}, now: () => now });
    const first = await s.schedule(now, "first", { key: "tick" });
    let rearmed = "";
    const seen: string[] = [];
    await s.run(async (id) => {
      seen.push(id);
      rearmed = await s.schedule(now + 1000, "next", { key: "tick" });
    });
    expect(seen).toEqual([first]);
    expect(exec(`SELECT id FROM schedules`)).toEqual([{ id: rearmed }]);
    // Two due in one batch: the first handler replaces the second, which then doesn't run.
    const a = await s.schedule(now - 1, "a");
    await s.schedule(now, "b", { key: "b" });
    const got: unknown[] = [];
    await s.run(async (id, data) => {
      got.push(data);
      if (id === a) await s.schedule(now + 5000, "b later", { key: "b" });
    });
    expect(got).toEqual(["a"]);
  });

  it("without a key nothing is replaced: identical payloads are separate schedules and count toward the cap", async () => {
    const exec = sqlite();
    const now = 1_000_000;
    const s = new Schedules({ exec, setAlarm: () => {}, now: () => now });
    const ids = new Set<string>();
    for (let i = 0; i < SCHEDULE_LIMITS.pending; i++) ids.add(await s.schedule(now + 1000 * (i + 1), { tick: true }));
    expect(ids.size).toBe(SCHEDULE_LIMITS.pending);
    expect(count(exec)).toBe(SCHEDULE_LIMITS.pending);
    await expect(s.schedule(now, { tick: true })).rejects.toThrow(/at most 100/);
  });
});

describe("a host with one account (singleUserAuth)", () => {
  const ORIGIN = "https://home.example";
  function make() {
    const kv = new Map<string, unknown>();
    const store: AuthStore = { get: <T>(k: string) => kv.get(k) as T | undefined, put: (k, v) => void kv.set(k, structuredClone(v)) };
    let now = Date.now();
    const auth = singleUserAuth({ origin: ORIGIN, user: { id: "u_owner", name: "Ada Example", image: "https://home.example/me.png" }, store, now: () => now });
    // The host's HTTP surface, as a CLI reaches it.
    const fetcher: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      return (await auth.handle(request)) ?? new Response("not found", { status: 404 });
    };
    return { auth, fetcher, kv, advance: (ms: number) => (now += ms) };
  }

  const APP = "did:web:apps.example:board";
  const NOM = { agent: "nom", app: APP };

  it("the same CLI code that signs in to accounts signs in here: device code, the owner's approval, tokens, refresh, revoke", async () => {
    const { auth, fetcher, advance } = make();
    const file = join(mkdtempSync(join(scratch, "t-")), "credentials.json");
    const client = cli({ issuer: ORIGIN, clientId: ORIGIN, audience: ORIGIN, app: ORIGIN, fetch: fetcher, file, deviceName: "test laptop", sleep: async () => {} });
    let shown: { user_code?: string; userCode?: string; verification_uri_complete?: string; verificationUriComplete?: string } = {};
    const user = await client.login(async (authorization) => {
      shown = authorization as typeof shown;
      const code = (shown.userCode ?? shown.user_code)!;
      expect(code).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
      // Nothing is issued before the owner approves on the host's page.
      expect(await auth.pending(code)).toMatchObject({ deviceName: "test laptop" });
      expect(await auth.approve("ZZZZ-ZZZZ", NOM)).toBe(false);
      // The owner names one of their agents and one app; a name that isn't one approves nothing.
      for (const agent of ["", "Nom", "agent:nom", "n".repeat(33)]) expect(await auth.approve(code, { agent, app: APP })).toBe(false);
      expect(await auth.approve(code, { agent: "nom", app: "" })).toBe(false);
      expect(await auth.approve(code, NOM)).toBe(true);
    });
    expect(user).toMatchObject({ id: "u_owner", name: "Ada Example" });
    const token = (await client.token())!;
    const signedIn = await auth.verify(token);
    expect(signedIn).toMatchObject({ id: "u_owner", name: "Ada Example", image: "https://home.example/me.png", login: { agent: "nom", app: APP, device: "test laptop" } });
    const login = signedIn!.login;
    expect(await auth.logins()).toEqual([login]);
    // Past its ten minutes the CLI refreshes by itself; the old token is no longer good.
    advance(11 * 60_000);
    expect(await auth.verify(token)).toBeNull();
    // (The CLI's own clock didn't move, so the refresh is sent by hand here: the grant it sends when a token is due.)
    const saved = JSON.parse(readFileSync(file, "utf8")) as { tokens: { refreshToken: string } };
    const refresh = (grant: string) => fetcher(`${ORIGIN}/api/auth/device/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: grant }) });
    const refreshed = (await (await refresh(saved.tokens.refreshToken)).json()) as { access_token: string; refresh_token: string };
    const fresh = refreshed.access_token;
    expect(fresh).not.toBe(token);
    // The same login goes on: its id, agent and app, and when its refresh token was last spent.
    expect(await auth.verify(fresh)).toMatchObject({ id: "u_owner", login: { id: login.id, agent: "nom", app: APP, at: login.at } });
    expect((await auth.logins())[0]!.used).toBeGreaterThan(login.at);
    // Refresh tokens rotate: the spent one is refused.
    expect((await refresh(saved.tokens.refreshToken)).status).toBe(400);
    // Garbage, another host's token, a tampered one.
    expect(await auth.verify("garbage")).toBeNull();
    const [h, p, sig] = fresh.split(".");
    expect(await auth.verify(`${h}.${p!.slice(0, -2)}xx.${sig}`)).toBeNull();
    const other = make();
    expect(await other.auth.verify(fresh)).toBeNull();
    // Logout forgets the login here (the refresh token it holds was spent by hand above, so the host ends nothing).
    await client.logout();
    expect(await client.token()).toBeNull();
    // Revoking the current refresh token ends the login, and its access tokens with it.
    await fetcher(`${ORIGIN}/api/auth/device/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refreshed.refresh_token }) });
    expect(await auth.logins()).toEqual([]);
    expect(await auth.verify(fresh)).toBeNull();
    expect((await refresh(refreshed.refresh_token)).status).toBe(400);
  });

  it("a CLI that names its app (the grant's resource) is approved for that app only", async () => {
    const { auth, fetcher } = make();
    const file = join(mkdtempSync(join(scratch, "t-")), "credentials.json");
    const client = cli({ issuer: ORIGIN, clientId: ORIGIN, audience: APP, app: ORIGIN, fetch: fetcher, file, sleep: async () => {} });
    await client.login(async (authorization) => {
      const code = (authorization as { userCode: string }).userCode;
      expect(await auth.pending(code)).toMatchObject({ app: APP });
      expect(await auth.approve(code, { agent: "nom", app: "did:web:apps.example:harvest" })).toBe(false);
      expect(await auth.approve(code, NOM)).toBe(true);
    });
    expect(await auth.verify((await client.token())!)).toMatchObject({ login: { agent: "nom", app: APP } });
    // A CLI from before names the host's origin, which is no app: the owner picks one.
    const post = (body: Record<string, string>) => fetcher(`${ORIGIN}/api/auth/device/code`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
    for (const resource of [ORIGIN, "did:nope", ""]) {
      const made = (await (await post({ resource })).json()) as { user_code: string };
      expect(await auth.pending(made.user_code)).not.toHaveProperty("app");
      expect(await auth.approve(made.user_code, { agent: "nom", app: "did:web:apps.example:harvest" })).toBe(true);
    }
  });

  it("a CLI that asks for host actions (scope) gets a host login with exactly those, approved as asked, and no app", async () => {
    const { auth, fetcher } = make();
    expect(agentScopes("openid profile email offline_access")).toEqual([]);
    expect(agentScopes("files:create openid apps:list")).toEqual(["apps:list", "files:create"]);
    expect(agentScopes("files:create files:delete")).toBeNull();
    const file = join(mkdtempSync(join(scratch, "t-")), "credentials.json");
    const scope = "openid profile offline_access apps:list files:create";
    const client = cli({ issuer: ORIGIN, clientId: ORIGIN, audience: ORIGIN, app: ORIGIN, scope, fetch: fetcher, file, deviceName: "mini", sleep: async () => {} });
    await client.login(async (authorization) => {
      const code = (authorization as { userCode: string }).userCode;
      expect(await auth.pending(code)).toMatchObject({ deviceName: "mini", scopes: ["apps:list", "files:create"] });
      expect(await auth.pending(code)).not.toHaveProperty("app");
      // Never as an app login, never with an action more or one less than asked.
      expect(await auth.approve(code, NOM)).toBe(false);
      expect(await auth.approve(code, { agent: "nom", scopes: ["files:create"] })).toBe(false);
      expect(await auth.approve(code, { agent: "nom", scopes: ["apps:list", "files:create", "files:create"] })).toBe(false);
      expect(await auth.approve(code, { agent: "Nom", scopes: ["apps:list", "files:create"] })).toBe(false);
      expect(await auth.approve(code, { agent: "nom", scopes: ["apps:list", "files:create"] })).toBe(true);
    });
    const token = (await client.token())!;
    const { login } = (await auth.verify(token))!;
    expect(login).toMatchObject({ agent: "nom", scopes: ["apps:list", "files:create"], device: "mini" });
    expect(login).not.toHaveProperty("app");
    expect(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString())).toMatchObject({ scope: "openid profile offline_access apps:list files:create" });
    // An app login's code can't be approved for host actions.
    const post = (body: Record<string, string>) => fetcher(`${ORIGIN}/api/auth/device/code`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
    const forApp = (await (await post({ resource: APP })).json()) as { user_code: string };
    expect(await auth.approve(forApp.user_code, { agent: "nom", scopes: [] })).toBe(false);
    // An action this host doesn't know, or host actions and an app at once, gets no code at all.
    for (const body of [{ scope: "openid files:delete" }, { scope: "files:create", resource: APP }] as Record<string, string>[]) {
      const res = await post(body);
      expect([res.status, ((await res.json()) as { error: string }).error]).toEqual([400, "invalid_scope"]);
    }
  });

  it("each login is its own: listed, revoked by id (its access tokens with it), the others untouched", async () => {
    const { auth, fetcher, kv } = make();
    const post = (path: string, body: Record<string, string>) => fetcher(`${ORIGIN}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
    const signIn = async (grant: { agent: string; app: string }) => {
      const made = (await (await post("/device/code", { device_name: "mini" })).json()) as { device_code: string; user_code: string };
      expect(await auth.approve(made.user_code, grant)).toBe(true);
      return (await (await post("/device/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: made.device_code })).json()) as { access_token: string; refresh_token: string };
    };
    const nom = await signIn(NOM);
    const scout = await signIn({ agent: "scout", app: "did:web:apps.example:harvest" });
    expect((await auth.logins()).map((l) => [l.agent, l.app])).toEqual([
      ["nom", APP],
      ["scout", "did:web:apps.example:harvest"],
    ]);
    const nomLogin = (await auth.verify(nom.access_token))!.login;
    expect(await auth.revoke("nope")).toBe(false);
    expect(await auth.revoke(nomLogin.id)).toBe(true);
    expect(await auth.verify(nom.access_token)).toBeNull();
    expect((await post("/device/token", { grant_type: "refresh_token", refresh_token: nom.refresh_token })).status).toBe(400);
    expect(await auth.verify(scout.access_token)).toMatchObject({ login: { agent: "scout" } });
    // An access token signed with the host's own key but naming no login (as before logins named an agent) is no good.
    const [h, p] = scout.access_token.split(".");
    const claims = JSON.parse(Buffer.from(p!, "base64url").toString()) as Record<string, unknown>;
    delete claims.sid;
    const saved = kv.get("auth:key") as { privateJwk: JsonWebKey };
    const signer = await crypto.subtle.importKey("jwk", saved.privateJwk, { name: "Ed25519" }, false, ["sign"]);
    const input = `${h}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
    const resigned = `${input}.${Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, signer, new TextEncoder().encode(input))).toString("base64url")}`;
    expect(await auth.verify(resigned)).toBeNull();
    // (The same token with its sid back is good: only the login decides.)
    const withSid = `${h}.${Buffer.from(JSON.stringify({ ...claims, sid: (await auth.logins())[0]!.id })).toString("base64url")}`;
    expect(await auth.verify(`${withSid}.${Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, signer, new TextEncoder().encode(withSid))).toString("base64url")}`)).toMatchObject({ login: { agent: "scout" } });
    await auth.revokeAll();
    expect(await auth.logins()).toEqual([]);
    expect(await auth.verify(scout.access_token)).toBeNull();
  });

  it("device routes are never a page's; unknown and expired codes get nothing; the app token trade works on its tokens", async () => {
    const { auth, fetcher, advance } = make();
    const post = (path: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
      fetcher(`${ORIGIN}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(body) });
    expect((await post("/device/code", {}, { origin: "https://evil.example" })).status).toBe(403);
    const made = (await (await post("/device/code", { device_name: "x" })).json()) as { device_code: string; user_code: string };
    const pendingRes = await post("/device/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: made.device_code });
    expect([pendingRes.status, ((await pendingRes.json()) as { error: string }).error]).toEqual([400, "authorization_pending"]);
    expect(((await (await post("/device/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: "nope" })).json()) as { error: string }).error).toBe("expired_token");
    advance(11 * 60_000);
    expect(await auth.approve(made.user_code, NOM)).toBe(false);
    expect((await fetcher(`${ORIGIN}/api/auth/oauth2/userinfo`)).status).toBe(401);
    expect(((await (await fetcher(`${ORIGIN}/api/auth/jwks`)).json()) as { keys: unknown[] }).keys.length).toBe(1);
    expect(await auth.handle(new Request(`${ORIGIN}/somewhere/else`))).toBeNull();
    // What a host does with a verified person: the same app token the cloud mints for a CLI.
    const k = await generatePlatformKey();
    const { token } = await mintAppToken(await importSigningKey(k.kid, k.privateJwk), { sub: "u_owner", aud: "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK", lbl: "x", name: "Ada Example", via: "cli", sid: "AAAAAAAAAAAAAAAA" });
    expect(await verifyAppToken(token, [await importVerifyingKey(k.kid, k.publicJwk)])).toMatchObject({ sub: "u_owner", via: "cli", name: "Ada Example", sid: "AAAAAAAAAAAAAAAA" });
  });
});
