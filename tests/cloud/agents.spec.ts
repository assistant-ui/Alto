// A file's address for programs (docs/oauth.md): a request without a token gets appOS's 401 and the resource's
// metadata, the same whether a file is there or not; an agent's file token for exactly that address (or one above it)
// reaches the file's fetch() stamped as its person, with the role capped; every other token is the same 401. Revoking
// a grant ends its streams and WebSockets. A file open to the web stays anonymous for everyone else. Same stack as
// api.spec.ts.
import { expect, test } from "@playwright/test";
import { get as httpGet } from "node:http";
import { DASHBOARD } from "./apps";
import { Cli, Frame, Shell } from "./client";
import { REDIRECT, authorizeQuery, checkRequest, claimsOf, clientDoc, connect, decide, ownedFile, pkce, post, token, uniq } from "./agent";

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { headers });
const prm = (pathname: string) => `${DASHBOARD}/.well-known/oauth-protected-resource${pathname}`;

/** The 401 at an address: its challenge, and its body. */
async function challenge(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init);
  return { status: res.status, auth: res.headers.get("www-authenticate") ?? "", type: res.headers.get("content-type"), body: await res.text() };
}

test.describe("the 401", () => {
  test("names the resource's metadata from the path alone: a file and nothing look the same", async () => {
    const { address } = await ownedFile();
    const real = await challenge(`${address}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const none = await challenge(`${DASHBOARD}/nobody-${uniq()}/nothing/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(real.status).toBe(401);
    expect(real.auth).toBe(`Bearer resource_metadata="${prm(new URL(`${address}/mcp`).pathname)}"`);
    expect(none.auth).toMatch(/^Bearer resource_metadata="[^"]+\/nobody-[a-z0-9]+\/nothing\/mcp"$/);
    expect({ ...real, auth: "" }).toEqual({ ...none, auth: "" });
    // The metadata it names says appOS signs agents in for that resource.
    expect(await (await get(prm(new URL(`${address}/mcp`).pathname))).json()).toMatchObject({ resource: `${address}/mcp`, authorization_servers: [DASHBOARD] });
  });

  test("at git's routes: the repository's metadata, and a Basic challenge too", async () => {
    const { address } = await ownedFile();
    const r = await challenge(`${address}.git/info/refs?service=git-upload-pack`);
    expect(r.status).toBe(401);
    expect(r.auth).toContain(`Bearer resource_metadata="${prm(new URL(`${address}.git`).pathname)}"`);
    expect(r.auth).toContain('Basic realm="appOS"');
  });

  test("a browser loading the address gets the shell's page, as before; a page's own request is refused", async () => {
    const { address } = await ownedFile();
    const page = await get(address, { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", accept: "text/html" });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    // A browser that sends no fetch metadata (fetch() always does, so plain HTTP here): a GET for HTML.
    const legacy = await new Promise<string | undefined>((resolve, reject) =>
      httpGet(`${address}/mcp`, { headers: { accept: "text/html,application/xhtml+xml" } }, (r) => {
        r.resume();
        resolve(r.headers["content-type"]);
      }).on("error", reject),
    );
    expect(legacy).toContain("text/html");
    expect((await get(`${address}/mcp`, { origin: "https://evil.example" })).status).toBe(403);
    expect((await get(`${address}/mcp`, { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" })).status).toBe(403);
  });
});

test.describe("an agent's token", () => {
  test("reaches fetch() under its resource as its person: stamped, capped, no Authorization, no cookies back", async () => {
    const { app, address, owner, liveWorker } = await ownedFile();
    const bob = `bob-${uniq()}`;
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
    const got = await connect(await Shell.as(bob), address);
    const res = await get(`${address}/echo?x=1`, bearer(got.access));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ path: "/echo", auth: null, cookie: null, caller: { user: bob, roles: ["editor"], role: "editor", via: "mcp" }, identity: { user: bob, roles: ["editor"] } });
    expect(body.caller.grant).toBeUndefined();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-appos-leak")).toBeNull();
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    // The passport says the same.
    const p = await (await get(`${address}/passport`, bearer(got.access))).json();
    expect(p.principal).toMatchObject({ provider: "appos", sub: bob, scopes: ["editor"], claims: { app: app.did, roles: ["editor"], via: "mcp" } });
    // Writes reach it too, and the file's own path and a trailing slash are its root.
    expect(await (await fetch(`${address}/note`, { method: "POST", headers: bearer(got.access), body: "from the agent" })).text()).toBe("saved");
    expect((await (await get(`${address}/`, bearer(got.access))).json()).note).toBe("from the agent");
    // As git's password, too.
    const basic = `Basic ${Buffer.from(`x:${got.access}`).toString("base64")}`;
    expect((await (await get(`${address}/caller`, { authorization: basic })).json()).user).toBe(bob);
  });

  test("a role lowered caps the very next request; removed, the token is nothing", async () => {
    const { address, owner, liveWorker } = await ownedFile();
    const bob = `bob-${uniq()}`;
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
    const got = await connect(await Shell.as(bob), address);
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "viewer" }));
    expect((await (await get(`${address}/caller`, bearer(got.access))).json()).roles).toEqual(["viewer"]);
    await owner.json(`${liveWorker}/_members`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: bob }) });
    const r = await challenge(`${address}/caller`, { headers: bearer(got.access) });
    expect(r.status).toBe(401);
    expect(r.auth).toContain('error="invalid_token"');
  });

  test("wrong audience: a token for file A is nothing at file B, at a sibling with a longer name, or outside its path", async () => {
    const a = await ownedFile({ mcp: true });
    const got = await connect(a.shell, `${a.address}/mcp`);
    expect(await (await get(`${a.address}/mcp`, bearer(got.access))).json()).toMatchObject({ mcp: true, path: "/mcp" });
    const b = await ownedFile();
    const refusedAt = async (url: string) => {
      const r = await challenge(url, { headers: bearer(got.access) });
      expect(r.status, url).toBe(401);
      expect(r.auth, url).toContain('error="invalid_token"');
    };
    await refusedAt(`${b.address}/mcp`);
    await refusedAt(`${a.address}/echo`);
    await refusedAt(a.address);
    // A token for the MCP server is for /mcp alone: not under it, and not another spelling of it.
    for (const path of ["/mcp/x", "/MCP", "/Mcp/x", "/%6dcp", "/%4dCP/anything", "/mcp/"]) await refusedAt(`${a.address}${path}`);
    // Same owner, a file whose name only starts like it: its own address, never under A's.
    const longer = (await a.owner.json(`/actors/Probe?name=${encodeURIComponent(`${a.name}-2`)}`, { method: "POST" })).body.id as string;
    expect((await a.owner.json(`/actor/${longer}/claims`)).status).toBe(200);
    await refusedAt(`${a.address}-2/mcp`);
    await refusedAt(`${a.address}X/mcp`);
    // The platform's names are never the app's, even under the file.
    const whole = await connect(a.shell, a.address);
    expect((await get(`${a.address}/echo`, bearer(whole.access))).status).toBe(200);
    expect((await get(`${a.address}/_members`, bearer(whole.access))).status).toBe(401);
    // The file's token reaches its MCP server at /mcp, and every other spelling of that segment is the platform's
    // too: never fetch().
    expect((await (await get(`${a.address}/mcp`, bearer(whole.access))).json()).mcp).toBe(true);
    for (const path of ["/mcp/x", "/MCP", "/Mcp/x", "/%6dcp", "/%4dCP/anything", "/mcp/"]) {
      const r = await get(`${a.address}${path}`, bearer(whole.access));
      expect(r.status, path).toBe(404);
      expect(await r.json(), path).toMatchObject({ error: "no-mcp" });
    }
  });

  test("expired, tampered, foreign and app tokens are all the same 401", async () => {
    const { shell, address, app } = await ownedFile();
    const got = await connect(shell, address);
    const old = await token({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id, appos_test_age: String(2 * 3600) });
    expect(old.status).toBe(200);
    const [h, , s] = (got.access as string).split(".");
    const tampered = `${h}.${Buffer.from(JSON.stringify({ ...claimsOf(got.access), role: "owner", sub: "mallory" })).toString("base64url")}.${s}`;
    const appToken = await shell.appToken(app.did);
    for (const [name, t] of [["expired", old.body.access_token], ["tampered", tampered], ["app token", appToken], ["junk", "x.y.z"]] as const) {
      const r = await challenge(`${address}/caller`, { headers: bearer(t) });
      expect(r.status, name).toBe(401);
      expect(r.auth, name).toContain('error="invalid_token"');
    }
  });

  test("a revoked grant is nothing from the next request on; its WebSocket closes 4403 and its stream ends", async () => {
    const { shell, address } = await ownedFile();
    const got = await connect(shell, address);
    const other = await connect(shell, address);
    // A WebSocket and an event stream, each on its own grant's token.
    const ws = new WebSocket(`${address.replace(/^http/, "ws")}/ws`, { headers: bearer(got.access) } as unknown as string[]);
    const closed = new Promise<{ code: number }>((resolve) => ws.addEventListener("close", (e) => resolve({ code: e.code })));
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("websocket failed")));
    });
    const echoed = new Promise<string>((resolve) => ws.addEventListener("message", (e) => resolve(String(e.data))));
    ws.send("hi");
    expect(await echoed).toBe("echo hi");
    const stream = await get(`${address}/events`, bearer(got.access));
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("data: 0");
    // Revoked (RFC 7009) by its client.
    const res = await fetch(`${DASHBOARD}/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: got.refresh, client_id: got.client_id }).toString() });
    expect(res.status).toBe(200);
    expect((await closed).code).toBe(4403);
    let done = false;
    for (let i = 0; i < 20 && !done; i++) done = (await reader.read()).done;
    expect(done).toBe(true);
    expect((await get(`${address}/caller`, bearer(got.access))).status).toBe(401);
    // The person's other agent is untouched.
    expect((await get(`${address}/caller`, bearer(other.access))).status).toBe(200);
  });

  test("a file deleted, or renamed away, ends its tokens; a new file at the old address is not it", async () => {
    const { app, shell, owner, liveWorker, address, name } = await ownedFile();
    const got = await connect(shell, address);
    expect((await get(`${address}/caller`, bearer(got.access))).status).toBe(200);
    // Renamed: the old address names nothing, and the new one isn't the token's resource.
    const id = liveWorker.slice("/actor/".length);
    const renamed = await shell.fetch("/api/cloud/drive", post({ op: "rename", app: app.did, id, name: `${name} old` }));
    expect(renamed.status).toBe(200);
    expect((await get(`${address}/caller`, bearer(got.access))).status).toBe(401);
    expect((await get(`${address}%20old/caller`, bearer(got.access))).status).toBe(401);
    // A new file takes the old name: the token is still nothing there.
    const fresh = (await owner.json(`/actors/Probe?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
    expect((await owner.json(`/actor/${fresh}/claims`)).status).toBe(200);
    expect((await get(`${address}/caller`, bearer(got.access))).status).toBe(401);
    // Deleted (Trash): its own new tokens are nothing too.
    const now = await connect(shell, `${address}%20old`);
    expect((await get(`${address}%20old/caller`, bearer(now.access))).status).toBe(200);
    expect((await owner.json(`${liveWorker}/_delete`, post({}))).status).toBe(200);
    expect((await get(`${address}%20old/caller`, bearer(now.access))).status).toBe(401);
  });
});

test.describe("open to the web", () => {
  test("stays anonymous without an appOS token; with one, the same route is its person's", async () => {
    const { shell, owner, liveWorker, address } = await ownedFile({ openWeb: true });
    expect((await owner.json(`${liveWorker}/_openweb`, post({ open: true }))).status).toBe(200);
    const refs = `${address}.git/info/refs?service=git-upload-pack`;
    // Anonymous: nobody the platform vouches for; the app's own Basic login arrives untouched.
    const anon = await (await get(refs, { authorization: "Basic eDp5" })).json();
    expect(anon).toMatchObject({ auth: "Basic eDp5", caller: { roles: [], web: true }, identity: { user: null } });
    // An appOS token for the repository: its person.
    const got = await connect(shell, `${address}.git`);
    expect(claimsOf(got.access).via).toBe("git");
    const signed = await (await get(refs, bearer(got.access))).json();
    expect(signed).toMatchObject({ auth: null, caller: { roles: ["owner"], via: "git" } });
    // Anything but git's routes is never anonymous, open or not.
    expect((await get(`${address}/echo`)).status).toBe(401);
  });
});

test("the consent page and the token endpoint: a token for …/mcp is checked against …/mcp", async () => {
  const { shell, address } = await ownedFile();
  const client_id = await clientDoc();
  const { verifier, challenge: cc } = await pkce();
  const checked = await checkRequest(shell, authorizeQuery({ client_id, resource: `${address}/mcp`, code_challenge: cc }));
  const back = await decide(shell, checked.body.request, true);
  const t = await token({ grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id, redirect_uri: REDIRECT, code_verifier: verifier });
  expect(claimsOf(t.body.access_token).aud).toBe(`${address}/mcp`);
});

test.describe("where a file token works", () => {
  test("only at the file's address: never as an app token, at a CLI URL, or for the platform's own calls", async () => {
    const { app, shell, owner, liveWorker, address } = await ownedFile({ openWeb: true });
    const got = await connect(shell, address);
    // The shell's backend path and a CLI's URL take app tokens only.
    expect((await fetch(`${DASHBOARD}/api/cloud/app/v1${liveWorker}/caller`, { headers: { ...bearer(got.access), origin: DASHBOARD } })).status).toBe(401);
    expect((await fetch(`${Cli.liveWorkerUrl(app.did, liveWorker)}/caller`, { headers: bearer(got.access) })).status).toBe(401);
    // Under the file, the platform's names are never reached, whatever the method: no opening it to the web, no
    // deleting it, no sharing, no roles, no links.
    for (const call of ["_openweb", "_delete", "_members", "_links", "_invite", "_agents", "_rpc"]) {
      const r = await fetch(`${address}/${call}`, { method: "POST", headers: { ...bearer(got.access), "content-type": "application/json" }, body: JSON.stringify({ open: true }) });
      expect(r.status, call).toBe(401);
    }
    expect((await owner.json(`${liveWorker}/_info`)).body.openWeb).toBeNull();
  });

  test("losing your role closes your agent's WebSocket (4403) and ends its grant", async () => {
    const { owner, liveWorker, address } = await ownedFile();
    const bob = `bob-${uniq()}`;
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
    const got = await connect(await Shell.as(bob), address);
    const ws = new WebSocket(`${address.replace(/^http/, "ws")}/ws`, { headers: bearer(got.access) } as unknown as string[]);
    const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("websocket failed")));
    });
    await owner.json(`${liveWorker}/_members`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: bob }) });
    expect(await closed).toBe(4403);
    // Back in the file, the old grant is still gone.
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
    expect((await get(`${address}/caller`, bearer(got.access))).status).toBe(401);
    expect((await token({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id })).body.error).toBe("invalid_grant");
  });
});

test.describe("after the second review", () => {
  test("an app's HTML at an address keeps the platform's sandbox, never the shell's page policy", async () => {
    const { shell, address } = await ownedFile();
    const got = await connect(shell, address);
    const res = await get(`${address}/page`, bearer(got.access));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    // The 401 too.
    expect((await get(`${address}/page`)).headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
  });

  test("an agent's event stream ends when its token expires", async () => {
    const { shell, address } = await ownedFile();
    const got = await connect(shell, address);
    // A token with three seconds left (issued 3597 s ago; tests only).
    const short = await token({ grant_type: "refresh_token", refresh_token: got.refresh, client_id: got.client_id, appos_test_age: String(3600 - 3) });
    const stream = await get(`${address}/events`, bearer(short.body.access_token));
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("data: 0");
    const started = Date.now();
    let done = false;
    while (!done && Date.now() - started < 15_000) done = (await reader.read()).done;
    expect(done).toBe(true);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  test("a grant evicted by its person's 21st consent closes its WebSocket like a revoke", async () => {
    test.setTimeout(90_000);
    const { shell, address } = await ownedFile();
    const client = await clientDoc();
    const oldest = await connect(shell, address, client);
    const ws = new WebSocket(`${address.replace(/^http/, "ws")}/ws`, { headers: bearer(oldest.access) } as unknown as string[]);
    const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("websocket failed")));
    });
    for (let i = 0; i < 20; i++) await connect(shell, address, client);
    expect(await closed).toBe(4403);
    expect((await get(`${address}/caller`, bearer(oldest.access))).status).toBe(401);
  });
});

test.describe("an agent's request body", () => {
  const MB = 1024 * 1024;
  const fill = (n: number) => new Uint8Array(n).fill(7);
  /** A body sent chunked, with no Content-Length, as git sends a pack past its postBuffer. */
  const chunked = (n: number) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < n; i += 256 * 1024) c.enqueue(fill(Math.min(256 * 1024, n - i)));
        c.close();
      },
    });
  const send = (url: string, t: string, n: number, stream = false) =>
    fetch(url, { method: "POST", headers: bearer(t), body: stream ? chunked(n) : fill(n), ...(stream ? { duplex: "half" } : {}) } as RequestInit);

  test("1 MB, except git's push at the repository: up to the limit the build declares for git, sized or chunked", async () => {
    const limit = 2 * MB;
    const { shell, address } = await ownedFile({ openWeb: { maxBody: limit } });
    const file = await connect(shell, address);
    const repo = await connect(shell, `${address}.git`);
    const push = `${address}.git/git-receive-pack`;
    // git's push: past 1 MB, the app gets it whole, with a Content-Length or chunked.
    for (const stream of [false, true]) {
      const res = await send(push, repo.access, 1.5 * MB, stream);
      expect(res.status, `chunked: ${stream}`).toBe(200);
      expect((await res.json()).bytes).toBe(1.5 * MB);
    }
    // Past the build's limit: 413, sized or chunked.
    for (const stream of [false, true]) expect((await send(push, repo.access, limit + 1, stream)).status, `chunked: ${stream}`).toBe(413);
    // Everything else stays at 1 MB: git's fetch, the same route without .git, and any other path.
    expect((await send(`${address}.git/git-upload-pack`, repo.access, 1.5 * MB)).status).toBe(413);
    expect((await send(`${address}.git/git-upload-pack`, repo.access, 1.5 * MB, true)).status).toBe(413);
    expect((await send(`${address}/git-receive-pack`, file.access, 1.5 * MB)).status).toBe(413);
    expect((await send(`${address}/note`, file.access, 1.5 * MB)).status).toBe(413);
    expect((await send(`${address}/note`, file.access, 1.5 * MB, true)).status).toBe(413);
    expect(await (await send(`${address}/note`, file.access, 1000)).text()).toBe("saved");
  });

  test("only a writer's push gets the larger limit: a viewer's token stays at 1 MB, and so does a role lowered since", async () => {
    const { owner, liveWorker, address } = await ownedFile({ openWeb: { maxBody: 2 * MB } });
    const push = `${address}.git/git-receive-pack`;
    const bob = `bob-${uniq()}`;
    const vic = `vic-${uniq()}`;
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
    await owner.json(`${liveWorker}/_members`, post({ user: vic, role: "viewer" }));
    const editor = await connect(await Shell.as(bob), `${address}.git`);
    const viewer = await connect(await Shell.as(vic), `${address}.git`);
    expect((await send(push, editor.access, 1.5 * MB)).status).toBe(200);
    for (const stream of [false, true]) expect((await send(push, viewer.access, 1.5 * MB, stream)).status, `chunked: ${stream}`).toBe(413);
    expect((await send(push, viewer.access, 1000)).status).toBe(200);
    // Bob made a viewer: his editor's token is capped at once, and so is its body.
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "viewer" }));
    for (const stream of [false, true]) expect((await send(push, editor.access, 1.5 * MB, stream)).status, `chunked: ${stream}`).toBe(413);
  });

  test("a build that declares no limit for git keeps git's push at 1 MB too", async () => {
    const { shell, address } = await ownedFile();
    const repo = await connect(shell, `${address}.git`);
    expect((await send(`${address}.git/git-receive-pack`, repo.access, 1.5 * MB)).status).toBe(413);
    expect((await send(`${address}.git/git-receive-pack`, repo.access, 1.5 * MB, true)).status).toBe(413);
    expect((await send(`${address}.git/git-receive-pack`, repo.access, 1000)).status).toBe(200);
  });
});

test.describe("the Share sheet's agents (_agents)", () => {
  test("the owner sees and revokes everyone's; a member sees and revokes their own; never a CLI", async () => {
    const { app, sub, shell, owner, liveWorker, address } = await ownedFile();
    const bob = `bob-${uniq()}`;
    const carol = `carol-${uniq()}`;
    await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
    await owner.json(`${liveWorker}/_members`, post({ user: carol, role: "viewer" }));
    const bobShell = await Shell.as(bob);
    const mine = await connect(shell, address, await clientDoc({}, "Claude Code"));
    const bobs = await connect(bobShell, `${address}/mcp`);
    const [bobFrame, carolFrame] = await Promise.all([Frame.open(bobShell, app, "1.0.0"), Frame.open(await Shell.as(carol), app, "1.0.0")]);

    const all = (await owner.json(`${liveWorker}/_agents`)).body.agents as { id: string; user: string; name: string; via: string; resource: string }[];
    expect(all.map((a) => [a.user, a.name, a.via, a.resource]).sort()).toEqual(
      [
        [sub, "Claude Code", "mcp", address],
        [bob, "Test Agent", "mcp", `${address}/mcp`],
      ].sort(),
    );
    expect(JSON.stringify(all)).not.toMatch(/hash|secret|refresh/);
    const bobsList = (await bobFrame.json(`${liveWorker}/_agents`)).body.agents as { id: string }[];
    expect(bobsList.map((a) => a.id)).toEqual([all.find((a) => a.user === bob)!.id]);
    expect((await carolFrame.json(`${liveWorker}/_agents`)).body.agents).toEqual([]);
    // Bob can't revoke the owner's; a CLI can't touch agents at all.
    const ownersId = all.find((a) => a.user === sub)!.id;
    expect((await bobFrame.json(`${liveWorker}/_agents`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: ownersId }) })).status).toBe(403);
    const cli = await Cli.as(sub, app.did);
    expect((await cli.json(`${liveWorker}/_agents`)).status).toBe(403);
    // Bob revokes his own: his token is nothing from now on; the owner's agent works on.
    expect((await bobFrame.json(`${liveWorker}/_agents`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: bobsList[0]!.id }) })).status).toBe(200);
    expect((await get(`${address}/mcp`, bearer(bobs.access))).status).toBe(401);
    expect((await get(`${address}/caller`, bearer(mine.access))).status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: bobs.refresh, client_id: bobs.client_id })).body.error).toBe("invalid_grant");
  });

  test("the owner's Revoke closes that agent's WebSocket (4403) at once", async () => {
    const { shell, owner, liveWorker, address } = await ownedFile();
    const got = await connect(shell, address);
    const ws = new WebSocket(`${address.replace(/^http/, "ws")}/ws`, { headers: bearer(got.access) } as unknown as string[]);
    const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("websocket failed")));
    });
    const [agent] = (await owner.json(`${liveWorker}/_agents`)).body.agents as { id: string }[];
    expect((await owner.json(`${liveWorker}/_agents`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: agent!.id }) })).status).toBe(200);
    expect(await closed).toBe(4403);
    expect((await owner.json(`${liveWorker}/_agents`)).body.agents).toEqual([]);
  });
});
