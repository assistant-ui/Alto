// Connections (01-spec/10-connections.md, cloud/connections.ts): appOS holds a person's key or sign-in for a server
// and makes an app's calls there, so no app ever sees one. The servers are the mock's (tests/cloud/mock-connections.ts),
// which records what reached which host with which Authorization; GitHub is tests/cloud/github.spec.ts.
// Same stack as api.spec.ts: the real workers under wrangler dev, no browser.
import { expect, test } from "@playwright/test";
import { DASHBOARD, MOCK, didKeyOf, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { connect as connectGithub, setRepos } from "./github";

const uniq = () => Math.random().toString(36).slice(2, 10);
const JSON_HEADERS = { "content-type": "application/json" };
const DECLARED = { custom: true };

type Call = { host: string; path: string; method: string; authorization: string | null; cookie: string | null; body?: string };
const calls = async () => (await (await fetch(`${MOCK}/__control/connection-calls`)).json()) as Call[];
const post = async (shell: Shell, path: string, body: unknown) => {
  const res = await shell.fetch(`/api/cloud/connections${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
/** The shell's dialog, once the person typed `key` there (or connects with none). */
const add = (shell: Shell, target: { app: string; liveWorker?: string; url: string; label?: string }, key?: string) => post(shell, "/custom", { ...target, ...(key ? { key } : {}) });
/** An app's page calling through the shell. */
const pageCall = (shell: Shell, app: string, id: string, request: unknown, declared: unknown = DECLARED) => post(shell, "/call", { app, declared, id, request });
/** The file's id as the shell names it, from the handle path a Frame makes (/actor/<id>). */
const idOf = (file: string) => file.slice("/actor/".length);

/**
 * A LiveWorker that uses env.appos.connections every way an app can, and tries what it must not be able to do:
 * /fetch sends its own Authorization and Cookie along, /direct fetches the server itself, /seen lists everything the
 * platform handed it.
 */
const BACKEND = `
import { DurableObject } from "cloudflare:workers";
const answer = async (fn) => {
  try {
    return Response.json(await fn());
  } catch (e) {
    return Response.json({ code: e.code ?? "threw", message: e.message });
  }
};
const through = async (c, id, url, method) => {
  const res = await c.fetch(id, url, { method: method ?? "GET", headers: { authorization: "Bearer from-the-app", cookie: "from=the-app", "x-app": "1" }, ...(method === "POST" ? { body: { hello: "there" } } : {}) });
  return { status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() };
};
export class Probe extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const q = (name) => url.searchParams.get(name);
    const c = this.env.appos.connections;
    if (url.pathname === "/list") return answer(async () => ({ list: await c.list() }));
    if (url.pathname === "/fetch") return answer(() => through(c, q("id"), q("url"), q("method")));
    if (url.pathname === "/direct") return answer(async () => {
      const res = await fetch(q("url"), { headers: { authorization: "Bearer from-the-app" } });
      return { status: res.status, body: (await res.text()).slice(0, 200) };
    });
    if (url.pathname === "/seen") {
      return Response.json({
        headers: Object.fromEntries(request.headers),
        caller: this.env.appos.caller(),
        appos: Object.keys(this.env.appos),
        connections: Object.keys(c),
        env: Object.keys(this.env),
      });
    }
    if (url.pathname === "/schedule") {
      await this.env.appos.schedule(1, { id: q("id"), url: q("url") });
      return Response.json({ ok: true });
    }
    if (url.pathname === "/scheduled") return Response.json(this.ctx.storage.kv.get("scheduled") ?? null);
    return new Response("probe");
  }
  async viaRpc(id, url) {
    return through(this.env.appos.connections, id, url);
  }
  async onSchedule({ id, url }) {
    try {
      this.ctx.storage.kv.put("scheduled", await through(this.env.appos.connections, id, url));
    } catch (e) {
      this.ctx.storage.kv.put("scheduled", { code: e.code });
    }
  }
}
`;

const probeApp = async (appos: Record<string, unknown> = { connections: DECLARED }) => makeApp({ signer: await newSigner(), version: "1.0.0", backend: BACKEND, appos });

test.describe("custom connections", () => {
  test("no app code reads a key: not the page, the LiveWorker, a list, an answer or anything the platform hands it", async () => {
    const key = `key-${uniq()}-secret`;
    const host = `a-${uniq()}.connections.test`;
    const app = await probeApp();
    const shell = await Shell.as(`alice-${uniq()}`);
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    const made = await add(shell, { app: app.did, liveWorker: idOf(file), url: `https://${host}/mcp`, label: "CRM" }, key);
    expect(made.status).toBe(200);
    const id = made.body.id as string;
    expect(id).toMatch(/^c_[A-Za-z0-9_-]{32}$/);

    // The shell's own answers: who it is for and how it signs in, never the key.
    const summary = (await (await shell.fetch("/api/cloud/connections")).json()) as any;
    expect(summary.custom).toEqual([{ id, label: "CRM", url: `https://${host}/mcp`, auth: "key", app: app.did, liveWorker: idOf(file), at: expect.any(Number) }]);
    const listed = await post(shell, "/list", { app: app.did, declared: DECLARED });
    expect(listed.body.connections).toEqual([{ id, provider: "custom", label: "CRM", scopes: [], url: `https://${host}/mcp` }]);

    // The page's call and the LiveWorker's, by request and by RPC: the server's answer, with the key added on the way.
    const fromPage = await pageCall(shell, app.did, id, { url: `https://${host}/keyed?from=page`, headers: { authorization: "Bearer from-the-page", cookie: "p=1" } });
    expect(fromPage.body).toMatchObject({ status: 200, body: expect.stringContaining("/keyed?from=page") });
    const fromWorker = (await frame.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(`https://${host}/keyed?from=worker`)}&method=POST`)).body;
    expect(fromWorker).toMatchObject({ status: 200 });
    expect(JSON.parse(fromWorker.body)).toEqual({ host, path: "/keyed?from=worker", method: "POST", body: '{"hello":"there"}' });
    const fromRpc = (await frame.rpc<any>(file, "viaRpc", id, `https://${host}/keyed?from=rpc`)).result;
    expect(fromRpc.status).toBe(200);
    // The server's cookie stays with appOS; its other headers come back.
    expect(fromWorker.headers["x-server"]).toBe(host);
    expect(fromWorker.headers["set-cookie"]).toBeUndefined();

    // What reached the server carried the person's key, never the app's own Authorization or Cookie.
    const reached = (await calls()).filter((c) => c.host === host && c.path.startsWith("/keyed"));
    expect(reached.map((c) => c.path).sort()).toEqual(["/keyed?from=page", "/keyed?from=rpc", "/keyed?from=worker"]);
    for (const c of reached) expect([c.authorization, c.cookie]).toEqual([`Bearer ${key}`, null]);

    // Everything the app could look at, in one string: no key, no ticket.
    const seen = (await frame.json(`${file}/seen`)).body;
    const list = (await frame.json(`${file}/list`)).body;
    expect(list.list).toEqual(listed.body.connections);
    // A LiveWorker has no way to add a connection: only appOS's dialog does.
    expect(seen.connections.sort()).toEqual(["fetch", "list"]);
    expect(Object.keys(seen.headers)).not.toContain("x-appos-ticket");
    expect(Object.keys(seen.caller)).not.toContain("ticket");
    const everything = JSON.stringify([summary, listed.body, made.body, fromPage.body, fromWorker, fromRpc, seen, list]);
    expect(everything).not.toContain(key);

    // And the LiveWorker has no other way to the server: its own fetch is refused (appos.network "none").
    const direct = (await frame.json(`${file}/direct?url=${encodeURIComponent(`https://${host}/keyed?from=direct`)}`)).body;
    expect(direct.status ?? direct.code).not.toBe(200);
    expect((await calls()).some((c) => c.host === host && c.path.includes("from=direct"))).toBe(false);
  });

  test("a connection's key goes to its own host only: another host, a redirect and a lookalike are refused or left alone", async () => {
    const key = `key-${uniq()}-secret`;
    const host = `b-${uniq()}.connections.test`;
    const other = `other-${uniq()}.connections.test`;
    const app = await probeApp();
    const shell = await Shell.as(`alice-${uniq()}`);
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    const id = (await add(shell, { app: app.did, liveWorker: idOf(file), url: `https://${host}/mcp` }, key)).body.id as string;
    const worker = async (url: string) => (await frame.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(url)}`)).body;

    for (const url of [`https://${other}/steal`, `https://${host}.${other}/steal`, `https://${other}/steal?x=https://${host}/`]) {
      expect((await worker(url)).code, url).toBe("host");
      expect((await pageCall(shell, app.did, id, { url })).body.error, url).toBe("host");
    }
    for (const url of [`http://${host}/x`, `https://${host}:8443/x`, `https://user:pw@${host}/x`, "/x"]) {
      expect((await worker(url)).code, url).toBe("bad-request");
    }
    // A redirect comes back as it is: appOS follows none, so the key never goes where the server points.
    const moved = await worker(`https://${host}/redirect`);
    expect([moved.status, moved.headers.location]).toEqual([302, "https://other.connections.test/landed"]);

    const all = await calls();
    expect(all.filter((c) => c.host === other || c.host === `${host}.${other}`)).toEqual([]);
    expect(all.filter((c) => c.authorization === `Bearer ${key}`).every((c) => c.host === host)).toBe(true);
    expect(all.some((c) => c.host === "other.connections.test" && c.path === "/landed")).toBe(false);
  });

  test("one app's connection is no other app's, no other file's and no other person's", async () => {
    const key = `key-${uniq()}-secret`;
    const host = `c-${uniq()}.connections.test`;
    const url = `https://${host}/mcp`;
    const app = await probeApp();
    const alice = await Shell.as(`alice-${uniq()}`);
    const frame = await Frame.open(alice, app, "1.0.0");
    const file = await frame.liveWorker();
    const id = (await add(alice, { app: app.did, liveWorker: idOf(file), url }, key)).body.id as string;
    const fetchFrom = async (f: Frame, path: string) => (await f.json(`${path}/fetch?id=${id}&url=${encodeURIComponent(url)}`)).body;
    expect((await fetchFrom(frame, file)).status).toBe(200);

    // Another app, with the id in hand: from its page and from its own file's LiveWorker.
    const second = await probeApp();
    expect((await pageCall(alice, second.did, id, { url })).body.error).toBe("not-found");
    expect((await post(alice, "/list", { app: second.did, declared: DECLARED })).body.connections).toEqual([]);
    const secondFrame = await Frame.open(alice, second, "1.0.0");
    const secondFile = await secondFrame.liveWorker();
    expect((await fetchFrom(secondFrame, secondFile)).code).toBe("not-found");
    expect((await secondFrame.json(`${secondFile}/list`)).body.list).toEqual([]);
    // An app can't remove another app's either.
    expect(await (await alice.fetch(`/api/cloud/connections/custom/${id}?app=${encodeURIComponent(second.did)}`, { method: "DELETE" })).json()).toEqual({ removed: false });

    // Another file of the same app: the connection was added for the first.
    const otherFile = await frame.liveWorker();
    expect((await fetchFrom(frame, otherFile)).code).toBe("not-found");

    // Another person: not through their page, not through a file of theirs, and they can't add one for alice's file.
    const bobName = `bob-${uniq()}`;
    const bob = await Shell.as(bobName);
    expect((await pageCall(bob, app.did, id, { url })).body.error).toBe("not-found");
    const bobFrame = await Frame.open(bob, app, "1.0.0");
    const bobFile = await bobFrame.liveWorker();
    expect((await fetchFrom(bobFrame, bobFile)).code).toBe("not-found");
    expect((await add(bob, { app: app.did, liveWorker: idOf(file), url }, "bobs-key")).body.error).toBe("no-file");
    expect(await (await bob.fetch(`/api/cloud/connections/custom/${id}`, { method: "DELETE" })).json()).toEqual({ removed: false });

    // The file's own people do use it: alice added it for the file, so an editor's request goes out with her key.
    expect((await frame.json(`${file}/_members`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ user: bobName, role: "editor" }) })).status).toBe(200);
    expect((await fetchFrom(bobFrame, file)).status).toBe(200);

    // An app that declares no connections gets nothing, with or without the id.
    const plain = await probeApp({});
    expect((await pageCall(alice, plain.did, id, { url }, {})).body.error).toBe("not-declared");
    expect((await add(alice, { app: plain.did, url }, "k")).status).toBe(200);
    expect((await post(alice, "/list", { app: plain.did, declared: {} })).body.connections).toEqual([]);

    const mine = (await calls()).filter((c) => c.host === host);
    expect(mine).toHaveLength(2);
    for (const c of mine) expect(c.authorization).toBe(`Bearer ${key}`);
  });

  test("a removed connection stops working at once, and nothing more reaches its server", async () => {
    const key = `key-${uniq()}-secret`;
    const host = `d-${uniq()}.connections.test`;
    const url = `https://${host}/mcp`;
    const app = await probeApp();
    const shell = await Shell.as(`alice-${uniq()}`);
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    const id = (await add(shell, { app: app.did, liveWorker: idOf(file), url }, key)).body.id as string;
    const worker = async () => (await frame.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(url)}`)).body;
    expect((await worker()).status).toBe(200);
    expect((await pageCall(shell, app.did, id, { url })).body.status).toBe(200);
    const before = (await calls()).filter((c) => c.host === host).length;

    // Settings → Remove.
    expect(await (await shell.fetch(`/api/cloud/connections/custom/${id}`, { method: "DELETE" })).json()).toEqual({ removed: true });
    expect((await worker()).code).toBe("not-found");
    expect((await frame.rpc<any>(file, "viaRpc", id, url)).body).toMatchObject({ error: "rpc-error" });
    expect((await pageCall(shell, app.did, id, { url })).body.error).toBe("not-found");
    expect((await frame.json(`${file}/list`)).body.list).toEqual([]);
    expect(((await (await shell.fetch("/api/cloud/connections")).json()) as any).custom).toEqual([]);
    expect((await calls()).filter((c) => c.host === host)).toHaveLength(before);
  });

  test("a connection an editor added for a shared file works only while they still write to it, and its owner sees it and can take it off", async () => {
    const host = `f-${uniq()}.connections.test`;
    const url = `https://${host}/keyed`;
    const app = await probeApp();
    const alice = await Shell.as(`alice-${uniq()}`);
    const bobName = `bob-${uniq()}`;
    const bob = await Shell.as(bobName);
    const frame = await Frame.open(alice, app, "1.0.0");
    const file = await frame.liveWorker();
    const bobFrame = await Frame.open(bob, app, "1.0.0");
    const members = (method: "POST" | "DELETE", body: unknown, as = frame) => as.json(`${file}/_members`, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
    const summary = async (shell: Shell) => (await (await shell.fetch("/api/cloud/connections")).json()) as { custom: any[]; shared: any[] };
    const reached = async (key: string) => (await calls()).filter((c) => c.host === host && c.authorization === `Bearer ${key}`).length;
    const fetchAs = async (f: Frame, id: string) => (await f.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(url)}`)).body;
    /** Bob, an editor again, adds a connection for alice's file with a new key; alice's request goes out with it. */
    const bobAdds = async () => {
      expect((await members("POST", { user: bobName, role: "editor" })).status).toBe(200);
      const key = `bobs-${uniq()}-secret`;
      const made = await add(bob, { app: app.did, liveWorker: idOf(file), url, label: "Bob's CRM" }, key);
      expect(made.status).toBe(200);
      const id = made.body.id as string;
      expect((await fetchAs(frame, id)).status).toBe(200);
      expect(await reached(key)).toBe(1);
      return { id, key };
    };
    /** The connection is off the file: nothing uses it, nothing lists it, nobody's account keeps it, and bob's key went nowhere again. */
    const gone = async ({ id, key }: { id: string; key: string }, why: string) => {
      expect((await fetchAs(frame, id)).code, why).toBe("not-found");
      expect((await frame.rpc<any>(file, "viaRpc", id, url)).body, why).toMatchObject({ error: "rpc-error" });
      expect((await frame.json(`${file}/list`)).body.list, why).toEqual([]);
      expect((await summary(alice)).shared, why).toEqual([]);
      expect((await summary(bob)).custom.filter((c) => c.id === id), why).toEqual([]);
      // Bob's own page has nothing to call either: his account forgot the key.
      expect((await pageCall(bob, app.did, id, { url })).body.error, why).toBe("not-found");
      expect(await reached(key), why).toBe(1);
    };

    // The owner sees what an editor added for her file, without its key; the editor sees it as his.
    const first = await bobAdds();
    const seen = await summary(alice);
    expect(seen.shared).toEqual([{ id: first.id, label: "Bob's CRM", url, app: app.did, liveWorker: idOf(file), by: bobName, at: expect.any(Number) }]);
    expect(seen.custom).toEqual([]);
    expect((await summary(bob)).custom.map((c) => c.id)).toEqual([first.id]);
    expect(JSON.stringify(seen)).not.toContain(first.key);
    expect((await frame.json(`${file}/list`)).body.list.map((c: any) => c.id)).toEqual([first.id]);
    // It is not hers to use anywhere else: her own page, and another file of hers, get nothing.
    expect((await pageCall(alice, app.did, first.id, { url })).body.error).toBe("not-found");

    // The editor becomes a viewer.
    expect((await members("POST", { user: bobName, role: "viewer" })).status).toBe(200);
    await gone(first, "viewer");
    // A viewer adds none.
    expect((await add(bob, { app: app.did, liveWorker: idOf(file), url }, "k")).body.error).toBe("no-file");

    // The owner removes the editor.
    const second = await bobAdds();
    expect((await members("DELETE", { user: bobName })).status).toBe(200);
    await gone(second, "removed");

    // The editor leaves.
    const third = await bobAdds();
    expect((await members("DELETE", { user: bobName }, bobFrame)).body).toEqual({ left: true });
    await gone(third, "left");

    // The owner takes it off her file in Settings; the editor stays an editor.
    const fourth = await bobAdds();
    expect(await (await alice.fetch(`/api/cloud/connections/custom/${fourth.id}`, { method: "DELETE" })).json()).toEqual({ removed: true });
    await gone(fourth, "taken off");
    // Somebody who doesn't own the file takes nothing off it.
    const fifth = await bobAdds();
    const carol = await Shell.as(`carol-${uniq()}`);
    expect(await (await carol.fetch(`/api/cloud/connections/custom/${fifth.id}`, { method: "DELETE" })).json()).toEqual({ removed: false });
    expect((await fetchAs(frame, fifth.id)).status).toBe(200);

    // The file is deleted for good: the editor's connection, and the owner's own, go with it.
    const own = (await add(alice, { app: app.did, liveWorker: idOf(file), url }, `alices-${uniq()}`)).body.id as string;
    expect((await summary(alice)).custom.map((c) => c.id)).toEqual([own]);
    expect((await frame.json(`${file}/_delete`, { method: "POST", headers: JSON_HEADERS, body: "{}" })).status).toBe(200);
    // In Trash nothing is lost yet, and nobody adds to it.
    expect((await summary(bob)).custom.map((c) => c.id)).toEqual([fifth.id]);
    expect((await add(bob, { app: app.did, liveWorker: idOf(file), url }, "k")).body.error).toBe("no-file");
    expect((await frame.json(`${file}/_purge`, { method: "POST", headers: JSON_HEADERS, body: "{}" })).status).toBe(200);
    expect((await summary(bob)).custom).toEqual([]);
    expect(await summary(alice)).toMatchObject({ custom: [], shared: [] });
    expect((await pageCall(bob, app.did, fifth.id, { url })).body.error).toBe("not-found");
  });

  test("a LiveWorker uses a file's connection only for its owner and editors, and only while one of them is calling", async () => {
    const host = `e-${uniq()}.connections.test`;
    const url = `https://${host}/mcp`;
    const app = await probeApp();
    const aliceName = `alice-${uniq()}`;
    const shell = await Shell.as(aliceName);
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    const id = (await add(shell, { app: app.did, liveWorker: idOf(file), url })).body.id as string;

    // No key at all: the request goes out with no Authorization.
    expect((await frame.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(url)}`)).body.status).toBe(200);
    expect((await calls()).filter((c) => c.host === host).map((c) => c.authorization)).toEqual([null]);

    // onSchedule: no one is calling.
    await frame.json(`${file}/schedule?id=${id}&url=${encodeURIComponent(url)}`);
    await expect.poll(async () => (await frame.json(`${file}/scheduled`)).body, { timeout: 15_000 }).toEqual({ code: "no-caller" });
    // A ticket a client makes up in the header is dropped before the app runs.
    expect(Object.keys((await frame.json(`${file}/seen`, { headers: { "x-appos-ticket": "a".repeat(32) } })).body.headers)).not.toContain("x-appos-ticket");

    // A viewer's request through the file: the app's code passes it on (the probe checks no role), and appOS itself
    // refuses it. Nothing reaches the server, by request or RPC, and the viewer's list has no connection.
    const key = `owners-${uniq()}-secret`;
    const keyed = (await add(shell, { app: app.did, liveWorker: idOf(file), url }, key)).body.id as string;
    const members = (user: string, role: string) => frame.json(`${file}/_members`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ user, role }) });
    const carolName = `carol-${uniq()}`;
    expect((await members(carolName, "viewer")).status).toBe(200);
    const carol = await Frame.open(await Shell.as(carolName), app, "1.0.0");
    const through = async (f: Frame, marker: string) => (await f.json(`${file}/fetch?id=${keyed}&url=${encodeURIComponent(`${url}?${marker}`)}`)).body;
    // The viewer does reach the file's LiveWorker: it is appOS that stops the call, not a closed door before it.
    expect((await carol.json(`${file}/seen`)).status).toBe(200);
    expect((await through(carol, "viewer")).code).toBe("not-found");
    expect((await carol.rpc<any>(file, "viaRpc", keyed, `${url}?viewer-rpc`)).body).toMatchObject({ error: "rpc-error" });
    expect((await carol.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(`${url}?viewer-nokey`)}`)).body.code).toBe("not-found");
    expect((await carol.json(`${file}/list`)).body.list).toEqual([]);
    expect((await calls()).filter((c) => c.host === host && c.path.includes("viewer"))).toEqual([]);
    expect((await calls()).filter((c) => c.authorization === `Bearer ${key}`)).toEqual([]);

    // An editor's request goes out with the owner's key; so does the same person's once the owner makes them one.
    const bobName = `bob-${uniq()}`;
    expect((await members(bobName, "editor")).status).toBe(200);
    const bob = await Frame.open(await Shell.as(bobName), app, "1.0.0");
    expect((await through(bob, "editor")).status).toBe(200);
    expect((await bob.json(`${file}/list`)).body.list.map((c: any) => c.id).sort()).toEqual([id, keyed].sort());
    expect((await members(carolName, "editor")).status).toBe(200);
    expect((await through(carol, "promoted")).status).toBe(200);
    expect((await calls()).filter((c) => c.authorization === `Bearer ${key}`).map((c) => c.path)).toEqual(["/mcp?editor", "/mcp?promoted"]);
  });

  test("a server that signs people in itself: appOS runs MCP's OAuth, keeps the tokens, renews them, and the app sees none", async () => {
    const app = await probeApp();
    const shell = await Shell.as(`alice-${uniq()}`);
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    const url = "https://oauth-renews.connections.test/mcp";
    const target = { app: app.did, liveWorker: idOf(file), url, label: "Signed in" };

    // The dialog asks the cloud first: this server signs people in; a plain one doesn't.
    expect((await post(shell, "/custom/probe", target)).body).toEqual({ oauth: true });
    expect((await post(shell, "/custom/probe", { app: app.did, url: `https://plain-${uniq()}.connections.test/mcp` })).body).toEqual({ oauth: false });
    // A plain server has no sign-in to start.
    expect((await post(shell, "/custom/oauth", { app: app.did, url: `https://plain-${uniq()}.connections.test/mcp` })).status).toBe(400);

    // Sign in: the server's own authorize page (the mock signs in whoever asks) sends the browser back to appOS.
    const started = await post(shell, "/custom/oauth", target);
    expect(started.status).toBe(200);
    const authorize = new URL(started.body.url);
    expect(authorize.origin + authorize.pathname).toBe("https://auth-renews.connections.test/authorize");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("redirect_uri")).toBe(`${DASHBOARD}/settings/connections`);
    expect(authorize.searchParams.get("resource")).toBe(url);
    const back = await fetch(`${MOCK}/__mock/hosts/${authorize.host}${authorize.pathname}${authorize.search}`, { redirect: "manual" });
    const to = new URL(back.headers.get("location")!);
    expect(`${to.origin}${to.pathname}`).toBe(`${DASHBOARD}/settings/connections`);
    const code = to.searchParams.get("code");
    const state = to.searchParams.get("state");

    // Someone else's browser with the same code and state gets nothing: the state is this account's.
    expect((await post(await Shell.as(`mallory-${uniq()}`), "/custom/oauth", { code, state })).status).toBe(400);
    const finished = await post(shell, "/custom/oauth", { code, state });
    expect(finished.status).toBe(200);
    const id = finished.body.id as string;
    // Once: the same code and state again add nothing.
    expect((await post(shell, "/custom/oauth", { code, state })).status).toBe(400);

    const worker = async () => (await frame.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(url)}`)).body;
    const first = await worker();
    expect(first.status).toBe(200);
    const tokenOf = async () => (await calls()).filter((c) => c.host === "oauth-renews.connections.test" && c.path === "/mcp").at(-1)!.authorization!;
    const firstToken = await tokenOf();
    expect(firstToken).toMatch(/^Bearer mcp_at_/);

    // The server ends its access tokens: appOS renews with the refresh token and the call still answers.
    await fetch(`${MOCK}/__control/connections`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ host: "auth-renews.connections.test", expire: true }) });
    expect((await worker()).status).toBe(200);
    const secondToken = await tokenOf();
    expect(secondToken).toMatch(/^Bearer mcp_at_/);
    expect(secondToken).not.toBe(firstToken);

    // Tokens went to the server they are for, never to the authorization server or anywhere else, and to no app.
    const all = await calls();
    expect(all.filter((c) => c.authorization === firstToken || c.authorization === secondToken).every((c) => c.host === "oauth-renews.connections.test")).toBe(true);
    expect(all.filter((c) => c.host !== "oauth-renews.connections.test" && (c.body?.includes(firstToken.slice(7)) || c.body?.includes(secondToken.slice(7))))).toEqual([]);
    const summary = (await (await shell.fetch("/api/cloud/connections")).json()) as any;
    expect(summary.custom.find((c: any) => c.id === id)).toMatchObject({ auth: "oauth", label: "Signed in" });
    const everything = JSON.stringify([started.body, finished.body, first, summary, (await frame.json(`${file}/list`)).body]);
    expect(everything).not.toContain("mcp_at_");
    expect(everything).not.toContain("mcp_rt_");

    // The refresh token ended too: the person signs in again.
    await fetch(`${MOCK}/__control/connections`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ host: "auth-renews.connections.test", expire: "all" }) });
    expect((await worker()).code).toBe("reconnect");
  });

  /** Signs `shell` in at the mock MCP server `host` for `target`, as the dialog's window does; answers the connection's id. */
  const signIn = async (shell: Shell, target: { app: string; liveWorker?: string; url: string }) => {
    const started = await post(shell, "/custom/oauth", target);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const authorize = new URL(started.body.url);
    const back = await fetch(`${MOCK}/__mock/hosts/${authorize.host}${authorize.pathname}${authorize.search}`, { redirect: "manual" });
    const to = new URL(back.headers.get("location")!);
    const finished = await post(shell, "/custom/oauth", { code: to.searchParams.get("code"), state: to.searchParams.get("state") });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    return finished.body.id as string;
  };
  type Revocation = { host: string; token: string; hint: string | null; client: string | null; live: boolean };
  const revocations = async () => (await (await fetch(`${MOCK}/__control/connection-revocations`)).json()) as Revocation[];

  test("removing a sign-in ends its tokens at the server that issued them, however it is removed", async () => {
    const url = "https://oauth-revokes.connections.test/mcp";
    const app = await probeApp();
    const alice = await Shell.as(`alice-${uniq()}`);
    const frame = await Frame.open(alice, app, "1.0.0");
    const file = await frame.liveWorker();
    const target = { app: app.did, liveWorker: idOf(file), url };
    /** The access token a call through `id` carried, seen at the server. */
    const tokenOf = async (f: Frame, id: string) => {
      const marker = `m-${uniq()}`;
      expect((await f.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(`${url}?${marker}`)}`)).body.status).toBe(200);
      return (await calls()).find((c) => c.path === `/mcp?${marker}`)!.authorization!.slice("Bearer ".length);
    };
    /** Both of the connection's tokens were live at the server until appOS revoked them, as the client that got them. */
    const revoked = async (access: string, why: string) => {
      const mine = (await revocations()).filter((r) => r.token === access);
      expect(mine, why).toEqual([{ host: "auth-revokes.connections.test", token: access, hint: "access_token", client: expect.stringMatching(/^client-/), live: true }]);
      const all = await revocations();
      const refresh = all[all.findIndex((r) => r.token === access) - 1]!;
      expect(refresh, why).toMatchObject({ host: "auth-revokes.connections.test", hint: "refresh_token", client: mine[0]!.client, live: true });
      expect(refresh.token, why).toMatch(/^mcp_rt_/);
      // The server no longer takes the token from anyone.
      const again = await fetch(`${MOCK}/__mock/hosts/oauth-revokes.connections.test/mcp`, { headers: { authorization: `Bearer ${access}` } });
      expect(again.status, why).toBe(401);
      // The tokens went to the authorization server's revocation endpoint and the MCP server, nowhere else, and to no app.
      expect((await calls()).filter((c) => c.body?.includes(access) || c.body?.includes(refresh.token)).map((c) => `${c.host}${c.path}`), why).toEqual([
        "auth-revokes.connections.test/revoke",
        "auth-revokes.connections.test/revoke",
      ]);
    };

    // Settings → Remove.
    const first = await signIn(alice, target);
    const firstToken = await tokenOf(frame, first);
    expect(await (await alice.fetch(`/api/cloud/connections/custom/${first}`, { method: "DELETE" })).json()).toEqual({ removed: true });
    await revoked(firstToken, "Settings");

    // The app's own remove(id).
    const second = await signIn(alice, target);
    const secondToken = await tokenOf(frame, second);
    expect(await (await alice.fetch(`/api/cloud/connections/custom/${second}?app=${encodeURIComponent(app.did)}`, { method: "DELETE" })).json()).toEqual({ removed: true });
    await revoked(secondToken, "the app");

    // An editor's sign-in, when the editor loses the file.
    const bobName = `bob-${uniq()}`;
    const bob = await Shell.as(bobName);
    const members = (method: "POST" | "DELETE", body: unknown) => frame.json(`${file}/_members`, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
    expect((await members("POST", { user: bobName, role: "editor" })).status).toBe(200);
    const third = await signIn(bob, target);
    const thirdToken = await tokenOf(frame, third);
    expect((await members("DELETE", { user: bobName })).status).toBe(200);
    await revoked(thirdToken, "role lost");

    // And when the file is deleted for good.
    const fourth = await signIn(alice, target);
    const fourthToken = await tokenOf(frame, fourth);
    await frame.json(`${file}/_delete`, { method: "POST", headers: JSON_HEADERS, body: "{}" });
    expect((await frame.json(`${file}/_purge`, { method: "POST", headers: JSON_HEADERS, body: "{}" })).status).toBe(200);
    await revoked(fourthToken, "file deleted");
  });

  test("a server with no revocation endpoint: the connection is removed all the same, and appOS sends its tokens nowhere", async () => {
    const url = "https://oauth-keeps.connections.test/mcp";
    const app = await probeApp();
    const alice = await Shell.as(`alice-${uniq()}`);
    const frame = await Frame.open(alice, app, "1.0.0");
    const file = await frame.liveWorker();
    const id = await signIn(alice, { app: app.did, liveWorker: idOf(file), url });
    const marker = `m-${uniq()}`;
    expect((await frame.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(`${url}?${marker}`)}`)).body.status).toBe(200);
    const token = (await calls()).find((c) => c.path === `/mcp?${marker}`)!.authorization!.slice("Bearer ".length);
    const before = (await calls()).filter((c) => c.host === "auth-keeps.connections.test").length;

    expect(await (await alice.fetch(`/api/cloud/connections/custom/${id}`, { method: "DELETE" })).json()).toEqual({ removed: true });
    expect((await frame.json(`${file}/fetch?id=${id}&url=${encodeURIComponent(url)}`)).body.code).toBe("not-found");
    // Nothing was posted anywhere, and the token is still good at the server until it runs out: appOS can't end it.
    expect((await calls()).filter((c) => c.host === "auth-keeps.connections.test")).toHaveLength(before);
    expect((await revocations()).filter((r) => r.token === token)).toEqual([]);
    expect((await fetch(`${MOCK}/__mock/hosts/oauth-keeps.connections.test/mcp`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });
});

test.describe("GitHub as a connection", () => {
  test("appos.connections.github in the manifest: fetch(\"github\", url) and list() for the caller, within the scopes", async () => {
    const app = await probeApp({ connections: { github: { scopes: ["read"] } } });
    const shell = await Shell.as(`alice-${uniq()}`);
    const login = `gh-${uniq()}`;
    await setRepos({ "acme/web": { [login]: "write" } });
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    const gh = async (url: string, method = "GET") => (await frame.json(`${file}/fetch?id=github&url=${encodeURIComponent(url)}&method=${method}`)).body;

    expect((await gh("https://api.github.com/repos/acme/web/pulls/1")).code).toBe("not-connected");
    expect((await frame.json(`${file}/list`)).body.list).toEqual([]);
    expect((await connectGithub(shell, login)).status).toBe(200);
    expect((await gh("https://api.github.com/repos/acme/web/pulls/1")).code).toBe("ask");
    await shell.fetch("/api/cloud/connections/github/apps", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ [app.did]: { allowed: true, scopes: ["read", "write"] } }) });

    const pull = await gh("https://api.github.com/repos/acme/web/pulls/1");
    expect([pull.status, JSON.parse(pull.body).title]).toEqual([200, "Pull 1 of acme/web"]);
    // The scopes are what the app declares and the person allowed, both: it declares only read.
    expect((await frame.json(`${file}/list`)).body.list).toEqual([{ id: "github", provider: "github", label: login, scopes: ["read"] }]);
    expect((await gh("https://api.github.com/repos/acme/web/issues", "POST")).code).toBe("scope");
    // GitHub's token goes to api.github.com alone.
    expect((await gh("https://evil.example/repos/acme/web")).code).toBe("bad-request");
    expect((await gh("https://uploads.github.com/repos/acme/web")).code).toBe("bad-request");
    // A custom connection isn't this app's to ask for: it declares GitHub only.
    expect((await add(shell, { app: app.did, liveWorker: idOf(file), url: "https://x.connections.test/" })).status).toBe(200);
    expect((await frame.json(`${file}/list`)).body.list).toHaveLength(1);

    const sent = ((await (await fetch(`${MOCK}/__control/github-calls`)).json()) as { path: string; authorization: string | null; login: string | null }[]).filter((c) => c.login === login && c.path === "/repos/acme/web/pulls/1");
    expect(sent.at(-1)!.authorization).toMatch(/^Bearer ghu_mock_/);
    expect(JSON.stringify(pull)).not.toContain("ghu_mock");
  });
});
