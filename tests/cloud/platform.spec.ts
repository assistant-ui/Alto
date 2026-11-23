// Platform pieces apps build on (docs/backend.md): member profiles, CLI
// sign-in, and schedules delivered at least once. Same stack as api.spec.ts:
// the real workers under wrangler dev, the mock accounts issuer, no browser.
import { expect, test } from "@playwright/test";
import { makeApp, newSigner } from "./apps";
import { Cli, Frame, Shell, auiToken } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);

test.describe("profiles", () => {
  test("an actor and its frames read who the members are: names and avatars, never an email", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const [a, b, c, d] = [`alice-${uniq()}`, `bob-${uniq()}`, `carol-${uniq()}`, `dan-${uniq()}`];
    const alice = await Frame.open(await Shell.as(a, { name: "Alice Example", picture: "https://avatars.mock.test/alice.png" }), app, "1.0.0");
    const actor = await alice.actor();
    // bob: granted by id, never signed in to appOS. dan: granted by id, signed in to appOS for another app, never opened this actor.
    for (const user of [b, d]) {
      expect((await alice.json(`${actor}/_members`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, role: "viewer" }) })).status).toBe(200);
    }
    const other = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    await (await Shell.as(d, { name: "Dan Elsewhere" })).appToken(other.did);
    // carol: joins with the editor link.
    const { key } = (await alice.json(`${actor}/_invite`)).body;
    const carol = await Frame.open(await Shell.as(c, { name: "  Carol\u0007 Example  ", picture: "http://plain.example/c.png" }), app, "1.0.0");
    expect((await carol.json(`${actor}/_join`, { method: "POST", body: JSON.stringify({ key }) })).status).toBe(200);
    expect((await carol.json(`${actor}/`)).status).toBe(200);

    const want = [
      { id: a, role: "owner", name: "Alice Example", image: "https://avatars.mock.test/alice.png" },
      { id: b, role: "viewer" },
      { id: d, role: "viewer", name: "Dan Elsewhere" },
      // Control characters and space trimmed; an avatar that isn't https is dropped.
      { id: c, role: "editor", name: "Carol Example" },
    ];
    const fromBackend = (await alice.rpc(actor, "profiles")).result;
    expect(fromBackend).toEqual(want);
    const fromFrame = await carol.json(`${actor}/_profiles`);
    expect(fromFrame.body.profiles).toEqual(want);
    expect(JSON.stringify(fromFrame.body)).not.toContain("@");

    // A person's later sign-in with a new name updates it on their next request.
    const renamed = await Frame.open(await Shell.as(c, { name: "Carol Renamed" }), app, "1.0.0");
    expect((await renamed.json(`${actor}/`)).status).toBe(200);
    expect(((await alice.json(`${actor}/_profiles`)).body.profiles as { id: string; name?: string }[]).find((p) => p.id === c)?.name).toBe("Carol Renamed");

    // Not for outsiders.
    const eve = await Frame.open(await Shell.as(`eve-${uniq()}`), app, "1.0.0");
    expect((await eve.json(`${actor}/_profiles`)).body.error).toBe("not-member");
  });
});

test.describe("CLI sign-in", () => {
  test("a CLI trades its device login for an app token, calls an actor and holds a stream", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const sub = `alice-${uniq()}`;
    const frame = await Frame.open(await Shell.as(sub), app, "1.0.0");
    const actor = await frame.actor();
    const cli = await Cli.as(sub, app.did, { name: "Alice CLI" });
    expect((await cli.json("/whoami")).body).toEqual({ user: sub, app: app.did });

    // A CLI has no bundle: it can't start an actor or make one.
    const early = await cli.json(`${actor}/x`);
    expect(early.status).toBe(409);
    expect(early.body.error).toBe("not-started");
    expect((await cli.json("/actors/Probe", { method: "POST" })).body.error).toBe("bundle-unknown");

    // Once it runs (the person opened it in appOS), the running build serves the CLI as that person.
    expect((await frame.fetch(`${actor}/`, { method: "POST", body: "from the app" })).status).toBe(200);
    expect((await cli.json(`${actor}/x`)).body).toEqual({ path: "/x", note: "from the app", user: sub });
    expect((await cli.fetch(`${actor}/`, { method: "POST", body: "from the cli" })).status).toBe(200);
    expect((await frame.json(`${actor}/`)).body.note).toBe("from the cli");
    expect((await cli.json(`${actor}/claims`)).body).toEqual({ app: app.did, user: sub, roles: ["owner"] });
    expect((await cli.json("/actors")).body.actors.map((x: { id: string }) => `/actor/${x.id}`)).toContain(actor);

    // A stream it can hold: several events over one response.
    const res = await cli.fetch(`${actor}/events`);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("data: 2")) {
      const { done, value } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    await reader.cancel();
    expect(text).toContain("data: 0");
    expect(text).toContain("data: 2");

    // One URL names the actor for a CLI: the token trade takes it, and the actor's routes sit under it.
    const url = Cli.actorUrl(app.did, actor);
    const traded = await fetch("http://localhost:10071/api/cloud/cli/token", {
      method: "POST",
      headers: { authorization: `Bearer ${await auiToken(sub)}`, "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    expect(traded.status).toBe(200);
    const t = (await traded.json()) as { token: string; app: string; expiresAt: number };
    expect(t.app).toBe(app.did);
    expect(t.expiresAt).toBeGreaterThan(Date.now() + 50 * 60_000);
    const viaUrl = await fetch(`${url}/x`, { headers: { authorization: `Bearer ${t.token}` } });
    expect(await viaUrl.json()).toEqual({ path: "/x", note: "from the cli", user: sub });
    expect((await fetch(`${url}/x`, { headers: { authorization: `Bearer ${t.token}`, origin: "http://localhost:10071" } })).status).toBe(403);
    expect((await fetch(`${url}/x`)).status).toBe(401);

    // Someone else's CLI is whoever they are: no role, no reach.
    const bob = await Cli.as(`bob-${uniq()}`, app.did);
    expect((await bob.json(`${actor}/x`)).body.error).toBe("not-member");
  });

  test("a token for another audience, an expired one or none gets no app token", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const wrongAudience = await Cli.tokenResponse(await auiToken("alice", { audience: "urn:aui:some-other-app" }), app.did);
    expect(wrongAudience.status).toBe(401);
    const expired = await Cli.tokenResponse(await auiToken("alice", { expiresIn: "-3600" }), app.did);
    expect(expired.status).toBe(401);
    expect((await Cli.tokenResponse("garbage", app.did)).status).toBe(401);
    const none = await fetch("http://localhost:10071/api/cloud/cli/token", { method: "POST", body: JSON.stringify({ app: app.did }) });
    expect(none.status).toBe(401);
    // An app token is not an accounts token.
    const cli = await Cli.as("alice", app.did);
    expect((await Cli.tokenResponse(cli.token, app.did)).status).toBe(401);
  });

  test("a browser gets no CLI token and can't use one", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const access = await auiToken("alice");
    for (const headers of [
      { origin: "http://localhost:10071" },
      { origin: "https://evil.example" },
      { "sec-fetch-site": "same-origin" },
      { cookie: `aui-appos-test.at=${access}` },
    ] as Record<string, string>[]) {
      const res = await Cli.tokenResponse(access, app.did, headers);
      expect(res.status, JSON.stringify(headers)).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe("browser");
    }
    // The person's session cookie alone is not a CLI credential, even without an Origin.
    const cookieOnly = await fetch("http://localhost:10071/api/cloud/cli/token", {
      method: "POST",
      headers: { cookie: `aui-appos-test.at=${access}`, "content-type": "application/json" },
      body: JSON.stringify({ app: app.did }),
    });
    expect(cookieOnly.status).toBe(403);
    // A CLI token sent from a page (any Origin, the shell's included) is refused.
    const cli = await Cli.as("alice", app.did);
    for (const headers of [{ origin: "http://localhost:10071" }, { origin: "https://evil.example" }, { "sec-fetch-site": "same-origin" }] as Record<string, string>[]) {
      const res = await cli.fetch("/whoami", { headers });
      expect(res.status, JSON.stringify(headers)).toBe(403);
    }
    // Only POST /api/cloud/cli/token exists under /api/cloud/cli.
    expect((await fetch("http://localhost:10071/api/cloud/cli/token")).status).toBe(405);
    expect((await fetch("http://localhost:10071/api/cloud/cli/other", { method: "POST", headers: { authorization: `Bearer ${access}` } })).status).toBe(404);
  });
});

test.describe("schedules", () => {
  test("a schedule whose handler throws is tried again until it succeeds, with the same id", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`s-${uniq()}`), app, "1.0.0");
    const a = await alice.actor();
    const id = (await alice.rpc<string>(a, "laterWith", 100, { failTimes: 1 })).result;
    await expect.poll(async () => (await alice.rpc(a, "scheduled")).result, { timeout: 30_000 }).toEqual({ failTimes: 1 });
    expect((await alice.rpc(a, "tries")).result).toEqual([
      { id, attempt: 1 },
      { id, attempt: 2 },
    ]);
    // Delivered once it succeeded: nothing runs again.
    await new Promise((r) => setTimeout(r, 1500));
    expect(((await alice.rpc<unknown[]>(a, "tries")).result ?? []).length).toBe(2);
  });
});
