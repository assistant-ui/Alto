// Platform pieces apps build on (docs/backend.md): member profiles, CLI
// sign-in, and schedules delivered at least once. Same stack as api.spec.ts:
// the real workers under wrangler dev, the mock accounts issuer, no browser.
import { expect, test } from "@playwright/test";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { relayClient, type RelayDelivery } from "../../cloud/relay-client";
import { Cli, Frame, Shell, auiToken } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);

test.describe("profiles", () => {
  test("a LiveWorker and its frames read who the members are: names and avatars, never an email", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const [a, b, c, d] = [`alice-${uniq()}`, `bob-${uniq()}`, `carol-${uniq()}`, `dan-${uniq()}`];
    const alice = await Frame.open(await Shell.as(a, { name: "Alice Example", picture: "https://avatars.mock.test/alice.png" }), app, "1.0.0");
    const liveWorker = await alice.liveWorker();
    // bob: granted by id, never signed in to appOS. dan: granted by id, signed in to appOS for another app, never opened this LiveWorker.
    for (const user of [b, d]) {
      expect((await alice.json(`${liveWorker}/_members`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, role: "viewer" }) })).status).toBe(200);
    }
    const other = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    await (await Shell.as(d, { name: "Dan Elsewhere" })).appToken(other.did);
    // carol: joins with the editor link.
    const { key } = (await alice.json(`${liveWorker}/_invite`)).body;
    const carol = await Frame.open(await Shell.as(c, { name: "  Carol\u0007 Example  ", picture: "http://plain.example/c.png" }), app, "1.0.0");
    expect((await carol.json(`${liveWorker}/_join`, { method: "POST", body: JSON.stringify({ key }) })).status).toBe(200);
    expect((await carol.json(`${liveWorker}/`)).status).toBe(200);

    const want = [
      { id: a, role: "owner", name: "Alice Example", image: "https://avatars.mock.test/alice.png" },
      { id: b, role: "viewer" },
      { id: d, role: "viewer", name: "Dan Elsewhere" },
      // Control characters and space trimmed; an avatar that isn't https is dropped.
      { id: c, role: "editor", name: "Carol Example" },
    ];
    const fromBackend = (await alice.rpc(liveWorker, "profiles")).result;
    expect(fromBackend).toEqual(want);
    const fromFrame = await carol.json(`${liveWorker}/_profiles`);
    expect(fromFrame.body.profiles).toEqual(want);
    expect(JSON.stringify(fromFrame.body)).not.toContain("@");

    // A person's later sign-in with a new name updates it on their next request.
    const renamed = await Frame.open(await Shell.as(c, { name: "Carol Renamed" }), app, "1.0.0");
    expect((await renamed.json(`${liveWorker}/`)).status).toBe(200);
    expect(((await alice.json(`${liveWorker}/_profiles`)).body.profiles as { id: string; name?: string }[]).find((p) => p.id === c)?.name).toBe("Carol Renamed");

    // Not for outsiders.
    const eve = await Frame.open(await Shell.as(`eve-${uniq()}`), app, "1.0.0");
    expect((await eve.json(`${liveWorker}/_profiles`)).body.error).toBe("not-member");
  });
});

test.describe("CLI sign-in", () => {
  test("a CLI trades its device login for an app token, calls a LiveWorker and holds a stream", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const sub = `alice-${uniq()}`;
    const frame = await Frame.open(await Shell.as(sub), app, "1.0.0");
    const liveWorker = await frame.liveWorker();
    const cli = await Cli.as(sub, app.did, { name: "Alice CLI" });
    expect((await cli.json("/whoami")).body).toEqual({ user: sub, app: app.did });

    // A CLI has no bundle: it can't start a LiveWorker or make one.
    const early = await cli.json(`${liveWorker}/x`);
    expect(early.status).toBe(409);
    expect(early.body.error).toBe("not-started");
    expect((await cli.json("/actors/Probe", { method: "POST" })).body.error).toBe("bundle-unknown");

    // Once it runs (the person opened it in appOS), the running build serves the CLI as that person.
    expect((await frame.fetch(`${liveWorker}/`, { method: "POST", body: "from the app" })).status).toBe(200);
    expect((await cli.json(`${liveWorker}/x`)).body).toEqual({ path: "/x", note: "from the app", user: sub });
    expect((await cli.fetch(`${liveWorker}/`, { method: "POST", body: "from the cli" })).status).toBe(200);
    expect((await frame.json(`${liveWorker}/`)).body.note).toBe("from the cli");
    expect((await cli.json(`${liveWorker}/claims`)).body).toEqual({ app: app.did, user: sub, roles: ["owner"] });
    // The app can tell a CLI's call from the page's: the platform says so, a header can't.
    expect((await cli.json(`${liveWorker}/caller`)).body).toEqual({ user: sub, roles: ["owner"], role: "owner", via: "cli" });
    expect((await frame.json(`${liveWorker}/caller`, { headers: { "x-appos-via": "cli" } })).body).toEqual({ user: sub, roles: ["owner"], role: "owner" });
    expect((await cli.json("/actors")).body.actors.map((x: { id: string }) => `/actor/${x.id}`)).toContain(liveWorker);

    // A stream it can hold: several events over one response.
    const res = await cli.fetch(`${liveWorker}/events`);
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

    // One URL names the LiveWorker for a CLI: the token trade takes it, and the LiveWorker's routes sit under it.
    const url = Cli.liveWorkerUrl(app.did, liveWorker);
    const traded = await fetch(`${DASHBOARD}/api/cloud/cli/token`, {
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
    expect((await fetch(`${url}/x`, { headers: { authorization: `Bearer ${t.token}`, origin: DASHBOARD } })).status).toBe(403);
    expect((await fetch(`${url}/x`)).status).toBe(401);

    // Someone else's CLI is whoever they are: no role, no reach.
    const bob = await Cli.as(`bob-${uniq()}`, app.did);
    expect((await bob.json(`${liveWorker}/x`)).body.error).toBe("not-member");
  });

  test("a token for another audience, an expired one or none gets no app token", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const wrongAudience = await Cli.tokenResponse(await auiToken("alice", { audience: "urn:aui:some-other-app" }), app.did);
    expect(wrongAudience.status).toBe(401);
    const expired = await Cli.tokenResponse(await auiToken("alice", { expiresIn: "-3600" }), app.did);
    expect(expired.status).toBe(401);
    expect((await Cli.tokenResponse("garbage", app.did)).status).toBe(401);
    const none = await fetch(`${DASHBOARD}/api/cloud/cli/token`, { method: "POST", body: JSON.stringify({ app: app.did }) });
    expect(none.status).toBe(401);
    // An app token is not an accounts token.
    const cli = await Cli.as("alice", app.did);
    expect((await Cli.tokenResponse(cli.token, app.did)).status).toBe(401);
  });

  test("a browser gets no CLI token and can't use one", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const access = await auiToken("alice");
    for (const headers of [
      { origin: DASHBOARD },
      { origin: "https://evil.example" },
      { "sec-fetch-site": "same-origin" },
      { cookie: `aui-appos-test.at=${access}` },
    ] as Record<string, string>[]) {
      const res = await Cli.tokenResponse(access, app.did, headers);
      expect(res.status, JSON.stringify(headers)).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe("browser");
    }
    // The person's session cookie alone is not a CLI credential, even without an Origin.
    const cookieOnly = await fetch(`${DASHBOARD}/api/cloud/cli/token`, {
      method: "POST",
      headers: { cookie: `aui-appos-test.at=${access}`, "content-type": "application/json" },
      body: JSON.stringify({ app: app.did }),
    });
    expect(cookieOnly.status).toBe(403);
    // A CLI token sent from a page (any Origin, the shell's included) is refused.
    const cli = await Cli.as("alice", app.did);
    for (const headers of [{ origin: DASHBOARD }, { origin: "https://evil.example" }, { "sec-fetch-site": "same-origin" }] as Record<string, string>[]) {
      const res = await cli.fetch("/whoami", { headers });
      expect(res.status, JSON.stringify(headers)).toBe(403);
    }
    // Only POST /api/cloud/cli/token exists under /api/cloud/cli.
    expect((await fetch(`${DASHBOARD}/api/cloud/cli/token`)).status).toBe(405);
    expect((await fetch(`${DASHBOARD}/api/cloud/cli/other`, { method: "POST", headers: { authorization: `Bearer ${access}` } })).status).toBe(404);
  });
});

test.describe("schedules", () => {
  test("a schedule whose handler throws is tried again until it succeeds, with the same id", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`s-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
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

  test("a schedule with a key replaces the pending one with that key", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`s-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    await alice.rpc(a, "laterWith", 200, { n: 1 }, { key: "tick" });
    const id = (await alice.rpc<string>(a, "laterWith", 400, { n: 2 }, { key: "tick" })).result;
    await expect.poll(async () => (await alice.rpc(a, "scheduled")).result, { timeout: 30_000 }).toEqual({ n: 2 });
    await new Promise((r) => setTimeout(r, 1000));
    expect((await alice.rpc(a, "tries")).result).toEqual([{ id, attempt: 1 }]);
  });

  test("a LiveWorker in Trash runs no schedules; restored, the ones that came due run", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`s-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    const id = (await alice.rpc<string>(a, "laterWith", 300, { n: 1 })).result;
    expect((await alice.fetch(`${a}/_delete`, { method: "POST", body: "{}" })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 2000));
    const restoredAt = Date.now();
    expect((await alice.fetch(`${a}/_restore`, { method: "POST", body: "{}" })).status).toBe(200);
    await expect.poll(async () => (await alice.rpc(a, "scheduled")).result, { timeout: 30_000 }).toEqual({ n: 1 });
    expect((await alice.rpc<number>(a, "scheduledAt")).result).toBeGreaterThanOrEqual(restoredAt);
    expect((await alice.rpc(a, "tries")).result).toEqual([{ id, attempt: 1 }]);
  });
});

test.describe("subrequest budget", () => {
  // A facet's subrequests are charged to a stream it holds open, whichever request made them (cloud/facet-budget.ts).
  // The supervisor restarts the facet before its calls reach the cap; the test stack restarts after 25.
  test("a LiveWorker that holds a stream and keeps calling env.appos restarts before its cap: the stream ends, calls go on, storage stays", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`b-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    expect((await alice.fetch(`${a}/`, { method: "POST", body: "kept" })).status).toBe(200);
    const first = (await alice.rpc<string>(a, "boot")).result;

    const stream = await alice.fetch(`${a}/events`);
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    const ended = (async () => {
      for (;;) {
        const r = await reader.read().catch(() => ({ done: true }));
        if (r.done) return true;
      }
    })();

    // Under the restart line: the same facet, the stream still open.
    expect((await alice.rpc(a, "platformCalls", 20)).result).toBe(20);
    expect((await alice.rpc<string>(a, "boot")).result).toBe(first);
    // Over it: the next call runs on a new facet, and the stream the old one held ends.
    expect((await alice.rpc(a, "platformCalls", 10)).result).toBe(10);
    const second = (await alice.rpc<string>(a, "boot")).result;
    expect(second).not.toBe(first);
    expect(await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 10_000))])).toBe(true);
    expect((await alice.json(`${a}/x`)).body.note).toBe("kept");
    // Requests and schedules keep working on the new facet.
    expect((await alice.rpc(a, "platformCalls", 5)).result).toBe(5);
    expect((await alice.rpc<string>(a, "boot")).result).toBe(second);
  });
});

test.describe("a facet the runtime starts again", () => {
  // The runtime may start a LiveWorker's facet again on its own (its isolate evicted, an abort), under a supervisor
  // that attached the old one. Its next call still finds env.appos ready: a request, an RPC, a schedule.
  test("its first call after the restart runs with env.appos attached", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`r-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    const first = (await alice.rpc<string>(a, "boot")).result;
    expect((await alice.rpc<{ className: string }>(a, "instance")).result?.className).toBe("Probe");
    await alice.rpc(a, "reset");
    const after = await alice.rpc<{ className: string }>(a, "instance");
    expect(after.body).toMatchObject({ result: { className: "Probe" } });
    expect((await alice.rpc<string>(a, "boot")).result).not.toBe(first);
    // A request's first try after another restart: the same.
    await alice.rpc(a, "reset");
    const claims = await alice.json(`${a}/claims`);
    expect(claims.status).toBe(200);
    expect(claims.body.app).toBe(app.did);
  });
});

/** The shell's _openweb { open }: appOS's prompt opening a file to the web, or App info closing it. */
const openWeb = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** A webhook sender: GitHub's event header, and the probe's stand-in for a signature. */
const deliver = (to: string, headers: Record<string, string> = {}, body = '{"action":"opened"}') =>
  fetch(to, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-test-signature": "sesame", ...headers }, body });

test.describe("webhooks", () => {
  test("a LiveWorker's webhook URL delivers a POST to onWebhook with no caller; nothing else reaches it", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", appos: { openWeb: true } });
    const alice = await Frame.open(await Shell.as(`w-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    const b = await alice.liveWorker();
    // No URL until its owner opens the file to the web (docs/backend.md, "Open to the web").
    expect((await alice.rpc(a, "hookUrl")).body.message).toMatch(/^not-allowed: the file's owner hasn't allowed connections from the open web/);
    expect((await alice.json(`${a}/_openweb`, openWeb({ open: true }))).status).toBe(200);
    const url = (await alice.rpc<string>(a, "hookUrl")).result!;
    expect(url).toMatch(new RegExp(`^${DASHBOARD}/api/cloud/hook/${encodeURIComponent(app.did).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/cloud-Probe-[A-Za-z0-9_-]+/[A-Za-z0-9_-]{32}$`));
    // The same URL every time.
    expect((await alice.rpc<string>(a, "hookUrl")).result).toBe(url);
    const ok = await deliver(url, { cookie: "aui-appos-test.at=whatever", "x-appos-user": "mallory" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, n: 1 });
    expect(ok.headers.get("x-leak")).toBeNull();
    // No caller, no user header, no cookie; the sender's own headers arrive.
    expect((await alice.rpc(a, "hooks")).result).toEqual([{ body: '{"action":"opened"}', event: "pull_request", caller: { roles: [], webhook: true }, user: null, cookie: null }]);
    // The handler's own check decides.
    expect((await deliver(url, { "x-test-signature": "wrong" })).status).toBe(401);
    // A wrong key, another LiveWorker (never opened, never asked for a URL), an unknown LiveWorker: the same 404.
    const wrongKey = url.replace(/[^/]+$/, "A".repeat(32));
    const otherLiveWorker = url.replace(/cloud-Probe-[^/]+/, b.replace("/actor/", ""));
    const unknown = url.replace(/cloud-Probe-[^/]+/, "cloud-Probe-nope");
    for (const bad of [wrongKey, otherLiveWorker, unknown]) {
      const res = await deliver(bad);
      expect(res.status, bad).toBe(404);
      expect(((await res.json()) as { error: string }).error).toBe("not-found");
    }
    // Refused before its body is read, a large one, chunked: the 404 arrives whole, and so does the next delivery.
    const chunked = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < 6; i++) c.enqueue(new Uint8Array(256 * 1024).fill(7));
        c.close();
      },
    });
    expect((await fetch(wrongKey, { method: "POST", headers: { "x-test-signature": "sesame" }, body: chunked, duplex: "half" } as RequestInit)).status).toBe(404);
    // Never from a page, never a GET, never over 1 MB.
    expect((await deliver(url, { origin: "https://evil.example" })).status).toBe(403);
    expect((await fetch(url)).status).toBe(405);
    expect((await deliver(url, {}, "x".repeat(1024 * 1024 + 10))).status).toBe(413);
    // onWebhook can't be called over RPC.
    expect((await alice.rpc(a, "onWebhook")).status).toBe(400);
    expect(((await alice.rpc<unknown[]>(a, "hooks")).result ?? []).length).toBe(1);
    // A deleted LiveWorker's URL is dead.
    expect((await alice.fetch(`${a}/_delete`, { method: "POST", body: "{}" })).status).toBe(200);
    expect((await deliver(url)).status).toBe(404);
  });

  test("closing the file to the web ends its URL for good; opened again, it gets a new one", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", appos: { openWeb: true } });
    const alice = await Frame.open(await Shell.as(`w-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    expect((await alice.rpc(a, "hookUrl")).status).toBe(400);
    expect((await alice.json(`${a}/_openweb`, openWeb({ open: true }))).status).toBe(200);
    const url = (await alice.rpc<string>(a, "hookUrl")).result!;
    expect((await deliver(url)).status).toBe(200);
    expect((await alice.json(`${a}/_openweb`, openWeb({ open: false }))).status).toBe(200);
    expect((await deliver(url)).status).toBe(404);
    expect((await alice.rpc(a, "hookUrl")).body.message).toMatch(/^not-allowed/);
    expect((await alice.json(`${a}/_openweb`, openWeb({ open: true }))).status).toBe(200);
    const again = (await alice.rpc<string>(a, "hookUrl")).result!;
    expect(again).not.toBe(url);
    expect((await deliver(url)).status).toBe(404);
    expect((await deliver(again)).status).toBe(200);
  });

  test("a URL made before URLs needed the owner's yes keeps working, shown as open, until the owner closes it", async () => {
    // Its build doesn't declare appos.openWeb, as no app's did then.
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`w-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    expect((await alice.rpc(a, "hookUrl")).body.message).toMatch(/^not-allowed/);
    const { key } = (await alice.json(`${a}/_openweb`, openWeb({ seedOldHook: true }))).body as { key: string };
    const url = `${DASHBOARD}/api/cloud/hook/${encodeURIComponent(app.did)}/${a.replace("/actor/", "")}/${key}`;
    // Its sender's next delivery arrives, and the app gets the same URL.
    expect((await deliver(url)).status).toBe(200);
    expect((await alice.rpc<string>(a, "hookUrl")).result).toBe(url);
    // Open to the web from then on, where its owner sees it and closes it (App info, Files).
    expect((await alice.json(`${a}/_info`)).body.openWeb).toMatchObject({ since: expect.any(Number) });
    expect(((await alice.json("/actors")).body.actors as { id: string; openWeb?: true }[]).find((x) => a.endsWith(x.id))?.openWeb).toBe(true);
    expect((await alice.json(`${a}/_openweb`, openWeb({ open: false }))).status).toBe(200);
    expect((await deliver(url)).status).toBe(404);
    expect((await alice.rpc(a, "hookUrl")).body.message).toMatch(/^not-allowed/);
    expect(((await alice.json("/actors")).body.actors as { id: string; openWeb?: true }[]).find((x) => a.endsWith(x.id))?.openWeb).toBeUndefined();
    // Only a build that declares appos.openWeb may ask again.
    expect((await alice.json(`${a}/_openweb`, openWeb({ open: true }))).body.error).toBe("not-declared");
  });
});

test.describe("the webhook relay", () => {
  test("a host only its owner reaches gets deliveries through the cloud: 202 to the sender, pulled and acknowledged by the host", async () => {
    const owner = `relay-${uniq()}`;
    const client = relayClient({ cloud: DASHBOARD, token: () => auiToken(owner) });
    const relay = await client.register();
    expect(relay.url).toMatch(new RegExp(`^${DASHBOARD}/api/cloud/hook/relay/[A-Za-z0-9_-]{16,32}/[A-Za-z0-9_-]{32}$`));
    // Nothing waiting: a pull that doesn't wait answers at once.
    expect(await client.once(relay, async () => {}, 0)).toBe(0);
    const send = (url: string, headers: Record<string, string> = {}, body = '{"action":"opened"}') =>
      fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-hub-signature-256": "sha256=abc", ...headers }, body });
    // A pull that is waiting gets the delivery as it arrives.
    const got: RelayDelivery[] = [];
    const waiting = client.once(relay, async (d) => void got.push(d), 10);
    await new Promise((r) => setTimeout(r, 300));
    const sent = await send(relay.url, { cookie: "a=b", authorization: "Bearer x" });
    expect(sent.status).toBe(202);
    expect(await waiting).toBe(1);
    const headers = Object.fromEntries(got[0]!.headers);
    expect([new TextDecoder().decode(got[0]!.body), headers["x-github-event"], headers["x-hub-signature-256"], headers.cookie, headers.authorization]).toEqual(['{"action":"opened"}', "pull_request", "sha256=abc", undefined, undefined]);
    // Acknowledged: it doesn't come again. One the host failed on does.
    expect(await client.once(relay, async () => {}, 0)).toBe(0);
    expect((await send(relay.url, {}, "second")).status).toBe(202);
    await expect(client.once(relay, async () => Promise.reject(new Error("actor down")), 0)).rejects.toThrow("actor down");
    const again: string[] = [];
    expect(await client.once(relay, async (d) => void again.push(new TextDecoder().decode(d.body)), 0)).toBe(1);
    expect(again).toEqual(["second"]);
    // A wrong key and an unknown relay: the same 404. Never from a page; only its owner pulls.
    expect((await send(relay.url.replace(/[^/]+$/, "A".repeat(32)))).status).toBe(404);
    expect((await send(relay.url.replace(/relay\/[^/]+\//, `relay/${"B".repeat(22)}/`))).status).toBe(404);
    expect((await send(relay.url, { origin: "https://evil.example" })).status).toBe(403);
    const stranger = relayClient({ cloud: DASHBOARD, token: () => auiToken(`other-${uniq()}`) });
    await expect(stranger.once(relay, async () => {}, 0)).rejects.toThrow("404");
    expect((await fetch(relay.pull)).status).toBe(401);
    expect((await fetch(relay.pull, { headers: { authorization: `Bearer ${await auiToken(owner)}`, origin: DASHBOARD } })).status).toBe(403);
    // Removed: its URL is dead.
    await client.remove(relay);
    expect((await send(relay.url)).status).toBe(404);
  });
});

test.describe("blobs", () => {
  test("a LiveWorker keeps files beside its SQLite: parts in, a stream out, per LiveWorker, with the caps", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as(`b-${uniq()}`), app, "1.0.0");
    const a = await alice.liveWorker();
    const b = await alice.liveWorker();
    const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
    const put = (liveWorker: string, key: string, body: Uint8Array, append = false, type = "image/png") =>
      alice.fetch(`${liveWorker}/blob/${key}${append ? "?append=1" : ""}`, { method: "PUT", headers: { "content-type": type }, body: body as BodyInit });
    // Two parts make one blob.
    const first = await put(a, "att_1", bytes(700_000, 1));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ key: "att_1", size: 700_000, type: "image/png", parts: 1 });
    expect(await (await put(a, "att_1", bytes(500_000, 2), true)).json()).toMatchObject({ size: 1_200_000, parts: 2 });
    const got = await alice.fetch(`${a}/blob/att_1`);
    expect([got.status, got.headers.get("content-type"), got.headers.get("x-size"), got.headers.get("x-parts")]).toEqual([200, "image/png", "1200000", "2"]);
    const body = new Uint8Array(await got.arrayBuffer());
    expect([body.length, body[0], body[699_999], body[700_000], body[1_199_999]]).toEqual([1_200_000, 1, 1, 2, 2]);
    expect(((await (await alice.fetch(`${a}/blobs`)).json()) as { key: string }[]).map((x) => x.key)).toEqual(["att_1"]);
    // Another LiveWorker of the same app can't name it.
    expect((await alice.fetch(`${b}/blob/att_1`)).status).toBe(404);
    expect(await (await alice.fetch(`${b}/blobs`)).json()).toEqual([]);
    // A put without append replaces; a bad key and an append to nothing are refused.
    expect(await (await put(a, "att_1", bytes(10, 9))).json()).toMatchObject({ size: 10, parts: 1 });
    expect(new Uint8Array(await (await alice.fetch(`${a}/blob/att_1`)).arrayBuffer())).toEqual(bytes(10, 9));
    expect(((await (await put(a, "bad key!", bytes(1, 1))).json()) as { error: string }).error).toBe("bad-key");
    expect(((await (await put(a, "att_none", bytes(1, 1), true)).json()) as { error: string }).error).toBe("no-blob");
    // Past the old 25 MB: a blob is at most 1 GB (a part is at most 1 MB, the size of a request an app can receive;
    // tests/unit/blobs.test.ts has the cap refusing).
    expect((await put(a, "big", bytes(1_000_000, 3))).status).toBe(200);
    let last = { status: 200, error: "" };
    for (let i = 0; i < 27 && last.status === 200; i++) {
      const res = await put(a, "big", bytes(1_000_000, 3), true);
      last = { status: res.status, error: res.ok ? "" : ((await res.json()) as { error: string }).error };
    }
    expect(last).toEqual({ status: 200, error: "" });
    expect(await (await alice.fetch(`${a}/blob/big`, { method: "DELETE" })).json()).toEqual({ deleted: true });
    // Deleted: gone.
    expect(await (await alice.fetch(`${a}/blob/att_1`, { method: "DELETE" })).json()).toEqual({ deleted: true });
    expect((await alice.fetch(`${a}/blob/att_1`)).status).toBe(404);
  });
});
