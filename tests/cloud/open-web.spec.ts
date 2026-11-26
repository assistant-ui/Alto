// Open to the web (docs/backend.md, "Open to the web"): a LiveWorker whose app
// declares appos.openWeb takes requests with no platform sign-in at its CLI
// URL, once its owner opened it (the shell's _openweb, after appOS's prompt).
// They reach its fetch() with Authorization untouched and no identity: nobody
// the platform vouches for. Everything else gets the 401 unsigned requests
// always got. Same stack as api.spec.ts: the real workers under wrangler dev.
import { expect, test } from "@playwright/test";
import { makeApp, newSigner } from "./apps";
import { Cli, Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const LIMIT = 64 * 1024;
const SIGNED_OUT = { error: "signed-out", message: "Sign in to appOS to use this app's cloud." };

/** A request from the open web: no Origin, no cookie, no platform token. */
const web = (url: string, init: RequestInit = {}) => fetch(url, init);

async function refused(url: string, init: RequestInit = {}) {
  const res = await web(url, init);
  expect(res.status, url).toBe(401);
  expect(await res.json()).toEqual(SIGNED_OUT);
}

/** One owner, one LiveWorker that has run once (so a build serves it). */
async function setUp(appos: Record<string, unknown> = { openWeb: { maxBody: LIMIT } }) {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", appos });
  const sub = `owner-${uniq()}`;
  const owner = await Frame.open(await Shell.as(sub), app, "1.0.0");
  const liveWorker = await owner.liveWorker();
  expect((await owner.json(`${liveWorker}/claims`)).status).toBe(200);
  return { app, sub, owner, liveWorker, url: Cli.liveWorkerUrl(app.did, liveWorker) };
}

test("closed by default, and a build without appos.openWeb can't be opened", async () => {
  const { owner, liveWorker, url } = await setUp({});
  await refused(`${url}/echo`);
  expect((await owner.json(`${liveWorker}/_info`)).body.openWeb).toBeNull();
  const open = await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  expect(open.status).toBe(409);
  expect(open.body.error).toBe("not-declared");
  await refused(`${url}/echo`);
});

test("declared but not opened: refused like any unsigned request; only its owner opens it, never a CLI", async () => {
  const { app, sub, owner, liveWorker, url } = await setUp();
  await refused(`${url}/echo`);
  await refused(`${url}/echo`, { method: "POST", body: "x" });
  // An editor can't open the owner's file; nor can the owner's own CLI token (an agent on their account).
  const bob = `bob-${uniq()}`;
  expect((await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }))).status).toBe(200);
  const editor = await Frame.open(await Shell.as(bob), app, "1.0.0");
  expect((await editor.json(`${liveWorker}/_openweb`, post({ open: true }))).body.error).toBe("forbidden");
  const cli = await Cli.as(sub, app.did);
  expect((await cli.json(`${liveWorker}/_openweb`, post({ open: true }))).body.error).toBe("forbidden");
  expect((await owner.json(`${liveWorker}/_openweb`, post({ open: "yes" }))).status).toBe(400);
  await refused(`${url}/echo`);
});

test("opened: the open web reaches fetch() with Authorization and no identity; revoked, it's closed again", async () => {
  const { app, owner, liveWorker, url } = await setUp();
  const opened = await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  expect(opened.status).toBe(200);
  expect(opened.body.openWeb).toEqual({ url, since: expect.any(Number) });
  expect((await owner.json(`${liveWorker}/_info`)).body.openWeb).toEqual(opened.body.openWeb);
  expect(((await owner.json("/actors")).body.actors as { id: string; openWeb?: true }[]).find((a) => liveWorker.endsWith(a.id))?.openWeb).toBe(true);

  // A client's own x-appos-* headers never arrive, so "no identity header" always means nobody vouched for.
  const res = await web(`${url}/echo`, {
    headers: { authorization: "Basic dXNlcjpzZWNyZXQ=", "x-appos-user": "mallory", "x-appos-roles": "owner", "x-appos-via": "cli", "x-appos-call": "{}" },
  });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    method: "GET",
    bytes: 0,
    auth: "Basic dXNlcjpzZWNyZXQ=",
    cookie: null,
    appos: [],
    caller: { roles: [], web: true },
    identity: { user: null, roles: [] },
  });
  // The app's own headers come back; a cookie and the platform's names don't.
  expect(res.headers.get("x-app")).toBe("kept");
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("x-appos-leak")).toBeNull();

  // Never from a page.
  for (const headers of [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, { cookie: "aui-appos-test.at=x" }] as Record<string, string>[]) {
    expect((await web(`${url}/echo`, { headers })).status, JSON.stringify(headers)).toBe(403);
  }
  // Only the app's own routes: the platform's calls aren't on the open web.
  for (const call of ["_info", "_members", "_rpc", "_openweb", "_delete"]) await refused(`${url}/${call}`, { method: "POST", body: "{}" });
  // Another LiveWorker of the same app, never opened: closed.
  await refused(`${Cli.liveWorkerUrl(app.did, await owner.liveWorker())}/echo`);
  // The signed path is as it was.
  expect((await owner.json(`${liveWorker}/claims`)).body.user).toMatch(/^owner-/);

  // Revoked: closed, and off the listing.
  const closed = await owner.json(`${liveWorker}/_openweb`, post({ open: false }));
  expect(closed.body.openWeb).toBeNull();
  await refused(`${url}/echo`);
  expect(((await owner.json("/actors")).body.actors as { id: string; openWeb?: true }[]).find((a) => liveWorker.endsWith(a.id))?.openWeb).toBeUndefined();
});

test("bodies stream up to the build's appos.openWeb.maxBody, declared or chunked", async () => {
  const { owner, liveWorker, url } = await setUp();
  await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  const ok = await web(`${url}/echo`, { method: "POST", body: new Uint8Array(LIMIT) });
  expect(ok.status).toBe(200);
  expect((await ok.json()).bytes).toBe(LIMIT);
  // Over, with a Content-Length: refused before it reaches the app.
  const big = await web(`${url}/echo`, { method: "POST", body: new Uint8Array(LIMIT + 1) });
  expect(big.status).toBe(413);
  // Over, streamed with no length (git's chunked pushes): cut off and refused.
  const chunks = (n: number) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < n; i++) c.enqueue(new Uint8Array(16 * 1024));
        c.close();
      },
    });
  const streamed = await web(`${url}/echo`, { method: "POST", body: chunks(2), duplex: "half" } as RequestInit);
  expect(streamed.status).toBe(200);
  expect((await streamed.json()).bytes).toBe(32 * 1024);
  const overStreamed = await web(`${url}/echo`, { method: "POST", body: chunks(5), duplex: "half" } as RequestInit);
  expect(overStreamed.status).toBe(413);
});

test("a deleted file is closed to the web", async () => {
  const { owner, liveWorker, url } = await setUp();
  await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  expect((await web(`${url}/echo`)).status).toBe(200);
  expect((await owner.fetch(`${liveWorker}/_delete`, { method: "POST", body: "{}" })).status).toBe(200);
  await refused(`${url}/echo`);
});
