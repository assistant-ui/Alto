// node --test apps/bakeoff/runner/keyproxy.test.mjs
// The Anthropic key never reaches a craft run (keyproxy.ts, cloud.ts, bin.ts). The real key proxy in front of a fake
// Anthropic on loopback: upstream gets the key and never a run's token; only Claude Code's paths, models, headers and
// betas get through; a request from a page or at another address, a third malformed one, a token after its run, and
// one past the run's budget (output tokens counted 5 times) are refused; a run's request in flight ends with it; the
// log holds neither key nor token. And appOS Cloud's runner takes the key out of its environment before it starts
// anything, a craft run's sandbox gets a token and never the key, and the runner won't start without its name and uid.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { createServer as createVite } from "vite";

// The runner's folder (runs, kit) somewhere of the test's own.
const HOME = mkdtempSync(join(tmpdir(), "bakeoff-keyproxy-test-"));
process.env.BAKEOFF_HOME = HOME;

const KEY = "sk-ant-api03-QZXJ-fake-key-for-tests";
const RUNNER = new URL(".", import.meta.url).pathname;

let vite;
let proxy;
let craft;
let cloud;
let OPUS;
let HAIKU;
/** Every line the proxy says, and every token it issued. */
const lines = [];
const tokens = [];

/** What the fake upstream got, and how it answers a Messages request (count_tokens always says 50). */
let seen = [];
let answer;
const usageAnswer = (usage) => (_req, res) => res.writeHead(200, { "content-type": "application/json", "request-id": "req_test" }).end(JSON.stringify({ type: "message", usage }));
const upstream = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const got = { url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString(), closed: false };
    res.on("close", () => (got.closed = true));
    seen.push(got);
    if (req.url.startsWith("/v1/messages/count_tokens")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 50 }));
    answer(req, res);
  });
});

before(async () => {
  vite = await createVite({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  const { startKeyProxy } = await vite.ssrLoadModule(join(RUNNER, "keyproxy.ts"));
  craft = await vite.ssrLoadModule(join(RUNNER, "craft.ts"));
  cloud = await vite.ssrLoadModule(join(RUNNER, "cloud.ts"));
  [OPUS, HAIKU] = craft.CLAUDE_MODELS.source.slice(2, -2).split("|");
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  proxy = await startKeyProxy({ upstream: `http://127.0.0.1:${upstream.address().port}`, apiKey: KEY, hosts: (port) => [`127.0.0.1:${port}`], models: craft.CLAUDE_MODELS, say: (line) => lines.push(line) });
});
after(async () => {
  await proxy?.close();
  upstream.closeAllConnections();
  upstream.close();
  await vite?.close();
});
beforeEach(() => {
  seen = [];
  answer = usageAnswer({ input_tokens: 10, output_tokens: 10 });
});

/** A token of a run of its own, and what the proxy said when it was done with it. */
const issue = (budget = 1_000_000) => {
  const ends = [];
  const token = proxy.issue(tokens.length + 1, budget, (why) => ends.push(why));
  tokens.push(token);
  return { token, ends };
};
const messages = (extra = {}) => ({ model: OPUS, max_tokens: 100, messages: [{ role: "user", content: "hi" }], ...extra });

/** Sends a request to the proxy as Claude Code does (its token as Bearer); `sent` is the request, to cut it off. */
const send = (path, token, body = messages(), headers = {}, method = "POST") => {
  const data = typeof body === "string" ? body : JSON.stringify(body);
  let sent;
  // A header given as undefined isn't sent.
  const all = Object.fromEntries(Object.entries({ "content-type": "application/json", authorization: `Bearer ${token}`, "content-length": Buffer.byteLength(data), ...headers }).filter(([, v]) => v !== undefined));
  const answered = new Promise((resolve) => {
    sent = request({ host: "127.0.0.1", port: proxy.port, path, method, headers: all }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
      res.on("error", (e) => resolve({ status: "error", body: e.message }));
    });
    sent.on("error", (e) => resolve({ status: "error", body: e.message }));
    sent.end(data);
  });
  return Object.assign(answered, { sent });
};
const post = (token, body, headers) => send("/v1/messages", token, body, headers);
/** Waits for `done()`, which the proxy settles after the answer is out. */
const until = async (done) => {
  for (const end = Date.now() + 5_000; !done(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) throw new Error("timed out");
};
const messageCalls = () => seen.filter((s) => !s.url.startsWith("/v1/messages/count_tokens"));

test("upstream gets the key as x-api-key, and never the run's token", async () => {
  const { token } = issue();
  const r = await post(token);
  assert.equal(r.status, 200);
  const [got] = seen;
  assert.equal(got.url, "/v1/messages");
  assert.equal(got.headers["x-api-key"], KEY);
  assert.equal(got.headers.authorization, undefined);
  assert.equal(JSON.stringify(got).includes(token), false);
  assert.equal(JSON.stringify(r.headers).includes(KEY), false);
});

test("a client's own key, cookies and a gateway's headers don't go upstream; of its betas only Claude Code's do", async () => {
  const { token } = issue();
  const r = await post(token, messages(), { "x-api-key": "sk-ant-attacker", cookie: "a=b", "x-portkey-config": "x", "cf-aig-authorization": "y", "x-forwarded-for": "10.0.0.1", "anthropic-beta": "message-threads-2026, claude-code-20250219", "anthropic-version": "2023-06-01", "x-stainless-lang": "js" });
  assert.equal(r.status, 200);
  const { headers } = seen[0];
  assert.equal(headers["x-api-key"], KEY);
  for (const name of ["cookie", "x-portkey-config", "cf-aig-authorization", "x-forwarded-for", "authorization"]) assert.equal(headers[name], undefined, name);
  assert.equal(headers["anthropic-beta"], "claude-code-20250219");
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.equal(headers["x-stainless-lang"], "js");
});

test("a run's token sent as x-api-key works too, and goes upstream as the key", async () => {
  const { token } = issue();
  const r = await post("", messages(), { authorization: undefined, "x-api-key": token });
  assert.equal(r.status, 200);
  assert.equal(seen[0].headers["x-api-key"], KEY);
});

test("only Claude Code's models: another is 400 and never reaches upstream", async () => {
  const { token } = issue();
  assert.equal((await post(token, messages({ model: HAIKU }))).status, 200);
  const r = await post(token, messages({ model: "claude-sonnet-4-5" }));
  assert.equal(r.status, 400);
  assert.equal(JSON.parse(r.body).error.type, "invalid_request_error");
  assert.deepEqual(messageCalls().map((s) => JSON.parse(s.body).model), [HAIKU]);
});

test("any other path, method or query is 404: .., %-escapes, case, Batches, Files", async () => {
  const { token } = issue();
  for (const path of ["/v1/messages/../files", "/v1/files", "/v1/messages/batches", "/v1/messages?beta=true&x=1", "/v1/messages?x=1", "/v1/%6dessages", "/v1/messages%2fcount_tokens", "/V1/messages", "/v1/messages/", "//v1/messages", "/v1/models"]) {
    assert.equal((await send(path, token)).status, 404, path);
  }
  assert.equal((await send("/v1/messages", token, "", {}, "GET")).status, 404, "GET");
  assert.equal(seen.length, 0);
  // The query Claude Code adds is the one it may.
  assert.equal((await send("/v1/messages?beta=true", token)).status, 200);
  assert.equal(seen[0].url, "/v1/messages?beta=true");
});

test("another Host, or any Origin (a page in the run's browser), is 403", async () => {
  const { token } = issue();
  assert.equal((await post(token, messages(), { host: "evil.example" })).status, 403);
  assert.equal((await post(token, messages(), { host: `localhost:${proxy.port}` })).status, 403);
  assert.equal((await post(token, messages(), { origin: "https://evil.example" })).status, 403);
  assert.equal((await post(token, messages(), { origin: "null" })).status, 403);
  assert.equal(seen.length, 0);
});

test("a token no run holds is 403", async () => {
  assert.equal((await post("not-a-token")).status, 403);
  assert.equal((await post("")).status, 403);
  assert.equal((await post(KEY)).status, 403);
  assert.equal(seen.length, 0);
});

test("the third request refused for its shape ends the token (onEnd struck): what it sends after is 403", async () => {
  const { token, ends } = issue();
  assert.equal((await post(token, messages({ tools: [{ type: "web_search_20250305", name: "web_search" }] }))).status, 400);
  assert.equal((await post(token, messages({ mcp_servers: [] }))).status, 400);
  assert.deepEqual(ends, []);
  assert.equal((await post(token, messages({ messages: [{ role: "user", content: [{ type: "image", source: { type: "url", url: "https://x.example/a.png" } }] }] }))).status, 400);
  assert.deepEqual(ends, ["struck"]);
  assert.equal((await post(token)).status, 403);
  assert.equal(seen.length, 0);
});

test("a token used after its run ended (revoke) is 403", async () => {
  const { token } = issue();
  assert.equal((await post(token)).status, 200);
  proxy.revoke(token);
  assert.equal((await post(token)).status, 403);
  assert.equal(messageCalls().length, 1);
});

test("a run's request in flight is cut off when its run ends, upstream's too", async () => {
  const { token } = issue();
  answer = () => {}; // Never answers.
  const pending = post(token);
  await until(() => messageCalls().length === 1);
  proxy.revoke(token);
  const r = await pending;
  assert.equal(r.status, "error");
  await until(() => messageCalls()[0].closed);
});

test("an answer's output tokens count 5 times its input tokens (JSON)", async () => {
  const { token } = issue();
  answer = usageAnswer({ input_tokens: 1_000, output_tokens: 100 });
  assert.equal((await post(token)).status, 200);
  await until(() => proxy.used(token) > 0);
  assert.equal(proxy.used(token), 1_000 + 5 * 100);
});

test("an answer's output tokens count 5 times its input tokens (event stream, the last message_delta's)", async () => {
  const { token } = issue();
  answer = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 2_000, output_tokens: 1 } } })}\n\n`);
    res.write(`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 50 } })}\n\n`);
    res.end(`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 300 } })}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n`);
  };
  assert.equal((await post(token, messages({ stream: true }))).status, 200);
  await until(() => proxy.used(token) > 0);
  assert.equal(proxy.used(token), 2_000 + 5 * 300);
});

test("max_tokens is held 5 times: a request whose prompt and 5 × max_tokens pass the budget is 402 (onEnd spent)", async () => {
  // The prompt counts about 30 tokens: 5 × 1,900 of 10,000 fits, 5 × 1,999 doesn't (1,999 alone would).
  const fits = issue(10_000);
  assert.equal((await post(fits.token, messages({ max_tokens: 1_900 }))).status, 200);
  const over = issue(10_000);
  const r = await post(over.token, messages({ max_tokens: 1_999 }));
  assert.equal(r.status, 402);
  assert.equal(JSON.parse(r.body).error.type, "billing_error");
  assert.deepEqual(over.ends, ["spent"]);
  assert.equal(messageCalls().length, 1);
  // Spent for good.
  assert.equal((await post(over.token, messages({ max_tokens: 1 }))).status, 402);
});

test("a run whose answers reach its budget is spent: onEnd spent, then 402 before anything goes upstream", async () => {
  const { token, ends } = issue(20_000);
  // 15,000 + 5 × 1,000 = 20,000: the whole budget (counted once, it would be 16,000).
  answer = usageAnswer({ input_tokens: 15_000, output_tokens: 1_000 });
  assert.equal((await post(token)).status, 200);
  await until(() => ends.length > 0);
  assert.deepEqual(ends, ["spent"]);
  assert.equal(proxy.used(token), 20_000);
  assert.equal((await post(token, messages({ max_tokens: 1 }))).status, 402);
  assert.equal(messageCalls().length, 1);
});

test("a request cut off before usage says is charged its prompt (count_tokens, with the key) and 5 × max_tokens", async () => {
  const { token } = issue();
  answer = () => {}; // Never answers: the client hangs up.
  const pending = post(token, messages({ max_tokens: 100 }));
  await until(() => messageCalls().length === 1);
  pending.sent.destroy();
  await pending;
  await until(() => proxy.used(token) > 0);
  assert.equal(proxy.used(token), 50 + 5 * 100);
  const count = seen.find((s) => s.url.startsWith("/v1/messages/count_tokens"));
  assert.equal(count.headers["x-api-key"], KEY);
  assert.equal(JSON.stringify(count).includes(token), false);
  assert.equal(JSON.parse(count.body).max_tokens, undefined);
});

test("no API key is refused before the proxy starts", async () => {
  const { startKeyProxy } = await vite.ssrLoadModule(join(RUNNER, "keyproxy.ts"));
  for (const apiKey of [undefined, ""]) await assert.rejects(startKeyProxy({ upstream: "https://api.anthropic.com", apiKey, hosts: () => [], models: craft.CLAUDE_MODELS, say: () => {} }), /API key/);
});

test("an upstream over plain http off this machine is refused", async () => {
  const { startKeyProxy } = await vite.ssrLoadModule(join(RUNNER, "keyproxy.ts"));
  await assert.rejects(startKeyProxy({ upstream: "http://api.example.com", apiKey: KEY, hosts: () => [], models: craft.CLAUDE_MODELS, say: () => {} }), /https/);
});

test("appOS Cloud's settings: the key and upstream go from the environment before anything starts", () => {
  const env = { BAKEOFF_RUNNER_NAME: "cloud-1", BAKEOFF_RUN_UID: "2001", ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: "https://gateway.example/anthropic", PATH: "/bin" };
  const settings = cloud.cloudSettings(env);
  assert.equal(settings.apiKey, KEY);
  assert.equal(settings.upstream, "https://gateway.example/anthropic");
  assert.equal(settings.runUid, 2001);
  assert.deepEqual(env, { BAKEOFF_RUNNER_NAME: "cloud-1", BAKEOFF_RUN_UID: "2001", PATH: "/bin" });
});

test("appOS Cloud's settings: no name, no uid, a Claude sign-in, no key, a gateway without a key, an http gateway or a uid out of range is refused", () => {
  const good = { BAKEOFF_RUNNER_NAME: "cloud-1", BAKEOFF_RUN_UID: "2001", ANTHROPIC_API_KEY: KEY };
  const refused = (env, why) => {
    const result = cloud.cloudSettings(env);
    assert.match(result.error, why);
    assert.equal(JSON.stringify(result).includes(KEY), false);
  };
  refused({ ...good, BAKEOFF_RUNNER_NAME: undefined }, /BAKEOFF_RUNNER_NAME/);
  refused({ ...good, BAKEOFF_RUN_UID: "" }, /BAKEOFF_RUN_UID/);
  refused({ ...good, BAKEOFF_RUN_UID: "0" }, /BAKEOFF_RUN_UID/);
  refused({ ...good, BAKEOFF_RUN_UID: "60000" }, /BAKEOFF_RUN_UID/);
  refused({ ...good, CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-x" }, /CLAUDE_CODE_OAUTH_TOKEN/);
  refused({ ...good, ANTHROPIC_API_KEY: undefined }, /ANTHROPIC_API_KEY/);
  // A run's requests leave from the runner's address: a gateway that takes them without a key skips the proxy's budget.
  refused({ ...good, ANTHROPIC_API_KEY: undefined, ANTHROPIC_BASE_URL: "https://gateway.example/anthropic" }, /ANTHROPIC_API_KEY/);
  refused({ ...good, ANTHROPIC_BASE_URL: "http://127.0.0.1:9" }, /https/);
  refused({ ...good, BAKEOFF_RUN_TOKENS: "5" }, /BAKEOFF_RUN_TOKENS/);
});

test("appOS Cloud's runner won't start without BAKEOFF_RUNNER_NAME or BAKEOFF_RUN_UID", () => {
  const start = (env) => {
    const boot = `import { createServer } from "vite";
const vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
process.argv = [process.argv[0], "bin.ts", "--kind", "cloud", "https://appos.example/f/x/cli"];
await vite.ssrLoadModule(${JSON.stringify(join(RUNNER, "bin.ts"))});
process.stderr.write("started\\n");
process.exit(0);`;
    return spawnSync(process.execPath, ["--input-type=module", "-e", boot], { cwd: RUNNER, encoding: "utf8", timeout: 60_000, env: { PATH: process.env.PATH, HOME, BAKEOFF_HOME: HOME, ...env } });
  };
  for (const [env, why] of [
    [{ BAKEOFF_RUN_UID: "2001", ANTHROPIC_API_KEY: KEY }, "BAKEOFF_RUNNER_NAME"],
    [{ BAKEOFF_RUNNER_NAME: "cloud-1", ANTHROPIC_API_KEY: KEY }, "BAKEOFF_RUN_UID"],
  ]) {
    const r = start(env);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`^bakeoff-runner: .*${why}`));
    assert.equal((r.stdout + r.stderr).includes(KEY), false);
  }
});

test("a craft run's sandbox gets the proxy's address and a token of its own, never the key; the token ends with the run", async () => {
  const settings = cloud.cloudSettings({ BAKEOFF_RUNNER_NAME: "cloud-1", BAKEOFF_RUN_UID: "2001", ANTHROPIC_API_KEY: KEY });
  const claude = { proxy, base: `http://127.0.0.1:${proxy.port}`, key: settings.apiKey, tokens: settings.tokens };
  const calls = [];
  const file = { call: async (name, args) => (calls.push({ name, args }), {}) };
  let given;
  let token;
  await craft.runCraft(file, { id: 99, prompt: "Rebuild it", craft: { mode: "clean", target: "https://example.com" } }, claude, {
    timeoutMs: 60_000,
    open: (_dir, env) => {
      given = env;
      token = env.ANTHROPIC_AUTH_TOKEN;
      tokens.push(token);
      throw new Error("No sandbox in this test.");
    },
  });
  assert.equal(JSON.stringify(given).includes(KEY), false);
  assert.equal(given.ANTHROPIC_API_KEY, undefined);
  assert.equal(given.ANTHROPIC_BASE_URL, claude.base);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  // Over once the run is done.
  assert.equal((await post(token)).status, 403);
  assert.equal(JSON.stringify(calls).includes(KEY), false);
  assert.equal(calls.at(-1).name, "finish");
});

// Last: every line the proxy said above.
test("no line the proxy says holds the key or a run's token", () => {
  assert.ok(lines.length > 5);
  const said = lines.join("\n");
  assert.equal(said.includes(KEY), false);
  for (const token of tokens) assert.equal(said.includes(token), false);
  assert.ok(lines.some((l) => l.includes("req=req_test")));
});
