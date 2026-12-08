import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { FileSignedOut, fileFetch, fileHost, fileToken, signInToFile, signOutOfFile, signedInToFile } from "./file-grant.js";

const home = mkdtempSync(join(tmpdir(), "appos-file-grant-"));
after(() => rmSync(home, { recursive: true, force: true }));
process.env.XDG_CONFIG_HOME = home;
process.env.APPOS_CONFIG_DIR = join(home, "config");
const HOST = "https://cloud.example";
const RESOURCE = `${HOST}/ada/Traces/api`;
const sleep = async () => {};

/**
 * The appOS cloud as a CLI sees it (cloud/oauth-routes.ts): its metadata, the device grant (pending once, then slow
 * down, then approved, unless `deny`), refresh tokens that rotate (one used twice ends the grant), and the file's
 * routes under the resource, checking the access token they issued.
 */
function fakeCloud(options: { deny?: boolean } = {}) {
  const seen: { path: string; form?: Record<string, string>; auth?: string | null }[] = [];
  let polls = 0;
  let n = 0;
  let refresh = "";
  let access = "";
  let ended = false;
  const issue = () => {
    n++;
    refresh = `rt-${n}`;
    access = `at-${n}`;
    return Response.json({ access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600 });
  };
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const form = typeof init.body === "string" && url.pathname.startsWith("/oauth/") ? Object.fromEntries(new URLSearchParams(init.body)) : undefined;
    seen.push({ path: url.pathname, ...(form && { form }), auth: new Headers(init.headers).get("authorization") });
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return Response.json({ issuer: HOST, token_endpoint: `${HOST}/oauth/token`, device_authorization_endpoint: `${HOST}/oauth/device_authorization`, revocation_endpoint: `${HOST}/oauth/revoke` });
    }
    if (url.pathname === "/oauth/device_authorization") {
      return Response.json({ device_code: "dc.x", user_code: "BCDF-GHJK", verification_uri: `${HOST}/oauth/device`, verification_uri_complete: `${HOST}/oauth/device?user_code=BCDF-GHJK`, expires_in: 1800, interval: 5 });
    }
    if (url.pathname === "/oauth/token") {
      if (form!.grant_type === "refresh_token") {
        if (ended || form!.refresh_token !== refresh) {
          ended = true;
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        return issue();
      }
      polls++;
      if (polls === 1) return Response.json({ error: "authorization_pending" }, { status: 400 });
      if (polls === 2) return Response.json({ error: "slow_down" }, { status: 400 });
      if (options.deny) return Response.json({ error: "access_denied" }, { status: 400 });
      return issue();
    }
    if (url.pathname === "/oauth/revoke") {
      ended = true;
      return new Response(null, { status: 200 });
    }
    if (url.pathname.startsWith("/ada/Traces/api/")) {
      if (ended || init.headers === undefined || new Headers(init.headers).get("authorization") !== `Bearer ${access}`) return Response.json({ error: "invalid_token" }, { status: 401 });
      return Response.json({ ok: true, path: url.pathname + url.search });
    }
    return Response.json({ error: "not-found" }, { status: 404 });
  }) as typeof fetch;
  return { seen, fetcher, expire: () => (access = "rotated-away"), end: () => (ended = true) };
}

test("a host signs a CLI in to one file when its metadata names the device endpoint on its own origin", async () => {
  assert.ok(await fileHost(`${HOST}/ada/Traces`, fakeCloud().fetcher));
  const elsewhere = (async () => Response.json({ issuer: "https://other.example", token_endpoint: "https://other.example/t", device_authorization_endpoint: "https://other.example/d" })) as unknown as typeof fetch;
  assert.equal(await fileHost(`${HOST}/ada/Traces`, elsewhere), undefined);
  const none = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
  assert.equal(await fileHost(`${HOST}/ada/Traces`, none), undefined);
});

test("signs in with the device grant: says where to approve, waits through pending and slow_down, keeps the tokens 0600", async () => {
  const cloud = fakeCloud();
  const said: string[] = [];
  await signInToFile(RESOURCE, { name: "tracelake", device: "tracelake on mini", say: (l) => said.push(l), fetcher: cloud.fetcher, sleep });
  assert.deepEqual(said, [`Open ${HOST}/oauth/device?user_code=BCDF-GHJK and confirm the code BCDF-GHJK. Waiting…`]);
  const asked = cloud.seen.find((s) => s.path === "/oauth/device_authorization")!.form!;
  assert.deepEqual(asked, { client_id: "appos-cli", resource: RESOURCE, device_name: "tracelake on mini" });
  assert.equal(cloud.seen.filter((s) => s.path === "/oauth/token").length, 3);
  assert.ok(signedInToFile(RESOURCE));
  const dir = join(process.env.APPOS_CONFIG_DIR!, "files");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const f of readdirSync(dir)) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600);
  // The file's routes, under the resource, with its token.
  const call = fileFetch(RESOURCE, cloud.fetcher);
  assert.deepEqual(await (await call("/files?machine=mini")).json(), { ok: true, path: "/ada/Traces/api/files?machine=mini" });
  // A token the file refuses is renewed once, and the call goes again.
  cloud.expire();
  assert.equal((await call("/files")).status, 200);
  assert.equal(cloud.seen.filter((s) => s.form?.grant_type === "refresh_token").length, 1);
});

test("two imports renewing at once spend the refresh token once (one used twice would end the grant)", async () => {
  const cloud = fakeCloud();
  await signInToFile(RESOURCE, { name: "tracelake", say: () => {}, fetcher: cloud.fetcher, sleep });
  const [a, b] = await Promise.all([fileToken(RESOURCE, { fetcher: cloud.fetcher, force: true }), fileToken(RESOURCE, { fetcher: cloud.fetcher, force: true })]);
  assert.equal(a, b);
  assert.equal(cloud.seen.filter((s) => s.form?.grant_type === "refresh_token").length, 1);
  assert.equal((await fileFetch(RESOURCE, cloud.fetcher)("/files")).status, 200);
});

test("a grant the host ended is FileSignedOut, and forgotten here", async () => {
  const cloud = fakeCloud();
  await signInToFile(RESOURCE, { name: "tracelake", say: () => {}, fetcher: cloud.fetcher, sleep });
  cloud.end();
  await assert.rejects(fileFetch(RESOURCE, cloud.fetcher)("/files"), FileSignedOut);
  assert.equal(signedInToFile(RESOURCE), false);
});

test("declined is an error; signing out ends the grant at the host and here", async () => {
  await assert.rejects(signInToFile(RESOURCE, { name: "tracelake", say: () => {}, fetcher: fakeCloud({ deny: true }).fetcher, sleep }), /declined/);
  const cloud = fakeCloud();
  await signInToFile(RESOURCE, { name: "tracelake", say: () => {}, fetcher: cloud.fetcher, sleep });
  await signOutOfFile(RESOURCE, cloud.fetcher);
  assert.deepEqual(cloud.seen.at(-1)?.form, { token: "rt-1", client_id: "appos-cli" });
  assert.equal(signedInToFile(RESOURCE), false);
});
