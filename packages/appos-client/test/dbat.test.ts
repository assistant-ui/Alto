// backend.fetch's routing (src/dbat.ts): each of the app's own calls goes to the host of what it reaches, never one the page
// names.
// Run: node --test packages/appos-client/test/dbat.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { DbatError, callTarget, controlCall, directFetch, directHost, directSocket, fileHost, onShellHost, withConnect } from "../src/dbat.ts";

const SHELL = "https://appos.example";

const cloudFile = { id: "f1", actor: "cloud-Board-abc" };

test("a file names its host; a cloud file, or none, is on the shell the browser names", () => {
  assert.equal(fileHost("home.example.com-Board-abc", SHELL), "https://home.example.com");
  assert.equal(fileHost("localhost:8787-Board-abc", SHELL), "http://localhost:8787");
  assert.equal(fileHost("cloud-Board-abc", SHELL), SHELL);
  assert.equal(fileHost(undefined, SHELL), SHELL);
  assert.equal(fileHost("cloud-Board-abc", "http://evil.example"), undefined);
});

test("the normal path: the shell's broker on the file's host, the call goes there with the app's token", async () => {
  const to = directHost(callTarget({}, "/actor/cloud-Board-abc/_rpc", SHELL)!, { host: SHELL });
  assert.deepEqual(to, { host: SHELL });
  const seen: { url: string; auth: string | null }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: URL, init: RequestInit) => {
    seen.push({ url: String(url), auth: new Headers(init.headers).get("authorization") });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    const res = await directFetch(
      { host: SHELL, token: async () => "tok", build: async () => "h".repeat(128), version: "1.0", buildNumber: 3 },
      "/actor/cloud-Board-abc/_rpc",
      { method: "POST", headers: new Headers(), body: new ArrayBuffer(2) },
    );
    assert.equal(res.status, 200);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(seen, [{ url: `${SHELL}/api/cloud/app/v1/actor/cloud-Board-abc/_rpc`, auth: "Bearer tok" }]);
});

test("a broker on another host than the call's is refused", () => {
  const cloudCall = callTarget({}, "/actor/cloud-Board-abc/_rpc", SHELL)!;
  // A cloud file's call, with the shell naming some other host's broker for it.
  assert.deepEqual(directHost(cloudCall, { host: "https://evil.example" }), { refused: "wrong-host" });
  // A file on home.example.com, with the shell naming its own broker.
  assert.deepEqual(directHost(callTarget({}, "/actor/home.example.com-Board-abc/x", SHELL)!, { host: SHELL }), { refused: "wrong-host" });
  // A page that frames the app on its own origin but names the real host: the cloud file is the framing page's.
  assert.deepEqual(directHost(callTarget({}, "/actor/cloud-Board-abc/_rpc", "https://evil.example")!, { host: SHELL }), { refused: "wrong-host" });
  // No broker named: no host to ask at all.
  assert.equal(directHost(cloudCall, undefined), undefined);
});

test("each call goes to the host of what it reaches, not the frame's file's", () => {
  // A frame on a cloud file calling a file on another host: that host, which the shell names by the file's id.
  assert.deepEqual(callTarget({}, "/actor/home.example.com-Board-abc/api/board", SHELL), { to: "home.example.com-Board-abc", host: "https://home.example.com" });
  assert.deepEqual(callTarget({}, "/actor/localhost%3A8787-Board-abc/x", SHELL), { to: "localhost:8787-Board-abc", host: "http://localhost:8787" });
  // A frame on a connected host calling the app's server: the shell's own host, where the app's server lives.
  assert.deepEqual(callTarget({}, "/server/hello", SHELL), { to: "server", host: SHELL });
  assert.deepEqual(callTarget({}, "/whoami", SHELL), { to: "server", host: SHELL });
  // A cloud file: the shell's own host.
  assert.deepEqual(callTarget({}, "/actor/cloud-Board-abc/_rpc", SHELL), { to: "cloud-Board-abc", host: SHELL });
  // A bad id: nowhere.
  assert.equal(callTarget({}, "/actor/%E0%A4%A/x", SHELL), undefined);
});

test("a site opens no file: its own copy of the app goes to the host the site names", () => {
  assert.deepEqual(callTarget({ site: true, dbat: { host: SHELL } }, "/actor/home.example.com-Board-abc/x", "https://site.example"), { to: "site", host: SHELL });
  assert.deepEqual(directHost(callTarget({ site: true, dbat: { host: SHELL } }, "/server/x", "https://site.example")!, { host: SHELL }), { host: SHELL });
});

test("onShellHost: a cloud file or none is the shell's host's (its signed-out sheet); another host's file isn't", () => {
  assert.equal(onShellHost(undefined), true);
  assert.equal(onShellHost("cloud-Board-abc"), true);
  assert.equal(onShellHost("home.example.com-Mail-k1"), false);
});

test("a host this appOS couldn't reach: connected, then its sign-in, then the token", async () => {
  const calls: string[] = [];
  const answers = [new DbatError("no_broker"), new DbatError("login_required"), "token"];
  const ask = async () => {
    const a = answers.shift();
    calls.push(`ask:${a instanceof DbatError ? a.code : a}`);
    if (a instanceof DbatError) throw a;
    return a as string;
  };
  assert.equal(await withConnect(ask, async () => (calls.push("connect"), true), ask), "token");
  assert.deepEqual(calls, ["ask:no_broker", "connect", "ask:login_required", "connect", "ask:token"]);
});

test("a host that wants the person first: the shell connects it, and the token ask goes once more", async () => {
  const calls: string[] = [];
  const refuse = (code: string) => async () => {
    calls.push(`ask:${code}`);
    throw new DbatError(code);
  };
  const connect = (ok: boolean) => async () => (calls.push("connect"), ok);
  const again = async () => (calls.push("again"), "token");

  for (const code of ["login_required", "consent_required"]) {
    calls.length = 0;
    assert.equal(await withConnect(refuse(code), connect(true), again), "token");
    assert.deepEqual(calls, [`ask:${code}`, "connect", "again"]);
  }
  // The person said no, or nothing to connect: the refusal stands, no second ask.
  calls.length = 0;
  await assert.rejects(withConnect(refuse("consent_required"), connect(false), again), (e: unknown) => e instanceof DbatError && e.code === "consent_required");
  assert.deepEqual(calls, ["ask:consent_required", "connect"]);
  // Another refusal isn't the person's to fix: no question.
  for (const code of ["wrong_origin", "timeout"]) {
    calls.length = 0;
    await assert.rejects(withConnect(refuse(code), connect(true), again), (e: unknown) => e instanceof DbatError && e.code === code);
    assert.deepEqual(calls, [`ask:${code}`]);
  }
  // A second refusal after connecting surfaces; it doesn't loop.
  calls.length = 0;
  await assert.rejects(withConnect(refuse("login_required"), connect(true), refuse("login_required")), (e: unknown) => e instanceof DbatError && e.code === "login_required");
  assert.deepEqual(calls, ["ask:login_required", "connect", "ask:login_required"]);
  // A good first ask asks nothing else.
  calls.length = 0;
  assert.equal(await withConnect(async () => "first", connect(true), again), "first");
  assert.deepEqual(calls, []);
});

test("an app's own socket: to the file's host, the token in a subprotocol, the build in the query, its own protocols kept", async () => {
  const opened: { url: string; protocols: string[] }[] = [];
  class FakeSocket {
    binaryType = "blob";
    constructor(url: URL, protocols: string[]) {
      opened.push({ url: String(url), protocols });
    }
    get protocol() {
      return "appos";
    }
  }
  const real = globalThis.WebSocket;
  (globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;
  try {
    const b = { host: "https://home.example.com", token: async () => "tok", build: async () => "h".repeat(128), version: "1.2.0", buildNumber: 7 };
    const ws = await directSocket(b, "/actor/home.example.com-Board-abc/live", ["chat.v1"]);
    const u = new URL(opened[0]!.url);
    assert.equal(u.origin + u.pathname, "wss://home.example.com/api/cloud/app/v1/actor/home.example.com-Board-abc/live");
    assert.equal(u.searchParams.get("appos_b"), "7");
    assert.equal(u.searchParams.get("appos_h"), "h".repeat(128));
    assert.deepEqual(opened[0]!.protocols, ["appos", "appos.bearer.tok", "chat.v1"]);
    assert.equal(ws.protocol, "");
    assert.equal(ws.binaryType, "arraybuffer");
    await assert.rejects(directSocket(b, "//evil.example/x", []), TypeError);
    await assert.rejects(directSocket(b, "/actor/x", ["appos.bearer.mine"]), TypeError);
    // Plain http only on this machine (fileHost), and then ws.
    await directSocket({ ...b, host: "http://localhost:8787" }, "/whoami", []);
    assert.equal(new URL(opened.at(-1)!.url).protocol, "ws:");
  } finally {
    (globalThis as { WebSocket: unknown }).WebSocket = real;
  }
});

test("backend.fetch: the app's data goes straight to the host; appOS's controls go through the shell", () => {
  for (const [path, method] of [
    ["/actor/cloud-Mail-k1/_rpc", "POST"],
    ["/actor/home.example.com-Board-main/api/board?lane=now", "GET"],
    ["/actor/cloud-Mail-k1/_oauth", "POST"],
    ["/server/hello", "GET"],
    ["/whoami", "GET"],
    ["/actor/cloud-Mail-k1/_informal", "GET"],
  ]) assert.equal(controlCall(path!, method!), false, `${method} ${path} is data`);
  for (const [path, method] of [
    ["/actors", "GET"],
    ["/actors/Mailbox", "POST"],
    ["/trash", "GET"],
    ["/actor/cloud-Mail-k1/_info", "GET"],
    ["/actor/cloud-Mail-k1/_members", "GET"],
    ["/actor/cloud-Mail-k1/_members", "POST"],
    ["/actor/cloud-Mail-k1/_members", "DELETE"],
    ["/actor/cloud-Mail-k1/_profiles", "GET"],
    ["/actor/cloud-Mail-k1/_upgrade", "POST"],
    ["/actor/cloud-Mail-k1/_invite?role=editor", "GET"],
    ["/actor/cloud-Mail-k1/_join", "POST"],
    ["/actor/cloud-Mail-k1/_delete", "POST"],
    ["/actor/cloud-Mail-k1/_storage", "POST"],
    ["/network", "POST"],
  ]) assert.equal(controlCall(path!, method!), true, `${method} ${path} is a control`);
});
