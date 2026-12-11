// appOS's GitHub service (01-spec/09-github.md, cloud/github.ts): a person connects GitHub once, apps that declare
// appos.github call it through appOS, and no app ever sees the token. GitHub is the mock (tests/cloud/mock-github.ts).
// GitHub is the "github" connection (tests/cloud/connections.spec.ts has the rest); the apps here declare it and call
// it as apps built before connections do (appos.github in the manifest, env.appos.github), which must keep working.
// Same stack as api.spec.ts: the real workers under wrangler dev, no browser.
import { expect, test } from "@playwright/test";
import { DASHBOARD, MOCK, didKeyOf, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { connect, setRepos } from "./github";

const uniq = () => Math.random().toString(36).slice(2, 10);
const JSON_HEADERS = { "content-type": "application/json" };

const allow = (shell: Shell, did: string, scopes: string[] = ["read"], allowed = true) =>
  shell.fetch("/api/cloud/connections/github/apps", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ [did]: { allowed, scopes } }) });

const frameCall = async (shell: Shell, app: string, request: unknown, scopes = ["read"]) => {
  const res = await shell.fetch("/api/cloud/connections/call", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ app, declared: { github: { scopes } }, id: "github", request }) });
  return { status: res.status, body: (await res.json()) as any };
};

const githubCalls = async () => (await (await fetch(`${MOCK}/__control/github-calls`)).json()) as { path: string; authorization: string | null; login: string | null }[];

/**
 * TraceHub's access check on appOS (apps/tracehub/backend/access.ts, AUI-695), as this suite runs it: someone reads a
 * repository's traces when GitHub says they have write access to it (write, maintain or admin), as tracehub.aui.dev
 * decides. GET /access?repo=o/r answers it for the caller; /schedule asks from onSchedule, where no one is calling.
 */
const ACCESS_BACKEND = `
import { DurableObject } from "cloudflare:workers";
const WRITERS = ["write", "maintain", "admin"];
async function access(github, owner, repo) {
  try {
    const level = await github.permission(owner, repo);
    const ok = WRITERS.includes(level);
    return { read: ok, upload: ok, level, ...(ok ? {} : { reason: "TraceHub shows a repository's traces to people with write access to it on GitHub." }) };
  } catch (e) {
    return { read: false, upload: false, code: e.code, reason: e.message };
  }
}
export class Probe extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const gh = this.env.appos.github;
    if (url.pathname === "/access") {
      const [owner, repo] = (url.searchParams.get("repo") ?? "").split("/");
      return Response.json({ user: this.env.appos.caller()?.user, ...(await access(gh, owner, repo)) });
    }
    if (url.pathname === "/pull") {
      try {
        const res = await gh.fetch(url.searchParams.get("path"), { headers: { authorization: "Bearer from-the-app" } });
        return Response.json({
          status: res.status,
          etag: res.headers.get("etag"),
          body: await res.json(),
          caller: Object.keys(this.env.appos.caller() ?? {}),
          headers: [...request.headers.keys()].filter((k) => k.startsWith("x-appos-")),
        });
      } catch (e) {
        return Response.json({ code: e.code, message: e.message });
      }
    }
    if (url.pathname === "/write") {
      try {
        const res = await gh.fetch("/repos/acme/" + url.searchParams.get("repo") + "/issues", { method: "POST", body: { title: "x" } });
        return Response.json({ status: res.status });
      } catch (e) {
        return Response.json({ code: e.code });
      }
    }
    if (url.pathname === "/schedule") {
      await this.env.appos.schedule(1, { repo: url.searchParams.get("repo") });
      return Response.json({ ok: true });
    }
    if (url.pathname === "/scheduled") return Response.json(this.ctx.storage.kv.get("scheduled") ?? null);
    return new Response("probe");
  }
  async check(owner, repo) {
    return access(this.env.appos.github, owner, repo);
  }
  async onSchedule({ repo }) {
    const [owner, name] = repo.split("/");
    this.ctx.storage.kv.put("scheduled", await access(this.env.appos.github, owner, name));
  }
}
`;

test.describe("GitHub service", () => {
  test("Settings connects GitHub once, shows who, and disconnects; the token never comes back", async () => {
    const shell = await Shell.as(`alice-${uniq()}`);
    const login = `gh-${uniq()}`;
    const github = async () => ((await (await shell.fetch("/api/cloud/connections")).json()) as any).providers.github;
    const before = await github();
    expect(before).toEqual({ configured: true, connected: null, apps: {} });

    // A code from someone else's sign-in, or an old one, is refused.
    const stray = await shell.fetch("/api/cloud/connections/github/connect", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ code: "x.y", state: "not-ours" }) });
    expect(stray.status).toBe(400);

    const done = await connect(shell, login);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ login });
    const after = await github();
    expect(after.connected.login).toBe(login);
    expect(after.connected.avatar).toBe(`https://avatars.mock.test/${login}.png`);
    expect(JSON.stringify(after)).not.toContain("ghu_mock");

    // Signed out: nothing.
    expect((await Shell.anonymous().fetch("/api/cloud/connections")).status).toBe(401);

    // Disconnect: GitHub ends the authorization, and appOS forgets it.
    const off = await shell.fetch("/api/cloud/connections/github", { method: "DELETE", headers: { origin: DASHBOARD } });
    expect(await off.json()).toEqual({ revoked: true });
    expect((await github()).connected).toBeNull();
    expect((await githubCalls()).some((c) => c.path.endsWith("/grant") && c.login === login)).toBe(true);
  });

  test("an app's page calls GitHub through the shell, within the scopes it declares and the person allowed", async () => {
    const shell = await Shell.as(`alice-${uniq()}`);
    const login = `gh-${uniq()}`;
    const app = didKeyOf(await newSigner());
    await setRepos({ "acme/web": { [login]: "write" } });

    // Not connected yet, then connected but never asked.
    expect((await frameCall(shell, app, { path: "/repos/acme/web/pulls/1" })).body.error).toBe("not-connected");
    expect((await connect(shell, login)).status).toBe(200);
    expect((await frameCall(shell, app, { path: "/repos/acme/web/pulls/1" })).body.error).toBe("ask");
    // An app that declares nothing gets nothing.
    expect((await frameCall(shell, app, { path: "/repos/acme/web/pulls/1" }, [])).body.error).toBe("not-declared");

    expect((await allow(shell, app)).status).toBe(200);
    const pull = await frameCall(shell, app, { path: "/repos/acme/web/pulls/1", headers: { authorization: "Bearer stolen", accept: "application/vnd.github+json" } });
    expect(pull.status).toBe(200);
    expect(pull.body.status).toBe(200);
    expect(JSON.parse(pull.body.body).title).toBe("Pull 1 of acme/web");
    // GitHub's own Link-style full URLs work as paths.
    expect((await frameCall(shell, app, { path: "https://api.github.com/repos/acme/web/pulls/2" })).body.status).toBe(200);
    // GraphQL queries read; a mutation is a write.
    expect((await frameCall(shell, app, { method: "POST", path: "/graphql", body: JSON.stringify({ query: "query { viewer { login } }" }) })).body.status).toBe(200);
    expect((await frameCall(shell, app, { method: "POST", path: "/graphql", body: JSON.stringify({ query: "mutation { addStar(input: {}) { clientMutationId } }" }) })).body.error).toBe("scope");
    // Read scope: no writes, whatever the app asks.
    expect((await frameCall(shell, app, { method: "POST", path: "/repos/acme/web/issues", body: "{}" }, ["read", "write"])).body.error).toBe("scope");
    // Never the endpoints that manage tokens, nor anything off api.github.com.
    expect((await frameCall(shell, app, { method: "GET", path: "/applications/x/grant" })).body.error).toBe("bad-request");
    expect((await frameCall(shell, app, { path: "https://evil.example/repos/acme/web" })).body.error).toBe("bad-request");
    expect((await frameCall(shell, app, { path: "/repos/acme/../user/emails" })).body.error).toBe("bad-request");

    // The person allowed writes and the app declares them: GitHub decides the rest.
    await allow(shell, app, ["read", "write"]);
    expect((await frameCall(shell, app, { method: "POST", path: "/repos/acme/web/issues", body: "{}" }, ["read", "write"])).body.status).toBe(201);
    // Turned off.
    await allow(shell, app, ["read"], false);
    expect((await frameCall(shell, app, { path: "/repos/acme/web/pulls/1" })).body.error).toBe("denied");

    // What reached GitHub carried the person's token, never the app's header; no answer carried the token.
    const mine = (await githubCalls()).filter((c) => c.login === login);
    expect(mine.length).toBeGreaterThan(3);
    for (const c of mine) expect(c.authorization).toMatch(/^Bearer ghu_mock_/);
    expect(JSON.stringify(pull.body)).not.toContain("ghu_mock");
  });

  test("a LiveWorker checks the caller's write access to a repository (TraceHub's access rule) without the token", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: ACCESS_BACKEND, appos: { github: { scopes: ["read"] } } });
    const [a, b, c] = [`alice-${uniq()}`, `bob-${uniq()}`, `carol-${uniq()}`];
    const [la, lb] = [`gh-a-${uniq()}`, `gh-b-${uniq()}`];
    await setRepos({ "acme/private": { [la]: "write", [lb]: "read" }, "acme/admin": { [la]: "admin" } });

    const alice = await Shell.as(a);
    const frame = await Frame.open(alice, app, "1.0.0");
    const file = await frame.liveWorker();
    // Before alice connects GitHub, and before she allows the app.
    expect((await frame.json(`${file}/access?repo=acme/private`)).body).toMatchObject({ read: false, code: "not-connected" });
    expect((await connect(alice, la)).status).toBe(200);
    expect((await frame.json(`${file}/access?repo=acme/private`)).body).toMatchObject({ read: false, code: "ask" });
    await allow(alice, app.did);

    // Write and admin read; a repository GitHub shows her nothing on doesn't.
    expect((await frame.json(`${file}/access?repo=acme/private`)).body).toEqual({ user: a, read: true, upload: true, level: "write" });
    expect((await frame.json(`${file}/access?repo=acme/admin`)).body).toMatchObject({ read: true, level: "admin" });
    expect((await frame.json(`${file}/access?repo=acme/elsewhere`)).body).toMatchObject({ read: false, level: null });
    // The same over RPC.
    expect((await frame.rpc(file, "check", "acme", "private")).result).toMatchObject({ read: true, level: "write" });

    // bob, an editor of the file, connected as someone with only read access: no.
    expect((await frame.json(`${file}/_members`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ user: b, role: "editor" }) })).status).toBe(200);
    const bob = await Shell.as(b);
    const bobFrame = await Frame.open(bob, app, "1.0.0");
    await connect(bob, lb);
    await allow(bob, app.did);
    expect((await bobFrame.json(`${file}/access?repo=acme/private`)).body).toMatchObject({ user: b, read: false, level: "read" });
    // carol has a role but never connected GitHub: her own answer, never alice's.
    expect((await frame.json(`${file}/_members`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ user: c, role: "viewer" }) })).status).toBe(200);
    const carol = await Frame.open(await Shell.as(c), app, "1.0.0");
    expect((await carol.json(`${file}/access?repo=acme/private`)).body).toMatchObject({ user: c, read: false, code: "not-connected" });

    // The app's own authorization header goes nowhere; the caller it sees carries no ticket; GitHub's answer comes back.
    const pull = (await frame.json(`${file}/pull?path=/repos/acme/private/pulls/7`)).body;
    expect(pull).toMatchObject({ status: 200, body: { title: "Pull 7 of acme/private" } });
    expect(pull.caller).not.toContain("ticket");
    expect(pull.headers).toContain("x-appos-user");
    expect(pull.headers).not.toContain("x-appos-ticket");
    const seen = (await githubCalls()).filter((x) => x.path === "/repos/acme/private/pulls/7");
    expect(seen.at(-1)!.authorization).toMatch(/^Bearer ghu_mock_gh-a-/);
    // Read scope: no writes.
    expect((await frame.json(`${file}/write?repo=private`)).body).toEqual({ code: "scope" });

    // No one is calling in onSchedule: no GitHub as anyone, the owner included.
    await frame.json(`${file}/schedule?repo=acme/private`);
    await expect.poll(async () => (await frame.json(`${file}/scheduled`)).body, { timeout: 15_000 }).toMatchObject({ read: false, code: "no-caller" });
  });

  test("an app that doesn't declare appos.github gets nothing from env.appos.github", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: ACCESS_BACKEND });
    const sub = `alice-${uniq()}`;
    const shell = await Shell.as(sub);
    await connect(shell, `gh-${uniq()}`);
    await allow(shell, app.did);
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    expect((await frame.json(`${file}/access?repo=acme/private`)).body).toMatchObject({ read: false, code: "not-declared" });
    // A ticket a client makes up in the header is dropped before the app runs.
    expect((await frame.json(`${file}/access?repo=acme/private`, { headers: { "x-appos-ticket": "a".repeat(32) } })).body.code).toBe("not-declared");
  });
});
