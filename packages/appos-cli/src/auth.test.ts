import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { defaultCredentialsFile } from "aui-auth/cli";
import { SignedOut, bearer, discoverIssuer, forgetToken, tokenRoute } from "./auth.js";
import { BoardClient } from "./client.js";
import { saveHostIssuer } from "./config.js";

const home = mkdtempSync(join(tmpdir(), "board-auth-"));
process.env.XDG_CONFIG_HOME = home;
process.env.APPOS_CONFIG_DIR = join(home, "board");
const HOST = "https://host.example";
const ISSUER = "https://accounts.example";
const ACTOR = `${HOST}/api/cloud/cli/app/did%3Aweb%3Aboard/actor/cloud-Board-abc`;
const TOKEN = `${HOST}/api/cloud/cli/token`;
// The host named its provider at its last sign-in.
saveHostIssuer(HOST, ISSUER);

const signIn = () => {
  const file = defaultCredentialsFile(ISSUER, HOST);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ user: { sub: "u1", name: "Ada" }, tokens: { accessToken: "device-token", refreshToken: "r", idToken: null, accessTokenExpiresAt: Date.now() + 3_600_000 } }));
};

test("signed out: a board says to sign in with its host, and asks the host for nothing", async () => {
  let asked = 0;
  await assert.rejects(
    bearer({ url: ACTOR, name: "" }, (async () => (asked++, new Response())) as typeof fetch),
    (error) => error instanceof SignedOut && error.message === `Not signed in to ${HOST}. Run: board login ${HOST}`,
  );
  assert.equal(asked, 0);
});

test("a development sign-in is refused for a board that is not on this machine", async () => {
  await assert.rejects(bearer({ url: ACTOR, name: "", dev: "ada" }), /only works for a board on this machine/);
});

test("the device token is traded for an app token by the actor's URL, cached, and traded again after a 401", async () => {
  signIn();
  const calls: { url: string; auth: string | null; body?: string; origin: string | null; cookie: string | null }[] = [];
  let minted = 0;
  let rejectOld = false;
  const cloud = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(input), auth: headers.get("authorization"), body: init?.body as string | undefined, origin: headers.get("origin"), cookie: headers.get("cookie") });
    if (String(input) === TOKEN) return Response.json({ token: `app-token-${++minted}`, app: "did:web:board", expiresAt: Date.now() + 3_600_000 });
    if (rejectOld && headers.get("authorization") === "Bearer app-token-1") return Response.json({ error: "expired" }, { status: 401 });
    return Response.json({ board: null, viewer: { member: "u1", role: "owner" }, members: [], agents: [], projects: [], settings: {}, tasks: [] });
  }) as typeof fetch;
  const client = new BoardClient({ url: ACTOR, name: "" }, { agent: "s1", session: "s1" }, cloud);

  await client.document();
  await client.document();
  assert.equal(minted, 1, "one trade, then the cache");
  assert.deepEqual(calls[0], { url: TOKEN, auth: "Bearer device-token", body: JSON.stringify({ url: ACTOR }), origin: null, cookie: null });
  assert.equal(calls[1]?.url, `${ACTOR}/api/board/document`);
  assert.equal(calls[1]?.auth, "Bearer app-token-1");

  rejectOld = true;
  await client.document();
  assert.equal(minted, 2, "a 401 drops the cached token and trades once more");
  assert.equal(calls.at(-1)?.auth, "Bearer app-token-2");
});

test("the platform's own refusals keep their code and message", async () => {
  signIn();
  const cloud = (async (input: RequestInfo | URL) =>
    String(input).endsWith("/token") ? Response.json({ token: "t", expiresAt: Date.now() + 3_600_000 }) : Response.json({ error: "not-member", message: "You are not a member of this board." }, { status: 403 })) as typeof fetch;
  const other = `${HOST}/api/cloud/cli/app/did%3Aweb%3Aboard/actor/cloud-Board-other`;
  await assert.rejects(new BoardClient({ url: other, name: "" }, {}, cloud).document(), (error: any) => error.code === "not-member" && error.status === 403 && /not a member/.test(error.message));
});

test("the token route is beside the board's URL; the issuer is the one the host names, else the host itself", async () => {
  assert.equal(tokenRoute(ACTOR), TOKEN);
  assert.equal(tokenRoute("https://h.example/base/api/cloud/cli/app/did%3Aweb%3Ab/actor/x"), "https://h.example/base/api/cloud/cli/token");
  const answering = (body: unknown, type = "application/json") => (async () => new Response(JSON.stringify(body), { headers: { "content-type": type } })) as typeof fetch;
  assert.equal(await discoverIssuer("https://a.example", answering({ resource: "https://a.example", authorization_servers: ["https://id.example/x"] })), "https://id.example");
  assert.equal(await discoverIssuer("https://b.example", answering("<!doctype html>", "text/html")), "https://b.example");
  assert.equal(await discoverIssuer("https://c.example", answering({ authorization_servers: ["http://id.example"] })), "https://c.example", "a provider over plain http is not taken");
  assert.equal(await discoverIssuer("https://d.example", (async () => { throw new Error("offline"); }) as typeof fetch), "https://d.example");
});

// A host whose renewals this test plays: device access tokens that live seconds, a refresh token that rotates on use.
const REFRESH = `${HOST}/api/auth/device/token`;
const credentials = () => {
  try {
    return JSON.parse(readFileSync(defaultCredentialsFile(ISSUER, HOST), "utf8")) as { tokens: { accessToken: string; refreshToken: string } };
  } catch {
    return null;
  }
};
const signInShortLived = (refreshToken: string) => {
  forgetToken({ url: ACTOR, name: "" });
  const file = defaultCredentialsFile(ISSUER, HOST);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ user: { id: "u1", name: "Ada", email: "", image: null }, tokens: { accessToken: "expired", refreshToken, idToken: null, accessTokenExpiresAt: Date.now() - 1000 } }));
};
type Answer = "rotate" | "offline" | "502" | "404" | "refuse";
function renewingHost(plan: Answer[]) {
  const state = { live: "r0", n: 0, renewals: 0 };
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === REFRESH) {
      state.renewals++;
      const answer = plan.shift() ?? "rotate";
      if (answer === "offline") throw new TypeError("fetch failed");
      if (answer === "502") return new Response("<html>bad gateway</html>", { status: 502 });
      if (answer === "404") return new Response("Not found\n", { status: 404 });
      const spent = new URLSearchParams(String(init?.body)).get("refresh_token");
      if (answer === "refuse" || spent !== state.live) return Response.json({ error: "invalid_grant", error_description: "session not found" }, { status: 400 });
      state.live = `r${++state.n}`;
      return Response.json({ access_token: `device-${state.n}`, refresh_token: state.live, token_type: "Bearer", expires_in: 10 });
    }
    // An app token that is already due, so every call renews the device token.
    if (url === TOKEN) return Response.json({ token: `app-for-${new Headers(init?.headers).get("authorization")}`, expiresAt: Date.now() });
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;
  return { state, fetcher };
}
const quick = async () => {};

test("a login stays renewed across short-lived device tokens: each renewal rotates the stored refresh token (LIFE-3042)", async () => {
  signInShortLived("r0");
  const { state, fetcher } = renewingHost([]);
  for (let i = 1; i <= 5; i++) {
    assert.equal(await bearer({ url: ACTOR, name: "" }, fetcher, quick), `app-for-Bearer device-${i}`);
    assert.equal(credentials()?.tokens.refreshToken, `r${i}`);
  }
  assert.equal(state.renewals, 5);
});

test("a renewal with no answer or a 5xx is tried once more; another 4xx keeps the login; only a refusal ends it, saying how to sign in (LIFE-3042)", async () => {
  signInShortLived("r0");
  // Offline, then answered: one retry, still signed in.
  let host = renewingHost(["offline"]);
  assert.equal(await bearer({ url: ACTOR, name: "" }, host.fetcher, quick), "app-for-Bearer device-1");
  assert.equal(host.state.renewals, 2);

  // A bad gateway twice: the command fails, the login and its refresh token stay.
  signInShortLived("r0");
  host = renewingHost(["502", "502"]);
  await assert.rejects(bearer({ url: ACTOR, name: "" }, host.fetcher, quick), (error) => !(error instanceof SignedOut));
  assert.equal(credentials()?.tokens.refreshToken, "r0");

  // A 404 (a route lost in a deploy): not a refusal, the login stays.
  host = renewingHost(["404", "404", "404", "404"]);
  await assert.rejects(bearer({ url: ACTOR, name: "" }, host.fetcher, quick), (error) => !(error instanceof SignedOut));
  assert.equal(credentials()?.tokens.refreshToken, "r0");
  // ...and the next call renews it.
  assert.equal(await bearer({ url: ACTOR, name: "" }, renewingHost([]).fetcher, quick), "app-for-Bearer device-1");

  // Refused twice: the login is over, and the message says so and how to sign in again.
  signInShortLived("r0");
  host = renewingHost(["refuse", "refuse"]);
  await assert.rejects(
    bearer({ url: ACTOR, name: "" }, host.fetcher, quick),
    (error) => error instanceof SignedOut && error.message === `${HOST} ended this sign-in: it refused to renew it. Sign in again: board login ${HOST}`,
  );
  assert.equal(credentials(), null);
});

test("a renewal under way finishes and is saved before a stop signal ends the process (LIFE-3042)", async () => {
  signInShortLived("r0");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      import { bearer } from ${JSON.stringify(new URL("./auth.js", import.meta.url).href)};
      const fetcher = async (input, init) => {
        if (String(input).endsWith("/api/auth/device/token")) {
          process.stdout.write("renewing\\n");
          await new Promise((done) => setTimeout(done, 400));
          return Response.json({ access_token: "device-1", refresh_token: "r1", token_type: "Bearer", expires_in: 600 });
        }
        return Response.json({ token: "app", expiresAt: Date.now() + 3_600_000 });
      };
      await bearer({ url: ${JSON.stringify(ACTOR)}, name: "" }, fetcher);
      process.stdout.write("done\\n");
      setTimeout(() => {}, 5000);
      `,
    ],
    { env: { ...process.env }, stdio: ["ignore", "pipe", "inherit"] },
  );
  let out = "";
  await new Promise<void>((ready, fail) => {
    const late = setTimeout(() => (child.kill("SIGKILL"), fail(new Error(`no renewal started: ${out}`))), 10_000);
    child.stdout!.on("data", (chunk) => ((out += chunk), out.includes("renewing") && (clearTimeout(late), ready())));
  });
  child.kill("SIGTERM");
  const [, signal] = (await once(child, "exit")) as [number | null, NodeJS.Signals | null];
  assert.equal(signal, "SIGTERM", "the signal still ends it");
  assert.equal(credentials()?.tokens.refreshToken, "r1", "after the rotated refresh token was saved");
});
