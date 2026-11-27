// Who reaches a file, as the app sees it (docs/backend.md, "Writing a backend"): env.appos.passport answers the
// platform's stamp as a Passport principal, and env.appos.origins names the shell origins whose pages reach it. Same
// stack as api.spec.ts: the real workers under wrangler dev.
import { expect, test } from "@playwright/test";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Cli, Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** An owner's file that has run once, at /<owner>/<name>. */
async function setUp(appos: Record<string, unknown> = {}) {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", appos });
  const sub = `owner-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const name = `File ${uniq()}`;
  const id = (await owner.json(`/actors/Probe?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
  const liveWorker = `/actor/${id}`;
  expect((await owner.json(`${liveWorker}/claims`)).status).toBe(200);
  expect((await (await shell.fetch("/api/cloud/actors")).json()).handle).toBe(sub);
  return { app, sub, shell, owner, id, liveWorker, address: `${DASHBOARD}/${sub}/${encodeURIComponent(name)}` };
}

test.describe("env.appos.passport and env.appos.origins", () => {
  test("the shell's request: the user and their role as a principal, and the shell's origins", async () => {
    const { app, sub, owner, liveWorker } = await setUp();
    const { body } = await owner.json(`${liveWorker}/passport`);
    expect(body).toEqual({
      principal: { provider: "appos", credential: { header: "x-appos-user" }, sub, scopes: ["owner"], claims: { app: app.did, roles: ["owner"] } },
      origins: [DASHBOARD],
    });
  });

  test("a member is their own role; nothing a frame sends about identity counts", async () => {
    const { app, owner, liveWorker } = await setUp();
    const bob = `bob-${uniq()}`;
    expect((await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "viewer" }))).status).toBe(200);
    const viewer = await Frame.open(await Shell.as(bob), app, "1.0.0");
    const forged = { "x-appos-user": "mallory", "x-appos-roles": "owner", "x-appos-via": "cli" };
    const { body } = await viewer.json(`${liveWorker}/passport`, { headers: forged });
    expect(body.principal).toEqual({ provider: "appos", credential: { header: "x-appos-user" }, sub: bob, scopes: ["viewer"], claims: { app: app.did, roles: ["viewer"] } });
  });

  test("a CLI's token says via: cli", async () => {
    const { app, sub, liveWorker } = await setUp();
    const cli = await Cli.as(sub, app.did);
    const { body } = await cli.json(`${liveWorker}/passport`);
    expect(body.principal.claims).toEqual({ app: app.did, roles: ["owner"], via: "cli" });
  });

  test("the open web: no principal, whatever Authorization it brings", async () => {
    const { owner, liveWorker, address } = await setUp({ openWeb: true });
    expect((await owner.json(`${liveWorker}/_openweb`, post({ open: true }))).status).toBe(200);
    const res = await fetch(`${address}.git/info/refs?service=git-upload-pack&passport`, { headers: { authorization: "Basic eDp5" } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.principal).toBeNull();
    expect(body.caller).toEqual({ roles: [], web: true });
  });
});
