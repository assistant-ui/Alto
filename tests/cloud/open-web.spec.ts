// Open to the web (docs/backend.md, "Open to the web"): a LiveWorker whose app
// declares appos.openWeb takes git's smart HTTP with no platform sign-in at its
// file's address plus .git, once its owner opened it (the shell's _openweb,
// after appOS's prompt). Requests reach its fetch() at git's route, with
// Authorization untouched and no identity: nobody the platform vouches for.
// An address that names nothing, and every refusal of one that does, is the
// same 401, so nobody learns a file is there. Same stack as api.spec.ts: the
// real workers under wrangler dev.
import { expect, test } from "@playwright/test";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Cli, Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const LIMIT = 64 * 1024;
const REFS = "/info/refs?service=git-upload-pack";

/** A request from the open web: no Origin, no cookie, no platform token. */
const web = (url: string, init: RequestInit = {}) => fetch(url, init);

/**
 * What an address that names nothing answers. Its challenge names the repository's own resource metadata (appOS's
 * OAuth server, docs/oauth.md), from the path alone: compared here with that part masked, and checked on its own.
 */
async function nothing(url: string, init: RequestInit = {}) {
  const res = await web(url, init);
  const auth = res.headers.get("www-authenticate") ?? "";
  const repo = new URL(url).pathname.replace(/(\.git)\/.*$/, "$1");
  expect(auth, url).toContain(`resource_metadata="${DASHBOARD}/.well-known/oauth-protected-resource${repo}"`);
  return { status: res.status, auth: auth.replace(/resource_metadata="[^"]*"/, 'resource_metadata="…"'), type: res.headers.get("content-type"), body: await res.text() };
}
let NOTHING: Awaited<ReturnType<typeof nothing>>;
test.beforeAll(async () => {
  NOTHING = await nothing(`${DASHBOARD}/nobody-${uniq()}/nothing.git${REFS}`);
  expect(NOTHING.status).toBe(401);
  expect(NOTHING.auth).toContain("Basic");
});

/** Refused exactly as an address that names nothing is. */
async function refused(url: string, init: RequestInit = {}) {
  expect(await nothing(url, init), url).toEqual(NOTHING);
}

/** One owner, one LiveWorker that has run once (so a build serves it), at /<owner>/<name>; `url` is its git address. */
async function setUp(appos: Record<string, unknown> = { openWeb: { maxBody: LIMIT } }) {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", appos });
  const sub = `owner-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const name = `Repo ${uniq()}`;
  const id = (await owner.json(`/actors/Probe?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
  const liveWorker = `/actor/${id}`;
  expect((await owner.json(`${liveWorker}/claims`)).status).toBe(200);
  // The handle is claimed on the first listing, as Home does.
  expect((await (await shell.fetch("/api/cloud/actors")).json()).handle).toBe(sub);
  return { app, sub, shell, owner, id, liveWorker, url: `${DASHBOARD}/${sub}/${encodeURIComponent(name)}.git` };
}

test("closed by default, and a build without appos.openWeb can't be opened", async () => {
  const { owner, liveWorker, url } = await setUp({});
  await refused(`${url}${REFS}`);
  expect((await owner.json(`${liveWorker}/_info`)).body.openWeb).toBeNull();
  const open = await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  expect(open.status).toBe(409);
  expect(open.body.error).toBe("not-declared");
  await refused(`${url}${REFS}`);
});

test("declared but not opened: refused like an address that names nothing; only its owner opens it, never a CLI", async () => {
  const { app, sub, owner, liveWorker, url } = await setUp();
  await refused(`${url}${REFS}`);
  await refused(`${url}/git-upload-pack`, { method: "POST", body: "x" });
  // An editor can't open the owner's file; nor can the owner's own CLI token (an agent on their account).
  const bob = `bob-${uniq()}`;
  expect((await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }))).status).toBe(200);
  const editor = await Frame.open(await Shell.as(bob), app, "1.0.0");
  expect((await editor.json(`${liveWorker}/_openweb`, post({ open: true }))).body.error).toBe("forbidden");
  const cli = await Cli.as(sub, app.did);
  expect((await cli.json(`${liveWorker}/_openweb`, post({ open: true }))).body.error).toBe("forbidden");
  expect((await owner.json(`${liveWorker}/_openweb`, post({ open: "yes" }))).status).toBe(400);
  await refused(`${url}${REFS}`);
});

test("opened: git's routes at the address reach fetch() with Authorization and no identity; every refusal is nothing", async () => {
  const { app, owner, liveWorker, url } = await setUp();
  const opened = await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  expect(opened.status).toBe(200);
  expect(opened.body.openWeb).toEqual({ url, since: expect.any(Number) });
  expect((await owner.json(`${liveWorker}/_info`)).body.openWeb).toEqual(opened.body.openWeb);
  expect(((await owner.json("/actors")).body.actors as { id: string; openWeb?: true }[]).find((a) => liveWorker.endsWith(a.id))?.openWeb).toBe(true);

  // A client's own x-appos-* headers never arrive, so "no identity header" always means nobody vouched for.
  const res = await web(`${url}${REFS}`, {
    headers: { authorization: "Basic dXNlcjpzZWNyZXQ=", "x-appos-user": "mallory", "x-appos-roles": "owner", "x-appos-via": "cli", "x-appos-call": "{}" },
  });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    path: "/info/refs",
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
  // The other two routes, and the same file in another case or with a display extension before .git.
  expect((await (await web(`${url}/git-upload-pack`, { method: "POST", body: "abc" })).json()).bytes).toBe(3);
  expect((await (await web(`${url}/git-receive-pack`, { method: "POST", body: "x" })).json()).path).toBe("/git-receive-pack");
  expect((await web(`${url.replace(/\/([^/]+)\.git$/, (_, n: string) => `/${n.toUpperCase()}.probe.git`)}${REFS}`)).status).toBe(200);

  // The app's refusals (401, 403, 404, any 4xx) are the platform's nothing; a failure of the app is its own.
  for (const status of [401, 403, 404, 409]) await refused(`${url}${REFS}&status=${status}`);
  expect((await web(`${url}${REFS}&status=503`)).status).toBe(503);
  // A platform token never reaches the app: a CLI has its CLI URL for that. A bearer that isn't an appOS file token
  // is refused as an invalid token, the same for a file as for nothing.
  const foreign = await nothing(`${url}${REFS}`, { headers: { authorization: `Bearer ${owner.token}` } });
  expect(foreign).toEqual({ ...NOTHING, auth: NOTHING.auth.replace("Bearer resource_metadata=\"…\"", 'Bearer resource_metadata="…", error="invalid_token"') });

  // Never from a page: refused before the address is looked at.
  for (const headers of [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, { cookie: "aui-appos-test.at=x" }] as Record<string, string>[]) {
    expect((await web(`${url}${REFS}`, { headers })).status, JSON.stringify(headers)).toBe(403);
  }
  // Only git's routes are open: anything else under the address takes an appOS token (docs/oauth.md), open or not.
  for (const path of ["/echo", "/HEAD"]) {
    const other = await web(`${url}${path}`);
    expect(other.status, path).toBe(401);
    expect(other.headers.get("www-authenticate"), path).toContain("Bearer resource_metadata=");
  }
  // The file's CLI URL without a token is signed out, as before the open web.
  const cli = await web(`${Cli.liveWorkerUrl(app.did, liveWorker)}/echo`);
  expect(cli.status).toBe(401);
  expect((await cli.json()).error).toBe("signed-out");
  // The signed path is as it was.
  expect((await owner.json(`${liveWorker}/claims`)).body.user).toMatch(/^owner-/);
});

test("the address is the file's: another file is closed; renamed or moved, the old address names nothing", async () => {
  const { app, sub, shell, owner, id, liveWorker, url } = await setUp();
  await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  // Another LiveWorker of the same app, never opened: closed.
  await owner.json(`/actors/Probe?name=Other`, { method: "POST" });
  await refused(`${DASHBOARD}/${sub}/Other.git${REFS}`);
  // Into a folder with a space in its name, renamed: the address follows, the old one is nothing.
  const drive = async (body: unknown) => (await shell.fetch("/api/cloud/drive", post(body))).json();
  const folder = (await drive({ op: "mkdir", name: "My Work" })).folder as { id: string };
  await drive({ op: "move", app: app.did, id, folder: folder.id });
  await drive({ op: "rename", app: app.did, id, name: "Renamed repo" });
  await refused(`${url}${REFS}`);
  const moved = `${DASHBOARD}/${sub}/My%20Work/Renamed%20repo.git`;
  expect((await owner.json(`${liveWorker}/_info`)).body.openWeb.url).toBe(moved);
  expect((await web(`${moved}${REFS}`)).status).toBe(200);
  // An owner's handle changes the address too.
  const handle = `renamed-${uniq()}`;
  expect((await shell.fetch("/api/cloud/me/handle", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle }) })).status).toBe(200);
  await refused(`${moved}${REFS}`);
  expect((await owner.json(`${liveWorker}/_info`)).body.openWeb.url).toBe(`${DASHBOARD}/${handle}/My%20Work/Renamed%20repo.git`);

  // Revoked: closed, and off the listing.
  const closed = await owner.json(`${liveWorker}/_openweb`, post({ open: false }));
  expect(closed.body.openWeb).toBeNull();
  await refused(`${DASHBOARD}/${handle}/My%20Work/Renamed%20repo.git${REFS}`);
  expect(((await owner.json("/actors")).body.actors as { id: string; openWeb?: true }[]).find((a) => liveWorker.endsWith(a.id))?.openWeb).toBeUndefined();
});

test("bodies stream up to the build's appos.openWeb.maxBody, declared or chunked; over it is nothing too", async () => {
  const { owner, liveWorker, url } = await setUp();
  await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  const ok = await web(`${url}/git-receive-pack`, { method: "POST", body: new Uint8Array(LIMIT) });
  expect(ok.status).toBe(200);
  expect((await ok.json()).bytes).toBe(LIMIT);
  // Over, with a Content-Length: refused before it reaches the app.
  await refused(`${url}/git-receive-pack`, { method: "POST", body: new Uint8Array(LIMIT + 1) });
  // Over, streamed with no length (git's chunked pushes): cut off and refused.
  const chunks = (n: number) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < n; i++) c.enqueue(new Uint8Array(16 * 1024));
        c.close();
      },
    });
  const streamed = await web(`${url}/git-receive-pack`, { method: "POST", body: chunks(2), duplex: "half" } as RequestInit);
  expect(streamed.status).toBe(200);
  expect((await streamed.json()).bytes).toBe(32 * 1024);
  await refused(`${url}/git-receive-pack`, { method: "POST", body: chunks(5), duplex: "half" } as RequestInit);
});

test("a deleted file is closed to the web", async () => {
  const { owner, liveWorker, url } = await setUp();
  await owner.json(`${liveWorker}/_openweb`, post({ open: true }));
  expect((await web(`${url}${REFS}`)).status).toBe(200);
  expect((await owner.fetch(`${liveWorker}/_delete`, { method: "POST", body: "{}" })).status).toBe(200);
  await refused(`${url}${REFS}`);
});
