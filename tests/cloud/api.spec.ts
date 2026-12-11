// The cloud through its real entry points (dashboard worker, sandbox worker,
// service bindings, the cloud worker with Worker Loader and facets) under
// wrangler dev, with the mock accounts issuer. No browser.
import { expect, test } from "@playwright/test";
import { DASHBOARD, didDocument, makeApp, MOCK, newSigner, PROBE_BACKEND, appOrigin } from "./apps";
import { Frame, Shell, mockHits, mockRoute } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const join = (frame: Frame, liveWorker: string, key: string) =>
  frame.json(`${liveWorker}/_join`, { method: "POST", body: JSON.stringify({ key }) });

test.describe("sign-in and tokens", () => {
  test("the cloud needs an assistant-ui sign-in", async () => {
    const res = await Shell.anonymous().fetch("/api/cloud/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app: "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK" }),
    });
    expect(res.status).toBe(401);
  });

  test("a forged or garbage app token is refused", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const frame = await Frame.open(await Shell.as("alice"), app, "1.0.0");
    const [h, p] = frame.token.split(".");
    for (const token of ["garbage", `${h}.${p}.AAAA`, `${h}.${p.slice(0, -2)}xx.${frame.token.split(".")[2]}`]) {
      const res = await frame.fetch("/actors", { token });
      expect(res.status).toBe(401);
    }
  });
});

test.describe("error reports", () => {
  const send = (shell: Shell, body: unknown) =>
    shell.fetch("/api/cloud/error-reports", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const report = { code: "uncaught", message: "TypeError: x", route: "/apps/a", count: 1 };

  test("the signed-in shell files its apps' and its own; the cloud keeps the well-formed ones", async () => {
    const shell = await Shell.as(`e-${uniq()}`);
    const did = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
    const res = await send(shell, { app: did, reports: [report, { ...report, code: "Bad Code" }] });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ kept: 1 });
    expect((await send(shell, { app: "appos-shell", reports: [report] })).status).toBe(202);
    // An app from a URL, by its origin and its URL's hash (src/lib/error-reports.ts urlAppReportId), never its URL.
    expect((await send(shell, { app: `https://app.example#${"a".repeat(52)}`, reports: [report] })).status).toBe(202);
    expect((await send(shell, { app: "https://app.example/tools/", reports: [report] })).status).toBe(400);
    expect((await send(shell, { app: "not a did", reports: [report] })).status).toBe(400);
    expect((await send(shell, { app: did, reports: Array(21).fill(report) })).status).toBe(400);
    expect((await send(Shell.anonymous(), { app: did, reports: [report] })).status).toBe(401);
  });
});

test.describe("LiveWorkers", () => {
  test("each LiveWorker has its own storage; others can't reach it", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as("alice"), app, "1.0.0");
    const bob = await Frame.open(await Shell.as("bob"), app, "1.0.0");
    const a = await alice.liveWorker();
    const b = await alice.liveWorker();
    expect((await alice.fetch(`${a}/`, { method: "POST", body: "alice's note" })).status).toBe(200);
    expect((await alice.json(`${a}/x`)).body).toEqual({ path: "/x", note: "alice's note", user: "alice" });
    expect((await alice.json(`${b}/`)).body).toEqual({ path: "/", note: null, user: "alice" });
    expect((await bob.json(`${a}/`)).body.error).toBe("not-member");
    const id = await alice.rpc(a, "identity");
    expect(id.result).toEqual({ app: app.did, user: "alice", roles: ["owner"] });
    expect((await alice.json("/whoami")).body).toEqual({ user: "alice", app: app.did });
  });

  test("only create makes a LiveWorker; a class the manifest does not declare does not exist", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as("alice"), app, "1.0.0");
    const made = await alice.json("/actors/Other", { method: "POST" });
    expect(made.status).toBe(404);
    expect(made.body.error).toBe("no-class");
    const unknown = await alice.json(`/actor/cloud-Probe-never${uniq()}/`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toBe("no-actor");
    // The old paths are gone.
    expect((await alice.fetch("/instance/Probe/")).status).toBe(404);
    expect((await alice.fetch("/room/Probe/kitchen/")).status).toBe(404);
  });

  test("schedule() runs onSchedule through the supervisor's alarm; notify() reaches the dashboard", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const shell = await Shell.as(`n-${uniq()}`);
    const alice = await Frame.open(shell, app, "1.0.0");
    const a = await alice.liveWorker();
    expect((await alice.rpc(a, "later", 300)).status).toBe(200);
    await expect.poll(async () => (await alice.rpc(a, "scheduled")).result, { timeout: 15_000 }).toEqual({ hello: "world" });
    expect((await alice.rpc(a, "notifyMe", "Board updated")).result).toBe(true);
    const notes = (await (await shell.fetch("/api/cloud/notifications")).json()) as { notifications: { title: string }[] };
    expect(notes.notifications[0].title).toBe("Board updated");
  });
});

test.describe("security", () => {
  test("no URL on an app's origin reaches its backend, even with a valid token", async () => {
    const a = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const frameA = await Frame.open(await Shell.as("alice"), a, "1.0.0");
    expect((await frameA.fetch("/actors")).status).toBe(200);
    for (const path of ["/__appos/cloud/v1/actors", "/__appos/cloud/v1/whoami", "/__appos/cloud/v1/health"]) {
      const res = await fetch(`${frameA.origin}${path}`, {
        headers: { authorization: `Bearer ${frameA.token}`, origin: frameA.origin },
      });
      expect(res.status, path).toBe(404);
      expect(((await res.json()) as { error: string }).error).toBe("no-fetch-path");
    }
  });

  test("only the shell's own page sends handle requests", async () => {
    const a = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const b = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const shell = await Shell.as("alice");
    const frameA = await Frame.open(shell, a, "1.0.0");
    // From an app frame (its own origin or another app's), or another site.
    for (const from of [frameA.origin, await appOrigin(b.did), "https://evil.example"]) {
      const res = await frameA.fetch("/actors", { from });
      expect(res.status, from).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe("wrong-origin");
    }
    const cross = await frameA.fetch("/actors", { headers: { "sec-fetch-site": "cross-site" } });
    expect(cross.status).toBe(403);
    // The person's cookies are not a credential here: no app token, no backend.
    const cookiesOnly = await shell.fetch("/api/cloud/app/v1/actors");
    expect(cookiesOnly.status).toBe(401);
  });

  test("an unsigned or tampered backend is refused", async () => {
    const shell = await Shell.as("alice");
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    // Unsigned: the inner .wbn alone.
    const { innerBundle } = await import("../../src/lib/swbn/integrity");
    const unsigned = await shell.upload(app.did, innerBundle(app.swbn));
    expect(unsigned.status).toBe(400);
    expect(((await unsigned.json()) as { error: string }).error).toBe("unsigned");
    // Tampered: one byte of the backend source changed after signing.
    const tampered = app.swbn.slice();
    const at = Buffer.from(tampered).indexOf("this.env.appos.identity");
    expect(at).toBeGreaterThan(0);
    tampered[at] ^= 1;
    const res = await shell.upload(app.did, tampered);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(/signature does not match/);
    // A bundle whose manifest names another DID.
    const other = await makeApp({ signer: await newSigner(), version: "1.0.0", appos: { did: "did:web:evil.example.com" } });
    expect((await shell.upload(other.did, other.swbn)).status).toBe(400);
    // The token endpoint never makes a bundle runnable: an unknown hash is refused.
    const frame = new Frame(await appOrigin(app.did), await shell.appToken(app.did), "1.0.0", "0".repeat(128));
    expect((await frame.json("/actors/Probe", { method: "POST" })).body.error).toBe("bundle-unknown");
  });

  test("a LiveWorker never runs a lower version than it has run", async () => {
    const signer = await newSigner();
    const v11 = await makeApp({ signer, version: "1.1.0" });
    const v10 = await makeApp({ signer, version: "1.0.0" });
    const shell = await Shell.as(`low-${uniq()}`);
    const new_ = await Frame.open(shell, v11, "1.1.0");
    const a = await new_.liveWorker();
    expect((await new_.rpc(a, "version")).result).toBe("1.1.0");
    const old = await Frame.open(shell, v10, "1.0.0");
    // The older client is served by the newer backend; nothing switches it back.
    expect((await old.rpc(a, "version")).result).toBe("1.1.0");
    expect((await old.json(`${a}/_info`)).body.running.version).toBe("1.1.0");
  });

  test("a non-member can't reach a LiveWorker; an invite key gives its role", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const alice = await Frame.open(await Shell.as("alice"), app, "1.0.0");
    const bob = await Frame.open(await Shell.as("bob"), app, "1.0.0");
    const carol = await Frame.open(await Shell.as("carol"), app, "1.0.0");
    const a = await alice.liveWorker();
    expect((await alice.fetch(`${a}/`, { method: "POST", body: "hello board" })).status).toBe(200);
    const denied = await bob.json(`${a}/`);
    expect(denied.status).toBe(403);
    expect(denied.body.error).toBe("not-member");
    expect((await bob.rpc(a, "version")).status).toBe(403);
    // A wrong key is refused.
    expect((await join(bob, a, "x".repeat(32))).body.error).toBe("bad-key");
    // Members read keys; non-members can't.
    expect((await bob.json(`${a}/_invite`)).status).toBe(403);
    const editor = (await alice.json(`${a}/_invite`)).body.key as string;
    const viewer = (await alice.json(`${a}/_invite?role=viewer`)).body.key as string;
    expect(editor).not.toBe(viewer);
    expect((await join(bob, a, editor)).body).toEqual({ joined: true, role: "editor" });
    expect((await bob.json(`${a}/`)).body.note).toBe("hello board");
    expect((await join(carol, a, viewer)).body).toEqual({ joined: true, role: "viewer" });
    expect((await carol.rpc(a, "identity")).result).toMatchObject({ user: "carol", roles: ["viewer"] });
    // Viewers share only as viewers; nobody rotates (no POST).
    expect((await carol.json(`${a}/_invite`)).status).toBe(403);
    expect((await alice.json(`${a}/_invite`, { method: "POST" })).status).toBe(405);
    // Grants by id, owner only.
    expect((await bob.json(`${a}/_members`, { method: "POST", body: JSON.stringify({ user: "dave", role: "editor" }) })).status).toBe(403);
    const members = (await alice.json(`${a}/_members`)).body;
    expect(members).toMatchObject({ owner: "alice", members: ["bob", "carol"], roles: { bob: "editor", carol: "viewer" } });
    const list = (await carol.json("/actors")).body.actors as { id: string; role: string }[];
    expect(list.find((x) => `/actor/${x.id}` === a)?.role).toBe("viewer");
  });

  test("a backend with network none can't fetch; an allowlist blocks other hosts", async () => {
    const none = await makeApp({ signer: await newSigner(), version: "1.0.0", network: "none" });
    const frame = await Frame.open(await Shell.as("alice"), none, "1.0.0");
    const a = await frame.liveWorker();
    expect((await frame.rpc(a, "tryFetch", "https://example.com/")).result).toMatch(/^error: .*not permitted/);
    const listed = await makeApp({ signer: await newSigner(), version: "1.0.0", network: ["api.example.com"] });
    const f2 = await Frame.open(await Shell.as("alice"), listed, "1.0.0");
    const b = await f2.liveWorker();
    expect((await f2.rpc(b, "tryFetch", "https://example.org/")).result).toBe("status 403");
    expect((await f2.rpc(b, "tryFetch", "http://api.example.com/")).result).toBe("status 403");
  });

  test("RPC can't call platform or lifecycle methods", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const frame = await Frame.open(await Shell.as("alice"), app, "1.0.0");
    const a = await frame.liveWorker();
    for (const m of ["__apposAttach", "fetch", "onUpgrade", "onSchedule", "constructor", "_x"]) {
      const r = await frame.rpc(a, m);
      expect(r.status, m).toBe(400);
    }
  });
});

test.describe("versions and upgrades", () => {
  const WEB = () => `did:web:appos-test.example.com:apps:${uniq()}`;
  const docUrl = (did: string) => `https://appos-test.example.com/apps/${did.split(":").at(-1)}/did.json`;

  /** Alice's new LiveWorker running `v1`, and an invite key for it. */
  async function owned(v1: Awaited<ReturnType<typeof makeApp>>, version = "1.0.0", build?: number) {
    const alice = await Frame.open(await Shell.as("alice"), v1, version, build);
    const a = await alice.liveWorker();
    return { alice, a, key: (await alice.json(`${a}/_invite`)).body.key as string };
  }

  test("a member's unlisted newer version can't upgrade a LiveWorker; the owner approves or denies", async () => {
    const signer = await newSigner();
    const v1 = await makeApp({ signer, version: "1.0.0" });
    const v2 = await makeApp({ signer, version: "1.1.0" });
    const v3 = await makeApp({ signer, version: "1.2.0" });
    const { alice, a, key } = await owned(v1);
    const bobShell = await Shell.as("bob");
    const bob = await Frame.open(bobShell, v2, "1.1.0");
    // Joining is a platform call; it never needs the version gate.
    expect((await join(bob, a, key)).body.joined).toBe(true);
    const pending = await bob.json(`${a}/`);
    expect(pending.status).toBe(409);
    expect(pending.body.error).toBe("upgrade-pending");
    expect(pending.body.message).toMatch(/runs 1\.0\.0; its owner must approve 1\.1\.0/);
    // Older-or-equal clients keep working.
    expect((await alice.rpc(a, "version")).result).toBe("1.0.0");
    const info = (await alice.json(`${a}/_info`)).body;
    expect(info.pending).toMatchObject({ version: "1.1.0", by: "bob", denied: false });
    // Only the owner decides.
    expect((await bob.json(`${a}/_upgrade`, { method: "POST", body: JSON.stringify({ approve: true }) })).status).toBe(403);
    // Denied: the LiveWorker keeps 1.0.0.
    expect((await alice.json(`${a}/_upgrade`, { method: "POST", body: JSON.stringify({ approve: false }) })).body).toEqual({
      upgraded: false,
    });
    expect((await bob.json(`${a}/`)).body.error).toBe("upgrade-denied");
    expect((await alice.rpc(a, "version")).result).toBe("1.0.0");
    // A newer request replaces the denied one; the owner approves it.
    const bob3 = await Frame.open(bobShell, v3, "1.2.0");
    expect((await bob3.json(`${a}/`)).body.error).toBe("upgrade-pending");
    expect((await alice.json(`${a}/_upgrade`, { method: "POST", body: JSON.stringify({ approve: true }) })).body).toEqual({
      upgraded: true,
      version: "1.2.0",
    });
    expect((await bob3.rpc(a, "version")).result).toBe("1.2.0");
    expect((await bob3.rpc(a, "upgraded")).result).toBe("1.0.0->1.2.0");
    expect((await alice.rpc(a, "version")).result).toBe("1.2.0");
  });

  test("a version listed in the publisher's feed upgrades a LiveWorker by itself", async () => {
    const signer = await newSigner();
    const did = WEB();
    const feed = `https://appos-test.example.com/feeds/${uniq()}/updates.json`;
    await mockRoute(docUrl(did), didDocument(did, [signer], feed), "application/did+json");
    const v1 = await makeApp({ signer, did, version: "1.0.0" });
    const v2 = await makeApp({ signer, did, version: "1.1.0" });
    await mockRoute(feed, { versions: [{ version: "1.1.0", src: "draw-1.1.0.swbn", hash: v2.hash }] });
    const { alice, a, key } = await owned(v1);
    const bob = await Frame.open(await Shell.as("bob"), v2, "1.1.0");
    await join(bob, a, key);
    expect((await bob.rpc(a, "version")).result).toBe("1.1.0");
    expect((await alice.rpc(a, "upgraded")).result).toBe("1.0.0->1.1.0");
  });

  test("a listed version the host fetches itself (no hash in the feed) upgrades too", async () => {
    const signer = await newSigner();
    const did = WEB();
    const feed = `https://appos-test.example.com/u/${uniq()}.json`;
    // The running version's own appos.update names the feed.
    const v1 = await makeApp({ signer, did, version: "1.0.0", update: feed });
    await mockRoute(docUrl(did), didDocument(did, [signer]), "application/did+json");
    const v2 = await makeApp({ signer, did, version: "2.0.0" });
    await mockRoute(feed, { versions: [{ version: "2.0.0", src: "https://appos-test.example.com/b/v2.swbn" }] });
    await mockRoute("https://appos-test.example.com/b/v2.swbn", v2.swbn, "application/octet-stream");
    const { a, key } = await owned(v1);
    const bob = await Frame.open(await Shell.as("bob"), v2, "2.0.0");
    await join(bob, a, key);
    expect((await bob.rpc(a, "version")).result).toBe("2.0.0");
  });

  test("a feed the client brings is ignored", async () => {
    const signer = await newSigner();
    const did = WEB();
    await mockRoute(docUrl(did), didDocument(did, [signer]), "application/did+json");
    const v1 = await makeApp({ signer, did, version: "1.0.0" });
    // The newer bundle names its own feed, which lists itself.
    const evilFeed = `https://appos-test.example.com/evil/${uniq()}.json`;
    const v2 = await makeApp({ signer, did, version: "1.1.0", update: evilFeed });
    await mockRoute(evilFeed, { versions: [{ version: "1.1.0", src: "x.swbn", hash: v2.hash }] });
    const { a, key } = await owned(v1);
    const bob = await Frame.open(await Shell.as("bob"), v2, "1.1.0");
    await join(bob, a, key);
    expect((await bob.json(`${a}/`)).body.error).toBe("upgrade-pending");
    expect((await mockHits())[evilFeed]).toBeUndefined();
  });

  test("an upgrade must be signed by a key the LiveWorker already trusts", async () => {
    const oldKey = await newSigner();
    const newKey = await newSigner();
    const did = WEB();
    await mockRoute(docUrl(did), didDocument(did, [oldKey]), "application/did+json");
    const v1 = await makeApp({ signer: oldKey, did, version: "1.0.0" });
    const { alice, a, key } = await owned(v1);
    // The publisher's document now lists a second key, which signs 1.1.0 alone.
    await mockRoute(docUrl(did), didDocument(did, [oldKey, newKey]), "application/did+json");
    const v2 = await makeApp({ signer: newKey, did, version: "1.1.0" });
    const bob = await Frame.open(await Shell.as("bob"), v2, "1.1.0");
    await join(bob, a, key);
    expect((await bob.json(`${a}/`)).body.error).toBe("upgrade-pending");
    const approve = await alice.json(`${a}/_upgrade`, { method: "POST", body: JSON.stringify({ approve: true }) });
    expect(approve.status).toBe(409);
    expect(approve.body.error).toBe("upgrade-refused");
    expect((await alice.rpc(a, "version")).result).toBe("1.0.0");
  });

  test("the owner's own newer version upgrades their LiveWorker", async () => {
    const signer = await newSigner();
    const v1 = await makeApp({ signer, version: "1.0.0" });
    const v2 = await makeApp({ signer, version: "1.1.0" });
    const shell = await Shell.as(`own-${uniq()}`);
    const f1 = await Frame.open(shell, v1, "1.0.0");
    const a = await f1.liveWorker();
    expect((await f1.rpc(a, "version")).result).toBe("1.0.0");
    const f2 = await Frame.open(shell, v2, "1.1.0");
    expect((await f2.rpc(a, "version")).result).toBe("1.1.0");
    expect((await f2.rpc(a, "upgraded")).result).toBe("1.0.0->1.1.0");
  });

  test("the owner's newer version, sent by several requests at once, upgrades once and asks no one", async () => {
    const signer = await newSigner();
    const v1 = await makeApp({ signer, version: "1.0.0" });
    const v2 = await makeApp({ signer, version: "1.1.0" });
    const shell = await Shell.as(`own-${uniq()}`);
    const f1 = await Frame.open(shell, v1, "1.0.0");
    const a = await f1.liveWorker();
    expect((await f1.rpc(a, "version")).result).toBe("1.0.0");
    const f2 = await Frame.open(shell, v2, "1.1.0");
    const all = await Promise.all(Array.from({ length: 6 }, () => f2.rpc(a, "version")));
    expect(all.map((r) => r.result)).toEqual(Array(6).fill("1.1.0"));
    expect((await f2.rpc(a, "upgraded")).result).toBe("1.0.0->1.1.0");
    const info = (await f2.json(`${a}/_info`)).body;
    expect(info.running.version).toBe("1.1.0");
    expect(info.pending ?? null).toBeNull();
  });

  /**
   * A backend whose onUpgrade is a data migration that takes `slowMs` (a wait the facet's other calls can run during)
   * and throws on its first `failTimes` tries. Its tries are kept in its own storage, so the test sees each one.
   */
  const MIGRATING = (version: string, { slowMs = 0, failTimes = 0 } = {}) => `
import { DurableObject } from "cloudflare:workers";
export class Probe extends DurableObject {
  version() { return ${JSON.stringify(version)}; }
  state() { return { version: ${JSON.stringify(version)}, migrated: this.ctx.storage.kv.get("migrated") ?? [], tries: this.ctx.storage.kv.get("tries") ?? 0 }; }
  reset() { this.ctx.abort(new Error("reset by the test")); }
  async onUpgrade(from, to) {
    const tries = (this.ctx.storage.kv.get("tries") ?? 0) + 1;
    this.ctx.storage.kv.put("tries", tries);
    if (tries <= ${failTimes}) throw new Error("This migration fails.");
    await new Promise((r) => setTimeout(r, ${slowMs}));
    this.ctx.storage.kv.put("migrated", [...(this.ctx.storage.kv.get("migrated") ?? []), from + "->" + to]);
  }
}
`;

  test("onUpgrade finishes before the new build serves anything: a call that comes while it runs waits for it", async () => {
    const signer = await newSigner();
    const v1 = await makeApp({ signer, version: "1.0.0", backend: MIGRATING("1.0.0") });
    const v2 = await makeApp({ signer, version: "1.1.0", backend: MIGRATING("1.1.0", { slowMs: 3_000 }) });
    const shell = await Shell.as(`own-${uniq()}`);
    const f1 = await Frame.open(shell, v1, "1.0.0");
    const a = await f1.liveWorker();
    expect((await f1.rpc(a, "version")).result).toBe("1.0.0");
    const f2 = await Frame.open(shell, v2, "1.1.0");
    // The owner's build 1.1.0 moves it; its migration takes 3 s. A second call, from the page still on 1.0.0, comes
    // during it.
    const moving = f2.rpc(a, "version");
    await new Promise((r) => setTimeout(r, 1_000));
    const during = await f1.rpc(a, "state");
    expect(during.result).toEqual({ version: "1.1.0", migrated: ["1.0.0->1.1.0"], tries: 1 });
    expect((await moving).result).toBe("1.1.0");
  });

  test("an onUpgrade that throws runs again before the next call; the new build serves only once it succeeded, and never runs it twice", async () => {
    const signer = await newSigner();
    const v1 = await makeApp({ signer, version: "1.0.0", backend: MIGRATING("1.0.0") });
    const v2 = await makeApp({ signer, version: "1.1.0", backend: MIGRATING("1.1.0", { failTimes: 1 }) });
    const shell = await Shell.as(`own-${uniq()}`);
    const f1 = await Frame.open(shell, v1, "1.0.0");
    const a = await f1.liveWorker();
    expect((await f1.rpc(a, "version")).result).toBe("1.0.0");
    const f2 = await Frame.open(shell, v2, "1.1.0");
    const failed = await f2.rpc(a, "version");
    expect(failed.status).toBe(500);
    expect(failed.error).toBe("upgrade-failed");
    expect(failed.body.message).toMatch(/onUpgrade\(1\.0\.0, 1\.1\.0\) failed: This migration fails/);
    // The next call runs it again (it succeeds), then is served.
    expect((await f2.rpc(a, "state")).result).toEqual({ version: "1.1.0", migrated: ["1.0.0->1.1.0"], tries: 2 });
    // A new facet (as when the runtime evicts it) and later calls run nothing again.
    await f2.rpc(a, "reset");
    expect((await f2.rpc(a, "state")).result).toEqual({ version: "1.1.0", migrated: ["1.0.0->1.1.0"], tries: 2 });
    expect((await f1.rpc(a, "state")).result).toEqual({ version: "1.1.0", migrated: ["1.0.0->1.1.0"], tries: 2 });
  });

  test("a member's request for a version the LiveWorker reached since is dropped, not offered to the owner", async () => {
    const signer = await newSigner();
    const v1 = await makeApp({ signer, version: "1.0.0" });
    const v2 = await makeApp({ signer, version: "1.1.0" });
    const { a, key } = await owned(v1);
    const bob = await Frame.open(await Shell.as("bob"), v2, "1.1.0");
    await join(bob, a, key);
    expect((await bob.json(`${a}/`)).body).toMatchObject({ error: "upgrade-pending", canApprove: false });
    // The owner's own 1.1.0 upgrades it; the member's request for 1.1.0 is gone.
    const alice2 = await Frame.open(await Shell.as("alice"), v2, "1.1.0");
    expect((await alice2.rpc(a, "version")).result).toBe("1.1.0");
    expect((await alice2.json(`${a}/_info`)).body.pending ?? null).toBeNull();
    expect((await alice2.json(`${a}/_upgrade`, { method: "POST", body: JSON.stringify({ approve: true }) })).status).toBe(404);
    expect((await bob.rpc(a, "version")).result).toBe("1.1.0");
  });
});

test.describe("builds", () => {
  const WEB = () => `did:web:appos-test.example.com:apps:${uniq()}`;
  const docUrl = (did: string) => `https://appos-test.example.com/apps/${did.split(":").at(-1)}/did.json`;

  test("a feed-listed build upgrades a LiveWorker started by a 1.0.0, though its version reads 0.0.1", async () => {
    const signer = await newSigner();
    const did = WEB();
    const feed = `https://appos-test.example.com/feeds/${uniq()}/updates.json`;
    await mockRoute(docUrl(did), didDocument(did, [signer], feed), "application/did+json");
    const first = await makeApp({ signer, did, version: "1.0.0" });
    const b2 = await makeApp({ signer, did, version: "0.0.1", build: 2 });
    // The feed matches by build: the same version text with another build is not it.
    await mockRoute(feed, {
      versions: [
        { version: "0.0.1", build: 1, src: "nope.swbn" },
        { version: "0.0.1", build: 2, src: "app-0.0.1-2.swbn", hash: b2.hash },
      ],
    });
    const alice = await Frame.open(await Shell.as("alice"), first, "1.0.0");
    const a = await alice.liveWorker();
    await alice.json(`${a}/`);
    const key = (await alice.json(`${a}/_invite`)).body.key;
    const bob = await Frame.open(await Shell.as("bob"), b2, "0.0.1", 2);
    await join(bob, a, key);
    expect((await bob.rpc(a, "version")).result).toBe("0.0.1");
    const info = (await alice.json(`${a}/_info`)).body;
    expect(info.running).toMatchObject({ version: "0.0.1", build: 2, hash: b2.hash });
    // The older client still connects (older builds are served as they are) but can't move it back.
    expect((await alice.rpc(a, "version")).result).toBe("0.0.1");
  });

  test("a lower build with a higher version never upgrades a LiveWorker", async () => {
    const signer = await newSigner();
    const b5 = await makeApp({ signer, version: "0.0.5", build: 5 });
    const b4 = await makeApp({ signer, version: "9.0.0", build: 4 });
    const shell = await Shell.as(`build-${uniq()}`);
    const f5 = await Frame.open(shell, b5, "0.0.5", 5);
    const a = await f5.liveWorker();
    expect((await f5.rpc(a, "version")).result).toBe("0.0.5");
    expect((await (await Frame.open(shell, b4, "9.0.0", 4)).rpc(a, "version")).result).toBe("0.0.5");
    // A newer build with free-form version text does upgrade the owner's LiveWorker.
    const b6 = await makeApp({ signer, version: "0.0.6-dev", build: 6 });
    const f6 = await Frame.open(shell, b6, "0.0.6-dev", 6);
    expect((await f6.rpc(a, "version")).result).toBe("0.0.6-dev");
    expect((await f6.rpc(a, "upgraded")).result).toBe("0.0.5->0.0.6-dev");
  });
});

test("the probe backend source mentions identity (tamper test anchor)", () => {
  expect(PROBE_BACKEND("1")).toContain("this.env.appos.identity");
});

test.describe("the App Store", () => {
  const STORE = ["/apps/catalog.json", "/apps/riff/updates.json", "/apps/riff/riff.swbn", "/apps/%72iff/riff.swbn"];

  test("is closed signed out", async () => {
    for (const path of STORE) expect((await Shell.anonymous().fetch(path)).status, path).toBe(401);
  });

  test("is closed outside the assistant-ui organization", async () => {
    const bob = await Shell.as("bob");
    for (const path of STORE) expect((await bob.fetch(path)).status, path).toBe(403);
  });

  test("opens for members, privately", async () => {
    const alice = await Shell.as("alice");
    const catalog = await alice.fetch("/apps/catalog.json");
    expect(catalog.status).toBe(200);
    expect(catalog.headers.get("cache-control")).toContain("private");
    expect(catalog.headers.get("access-control-allow-origin")).toBeNull();
    const names = ((await catalog.json()) as { apps: { name: string }[] }).apps.map((a) => a.name);
    expect(names).toContain("Riff");
    const riff = await alice.fetch("/apps/riff/riff.swbn");
    expect(riff.status).toBe(200);
    expect(riff.headers.get("content-type")).toBe("application/webbundle");
  });

  test("leaves Docs public", async () => {
    expect((await Shell.anonymous().fetch("/apps/docs/updates.json")).status).toBe(200);
  });
});

test.describe("bundles by hash, by ranges (docs/host-contract.md)", () => {
  const SANDBOX = "https://abc.apps.auiusercontent.com";
  const read = (path: string, range?: string) => fetch(`${DASHBOARD}${path}`, { headers: { origin: SANDBOX, ...(range ? { range } : {}) } });
  const bytes = async (res: Response) => new Uint8Array(await res.arrayBuffer());
  const cors = (res: Response) => {
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("access-control-expose-headers")).toContain("Content-Range");
  };

  test("the cloud's answer a range at a time, to any origin, signed out", async () => {
    // Past one 1 MiB row of the cloud's store, so a range can span two.
    const big = new Uint8Array(1536 * 1024).map((_, i) => (i * 31 + (i >> 9)) & 0xff);
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", files: [{ path: "/big.bin", body: big }] });
    const up = await (await Shell.as(`range-${uniq()}`)).upload(app.did, app.swbn);
    expect(up.status).toBe(200);
    const path = `/api/cloud/bundles/${encodeURIComponent(app.did)}/${app.hash}`;
    const size = app.swbn.length;
    expect(size).toBeGreaterThan(1024 * 1024 + 4096);

    const whole = await read(path);
    expect(whole.status).toBe(200);
    cors(whole);
    expect(Buffer.from(await bytes(whole)).equals(Buffer.from(app.swbn))).toBe(true);

    const cases: [string, number, number][] = [
      ["bytes=0-1023", 0, 1024],
      // Across the first row's end.
      [`bytes=${1024 * 1024 - 100}-${1024 * 1024 + 99}`, 1024 * 1024 - 100, 1024 * 1024 + 100],
      [`bytes=${size - 10}-`, size - 10, size],
      ["bytes=-77", size - 77, size],
      // Past the end is cut to it.
      [`bytes=${size - 5}-${size + 1000}`, size - 5, size],
    ];
    for (const [range, start, end] of cases) {
      const res = await read(path, range);
      expect(res.status, range).toBe(206);
      cors(res);
      expect(res.headers.get("content-range"), range).toBe(`bytes ${start}-${end - 1}/${size}`);
      expect(res.headers.get("content-length"), range).toBe(String(end - start));
      expect(Buffer.from(await bytes(res)).equals(Buffer.from(app.swbn.subarray(start, end))), range).toBe(true);
    }

    const past = await read(path, `bytes=${size}-`);
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe(`bytes */${size}`);
    // Several ranges, or a malformed one: the whole bundle.
    for (const range of ["bytes=0-1,5-9", "bytes=x-y", "items=0-5"]) {
      const res = await read(path, range);
      expect(res.status, range).toBe(200);
      expect((await bytes(res)).length, range).toBe(size);
    }
    // An unknown hash is still a 404.
    expect((await read(`/api/cloud/bundles/${encodeURIComponent(app.did)}/${"0".repeat(128)}`, "bytes=0-9")).status).toBe(404);
  });

  test("the App Store's public bundles answer ranges to any origin; store-only ones stay private", async () => {
    const whole = await read("/apps/docs/docs.swbn");
    expect(whole.status).toBe(200);
    cors(whole);
    const all = await bytes(whole);
    const res = await read("/apps/docs/docs.swbn", "bytes=100-199");
    expect(res.status).toBe(206);
    cors(res);
    expect(res.headers.get("content-range")).toBe(`bytes 100-199/${all.length}`);
    expect(Buffer.from(await bytes(res)).equals(Buffer.from(all.subarray(100, 200)))).toBe(true);
    expect((await read("/apps/docs/docs.swbn", `bytes=${all.length}-`)).status).toBe(416);

    const alice = await Shell.as("alice");
    const riff = await alice.fetch("/apps/riff/riff.swbn", { headers: { range: "bytes=0-9" } });
    expect(riff.status).toBe(206);
    expect((await bytes(riff)).length).toBe(10);
    expect(riff.headers.get("access-control-allow-origin")).toBeNull();
    expect(riff.headers.get("cache-control")).toContain("private");
    expect((await read("/apps/riff/riff.swbn", "bytes=0-9")).status).toBe(401);
  });

  test("a store-only app's builds are public by hash; its folder and feed stay members-only", async () => {
    const alice = await Shell.as("alice");
    const feed = (await (await alice.fetch("/apps/riff/updates.json")).json()) as { versions: { build: number; src: string; hash: string }[] };
    const newest = feed.versions[0]!;
    const RIFF = "did:key:z6MkvtRyWNF8kyho8pikh4n4vaAnPxyFMHjymGKNYgdYjXFx";
    const path = `/api/cloud/bundles/${encodeURIComponent(RIFF)}/${newest.hash}`;
    // The feed lists every build by hash, where the app's sandbox reads it.
    expect(newest.src).toBe(path);
    expect(feed.versions.every((v) => v.src === `/api/cloud/bundles/${encodeURIComponent(RIFF)}/${v.hash}`)).toBe(true);
    const all = await bytes(await alice.fetch("/apps/riff/riff.swbn"));

    // Signed out, from another origin: the same bytes, by ranges.
    const whole = await read(path);
    expect(whole.status).toBe(200);
    cors(whole);
    expect(whole.headers.get("content-type")).toBe("application/webbundle");
    expect(Buffer.from(await bytes(whole)).equals(Buffer.from(all))).toBe(true);
    const res = await read(path, "bytes=100-199");
    expect(res.status).toBe(206);
    cors(res);
    expect(res.headers.get("content-range")).toBe(`bytes 100-199/${all.length}`);
    expect(Buffer.from(await bytes(res)).equals(Buffer.from(all.subarray(100, 200)))).toBe(true);
    expect((await read(path, `bytes=${all.length}-`)).status).toBe(416);

    // Knowing the app isn't enough: no hash, no bytes. The feed, the folder and the catalog stay members-only.
    expect((await read(`/api/cloud/bundles/${encodeURIComponent(RIFF)}/${"0".repeat(128)}`)).status).toBe(404);
    expect((await read("/apps/riff/updates.json")).status).toBe(401);
    expect((await read("/apps/riff/riff-0.0.6-6.swbn", "bytes=0-9")).status).toBe(401);
    expect((await read("/apps/catalog.json")).status).toBe(401);
  });
});

test.describe("an app server (appos.server, docs/nextjs.md)", () => {
  /** A route handler module as the Next.js adapter builds one: the AI SDK's stock gateway provider, env from the cloud. */
  async function serverModule() {
    const { build } = await import("../../packages/appos-client/node_modules/esbuild/lib/main.js");
    const contents = `
      import { streamText } from "ai";
      export default {
        async fetch(request, env) {
          globalThis.process = { env: { ...env } };
          const url = new URL(request.url);
          if (url.pathname === "/api/env") {
            return Response.json({ secret: env.MY_SECRET ?? null, user: request.headers.get("x-appos-user"), cookie: request.headers.get("cookie"), url: request.url });
          }
          const { prompt } = await request.json();
          return streamText({ model: "openai/gpt-5", prompt }).toTextStreamResponse();
        },
      };`;
    const out = await build({ stdin: { contents, resolveDir: "examples/next-hello", loader: "js" }, bundle: true, format: "esm", platform: "browser", write: false, logLevel: "silent" });
    return out.outputFiles[0].text;
  }

  test("runs the build the client runs, with its secrets, and its model calls go to appOS's AI gateway", async () => {
    const crypto = await import("node:crypto");
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
    const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
    const signer = await (await import("../../src/lib/swbn/integrity")).webCryptoSigner(
      await globalThis.crypto.subtle.importKey("jwk", privateKey.export({ format: "jwk" }), { name: "Ed25519" }, false, ["sign"]),
      new Uint8Array(raw),
    );
    const app = await makeApp({ signer, version: "1.0.0", server: { code: await serverModule(), routes: ["/api/chat", "/api/env"] } });
    const alice = await Shell.as("alice");
    const frame = await Frame.open(alice, app, "1.0.0");

    // Secrets: signed with the app's key; another key is refused.
    const upload = (key: typeof privateKey, pub: Buffer, secrets: Record<string, string>) => {
      const payload = Buffer.from(JSON.stringify({ type: "appos-secrets", did: app.did, iat: Date.now(), secrets }));
      return fetch(`${DASHBOARD}/api/cloud/secrets/${encodeURIComponent(app.did)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payload: payload.toString("base64url"), sig: crypto.sign(null, payload, key).toString("base64url"), key: pub.toString("base64url") }),
      });
    };
    const other = crypto.generateKeyPairSync("ed25519");
    expect((await upload(other.privateKey, Buffer.from(other.publicKey.export({ format: "jwk" }).x!, "base64url"), { MY_SECRET: "x" })).status).toBe(403);
    const set = await upload(privateKey, raw, { MY_SECRET: "s3cret" });
    expect(set.status, await set.clone().text()).toBe(200);

    const env = await frame.json("/server/api/env", { headers: { cookie: "a=b", "x-appos-user": "mallory" } });
    expect(env.status).toBe(200);
    expect(env.body).toMatchObject({ secret: "s3cret", user: "alice", cookie: null });
    expect(env.body.url).toBe(`https://${(await appOrigin(app.did)).replace(/^http:\/\//, "").split(".")[0]}.apps.auiusercontent.com/api/env`);

    // Her own key, and AI allowed for this app: the call goes out with it.
    await putJson(alice, "/api/cloud/ai/key", { key: ALICE_KEY });
    await putJson(alice, "/api/cloud/ai/apps", { [app.did]: { allowed: true, limit: 5 } });
    const chat = await frame.fetch("/server/api/chat", { method: "POST", body: JSON.stringify({ prompt: "Say hi" }) });
    expect(chat.status).toBe(200);
    expect(await chat.text()).toBe("fake reply to Say hi");
    const calls = (await (await fetch(`${MOCK}/__control/ai-calls`)).json()) as { model: string; text: string; key: string }[];
    // Other tests call the fake in parallel: find this one's call.
    expect(calls.filter((c) => c.text === "Say hi").at(-1)).toMatchObject({ model: "claude-haiku-5-5", key: ALICE_KEY });

    // An app without appos.server has none; an unknown build is unknown.
    const plain = await makeApp({ signer: await newSigner(), version: "1.0.0" });
    const pf = await Frame.open(await Shell.as("alice"), plain, "1.0.0");
    expect((await pf.fetch("/server/api/env")).status).toBe(404);
    expect((await frame.withBuild("1.0.0", "a".repeat(128)).fetch("/server/api/env")).status).toBe(409);
  });
});

const ALICE_KEY = "sk-ant-test-alice-0123456789abcdef";

async function putJson(shell: Shell, path: string, body: unknown, method = "PUT") {
  const res = await shell.fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res;
}

test.describe("each user's AI (cloud/ai-account.ts)", () => {
  /** An app server that answers one model call with generateText (so a refusal shows on the response) or streamed. */
  async function aiApp() {
    const { build } = await import("../../packages/appos-client/node_modules/esbuild/lib/main.js");
    const contents = `
      import { generateText, streamText } from "ai";
      export default {
        async fetch(request, env) {
          globalThis.process = { env: { ...env } };
          const url = new URL(request.url);
          if (url.pathname === "/api/stream") return streamText({ model: "anthropic/claude-opus-5-5", prompt: "go" }).toTextStreamResponse();
          try {
            const { text } = await generateText({ model: "anthropic/claude-opus-5-5", prompt: "go", maxRetries: 0 });
            return Response.json({ text });
          } catch (e) {
            return Response.json({ error: String(e.message) }, { status: 500, headers: { "x-appos-ai-refused": "forged" } });
          }
        },
      };`;
    const out = await build({ stdin: { contents, resolveDir: "examples/next-hello", loader: "js" }, bundle: true, format: "esm", platform: "browser", write: false, logLevel: "silent" });
    return makeApp({ signer: await newSigner(), version: "1.0.0", server: { code: out.outputFiles[0].text, routes: ["/api/go", "/api/stream"] } });
  }

  test("a user's key is saved encrypted and never comes back; their apps' calls use it, within each app's limit", async () => {
    const sub = `ai-${Date.now()}`;
    const user = await Shell.as(sub);
    expect((await Shell.anonymous().fetch("/api/cloud/ai")).status).toBe(401);
    expect(await (await user.fetch("/api/cloud/ai")).json()).toEqual({ key: { saved: false }, apps: {} });

    const app = await aiApp();
    const frame = await Frame.open(user, app, "1.0.0");
    const go = () => frame.json("/server/api/go");

    // Never asked: the app gets a clear error and the shell is told to ask.
    let r = await go();
    expect(r.status).toBe(500);
    expect(r.body.error).toContain("hasn't allowed AI");
    expect(r.headers.get("x-appos-ai-refused")).toBe("ask");

    // Allowed, but no key: "Add your AI key in appOS Settings."
    await putJson(user, "/api/cloud/ai/apps", { [app.did]: { allowed: true, limit: 0.01 } });
    r = await go();
    expect(r.body.error).toContain("Add your AI key in appOS Settings");
    expect(r.headers.get("x-appos-ai-refused")).toBe("no-key");

    // A bad key is refused; a good one is saved and shows only as its end.
    expect((await user.fetch("/api/cloud/ai/key", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "nope" }) })).status).toBe(400);
    const key = `sk-ant-test-${sub}-0123456789`;
    expect(await (await putJson(user, "/api/cloud/ai/key", { key })).json()).toEqual({ hint: `…${key.slice(-4)}` });
    const summary = await (await user.fetch("/api/cloud/ai")).text();
    expect(summary).not.toContain(key);
    expect(JSON.parse(summary).key).toEqual({ saved: true, hint: `…${key.slice(-4)}` });

    // Opus 5.5 at the fake's 5 in, 4 out: 100 micro-dollars a call. $0.01 is 100 calls; spend it all but one.
    r = await go();
    expect(r.status).toBe(200);
    expect(r.body.text).toBe("fake reply to go");
    expect(r.headers.get("x-appos-ai-refused")).toBeNull();
    const calls = (await (await fetch(`${MOCK}/__control/ai-calls`)).json()) as { key: string; text: string }[];
    expect(calls.some((c) => c.key === key && c.text === "go")).toBe(true);
    const spent = (await (await user.fetch("/api/cloud/ai")).json()).apps[app.did];
    expect(spent).toEqual({ policy: { allowed: true, limit: 0.01 }, spent: 100 });

    // Limits are whole cents. Over the limit: a clear error naming it; raised, it runs again.
    expect((await user.fetch("/api/cloud/ai/apps", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ [app.did]: { allowed: true, limit: 0.0001 } }) })).status).toBe(400);
    await putJson(user, "/api/cloud/ai/apps", { [app.did]: { allowed: true, limit: 0.01 } });
    for (let i = 0; i < 99; i++) expect((await go()).status).toBe(200);
    r = await go();
    expect(r.body.error).toContain("reached its AI spend limit for today ($0.01/day)");
    expect(r.headers.get("x-appos-ai-refused")).toBe("over-limit");

    // Streamed: the refusal comes after the headers; the shell asks once the body ends.
    const streamed = await frame.fetch("/server/api/stream");
    await streamed.text();
    const since = streamed.headers.get("x-appos-ai-since");
    expect(since).toMatch(/^\d+$/);
    const refused = await user.fetch(`/api/cloud/ai/refused?app=${encodeURIComponent(app.did)}&since=${since}`);
    expect(await refused.json()).toEqual({ refused: "over-limit" });

    await putJson(user, "/api/cloud/ai/apps", { [app.did]: { allowed: true, limit: null } });
    expect((await go()).status).toBe(200);

    // Turned off: refused. Another user has none of this.
    await putJson(user, "/api/cloud/ai/apps", { [app.did]: { allowed: false } });
    expect((await go()).body.error).toContain("turned off");
    expect(await (await (await Shell.as(`${sub}-b`)).fetch("/api/cloud/ai")).json()).toEqual({ key: { saved: false }, apps: {} });

    // Removed: the next call asks for a key again.
    await putJson(user, "/api/cloud/ai/apps", { [app.did]: { allowed: true, limit: 5 } });
    await putJson(user, "/api/cloud/ai/key", {}, "DELETE");
    expect((await go()).body.error).toContain("Add your AI key");
  });

  test("the shell's own calls go through the account, metered against the same limit", async () => {
    const sub = `ai-shell-${Date.now()}`;
    const user = await Shell.as(sub);
    const did = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
    const call = () =>
      user.fetch("/api/cloud/ai/call", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ app: did, model: "claude-opus-5-5", options: { prompt: [{ role: "user", content: [{ type: "text", text: "hey" }] }] } }),
      });
    let res = await call();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("ask");
    await putJson(user, "/api/cloud/ai/apps", { [did]: { allowed: true, limit: 1 } });
    res = await call();
    expect((await res.json()).error).toMatchObject({ code: "no-key", message: "Add your AI key in appOS Settings." });
    await putJson(user, "/api/cloud/ai/key", { key: `sk-ant-test-${sub}-0123456789` });
    res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const parts = (await res.text()).split("\n\n").filter(Boolean).map((l) => JSON.parse(l.slice(6)));
    expect(parts.find((p) => p.type === "text-delta")?.delta).toBe("fake reply to hey");
    expect(parts.at(-1).type).toBe("finish");
    expect((await (await user.fetch("/api/cloud/ai")).json()).apps[did].spent).toBe(100);
  });

  test("calls on the user's own key have no shared call caps, only the spend limit and 4,096 output tokens a call", async () => {
    test.setTimeout(120_000);
    const sub = `ai-nocap-${Date.now()}`;
    const user = await Shell.as(sub);
    const did = "did:key:z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH";
    await putJson(user, "/api/cloud/ai/apps", { [did]: { allowed: true, limit: null } });
    await putJson(user, "/api/cloud/ai/key", { key: `sk-ant-test-${sub}-0123456789` });
    const call = async (maxOutputTokens?: number) => {
      const res = await user.fetch("/api/cloud/ai/call", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ app: did, model: "claude-haiku-5-5", options: { prompt: [{ role: "user", content: [{ type: "text", text: sub }] }], maxOutputTokens } }),
      });
      await res.text();
      return res.status;
    };
    // The old backstop refused an app's 201st call of the day.
    for (let i = 0; i < 205; i += 5) expect(await Promise.all([1, 2, 3, 4, 5].map(() => call()))).toEqual([200, 200, 200, 200, 200]);
    expect(await call(100_000)).toBe(200);
    const calls = ((await (await fetch(`${MOCK}/__control/ai-calls`)).json()) as { text: string; max_tokens: number }[]).filter((c) => c.text === sub);
    expect(calls.length).toBe(206);
    expect(calls.at(-1)?.max_tokens).toBe(4096);
    expect((await (await user.fetch("/api/cloud/ai")).json()).apps[did].spent).toBe(206 * Math.ceil(5 * 0.1 + 4 * 0.5));
  });
});

test.describe("store-only feeds", () => {
  // Board's published builds (public/apps/board/did-web): its feed and bundles sit in a store-only folder.
  const BOARD = "did:web:assistant-ui.com:apps:board";
  const FEED_PATH = "/apps/board/did-web/updates.json";
  const BOARD_DOC = {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: BOARD,
    verificationMethod: [
      {
        id: `${BOARD}#key-1`,
        type: "Multikey",
        controller: BOARD,
        publicKeyMultibase: "z6Mkjmc2fjhYjtYfbBtVnqGbtcTAhAoofWNB8AbG9x5H5z3e",
      },
    ],
    authentication: [`${BOARD}#key-1`],
    assertionMethod: [`${BOARD}#key-1`],
    service: [{ id: `${BOARD}#updates`, type: "AppOSUpdates", serviceEndpoint: `https://appos.assistant-ui.workers.dev${FEED_PATH}` }],
  };

  test("the store-only folder still answers 401 to a signed-out request", async () => {
    expect((await fetch(`${DASHBOARD}${FEED_PATH}`)).status).toBe(401);
    expect((await fetch(`${DASHBOARD}/apps/board/did-web/board.swbn`)).status).toBe(401);
  });

  test("a build the store-only feed lists upgrades a cloud LiveWorker on a member's request, with no owner", async () => {
    const { readFileSync } = await import("node:fs");
    const dir = new URL("../../public/apps/board/did-web/", import.meta.url);
    const feed = JSON.parse(readFileSync(new URL("updates.json", dir), "utf8")) as {
      versions: { version: string; build: number; src: string; hash: string }[];
    };
    const [newest, previous] = feed.versions;
    await mockRoute("https://assistant-ui.com/apps/board/did.json", BOARD_DOC, "application/did+json");
    const old = { did: BOARD, swbn: new Uint8Array(readFileSync(new URL(previous!.src, dir))), hash: previous!.hash };
    const aliceShell = await Shell.as(`board-owner-${uniq()}`);
    const alice = await Frame.open(aliceShell, old, previous!.version, previous!.build);
    const a = await alice.liveWorker("Board");
    expect((await alice.json(`${a}/`)).body?.error).not.toBe("upgrade-pending"); // Her own previous build serves her.
    const key = (await alice.json(`${a}/_invite`)).body.key as string;
    // Bob's client runs the newest build, which he never uploads: the cloud reads the feed and the bundle itself.
    const bobShell = await Shell.as(`board-member-${uniq()}`);
    const bob = new Frame(await appOrigin(BOARD), await bobShell.appToken(BOARD), newest!.version, newest!.hash, newest!.build);
    expect((await join(bob, a, key)).body.joined).toBe(true);
    // Board answers its own 404 at "/": what matters is that the version gate let Bob through.
    expect(["upgrade-pending", "upgrade-denied", "bundle-unknown"]).not.toContain((await bob.json(`${a}/`)).body?.error);
    const info = (await alice.json(`${a}/_info`)).body;
    expect(info.running).toMatchObject({ version: newest!.version, build: newest!.build, hash: newest!.hash });
    expect(info.pending ?? null).toBeNull();
    // Nothing went out as a public request for the store-only folder, or for the build its feed lists by hash.
    const hits = await mockHits();
    expect(hits[`https://appos.assistant-ui.workers.dev${FEED_PATH}`]).toBeUndefined();
    expect(Object.keys(hits).filter((u) => u.includes("/api/cloud/bundles/"))).toEqual([]);
  });

  test("a feed-listed build signed by a key the LiveWorker doesn't trust still waits for the owner", async () => {
    const oldKey = await newSigner();
    const newKey = await newSigner();
    const did = `did:web:appos-test.example.com:apps:${uniq()}`;
    const doc = `https://appos-test.example.com/apps/${did.split(":").at(-1)}/did.json`;
    const feedUrl = `https://appos-test.example.com/feeds/${uniq()}/updates.json`;
    await mockRoute(doc, didDocument(did, [oldKey], feedUrl), "application/did+json");
    const v1 = await makeApp({ signer: oldKey, did, version: "1.0.0" });
    const alice = await Frame.open(await Shell.as("alice"), v1, "1.0.0");
    const a = await alice.liveWorker();
    await alice.json(`${a}/`);
    const key = (await alice.json(`${a}/_invite`)).body.key as string;
    // The document now lists a second key, which alone signs 1.1.0; the feed lists it.
    await mockRoute(doc, didDocument(did, [oldKey, newKey], feedUrl), "application/did+json");
    const v2 = await makeApp({ signer: newKey, did, version: "1.1.0" });
    await mockRoute(feedUrl, { versions: [{ version: "1.1.0", src: "v2.swbn", hash: v2.hash }] });
    const bob = await Frame.open(await Shell.as("bob"), v2, "1.1.0");
    await join(bob, a, key);
    expect((await bob.json(`${a}/`)).body.error).toBe("upgrade-pending");
    expect((await alice.rpc(a, "version")).result).toBe("1.0.0");
  });

  test("a feed-listed bundle without a valid signature is refused", async () => {
    const signer = await newSigner();
    const did = `did:web:appos-test.example.com:apps:${uniq()}`;
    const feedUrl = `https://appos-test.example.com/feeds/${uniq()}/updates.json`;
    await mockRoute(`https://appos-test.example.com/apps/${did.split(":").at(-1)}/did.json`, didDocument(did, [signer], feedUrl), "application/did+json");
    const v1 = await makeApp({ signer, did, version: "1.0.0" });
    const v2 = await makeApp({ signer, did, version: "1.1.0" });
    const { innerBundle } = await import("../../src/lib/swbn/integrity");
    const tampered = v2.swbn.slice();
    tampered[Buffer.from(tampered).indexOf("this.env.appos.identity")] ^= 1;
    // Unsigned (the inner .wbn alone), then signed with one byte changed after: the host fetches each and refuses it.
    for (const bytes of [innerBundle(v2.swbn), tampered]) {
      const src = `https://appos-test.example.com/b/${uniq()}.swbn`;
      await mockRoute(src, bytes, "application/octet-stream");
      await mockRoute(feedUrl, { versions: [{ version: "1.1.0", src }] });
      const alice = await Frame.open(await Shell.as("alice"), v1, "1.0.0");
      const a = await alice.liveWorker();
      await alice.json(`${a}/`);
      const key = (await alice.json(`${a}/_invite`)).body.key as string;
      // Bob runs 1.1.0 but never uploads it: only the feed's bundle could upgrade the LiveWorker.
      const bob = new Frame(await appOrigin(did), await (await Shell.as("bob")).appToken(did), "1.1.0", v2.hash);
      await join(bob, a, key);
      expect((await bob.json(`${a}/`)).status).toBe(409);
      expect((await mockHits())[src]).toBe(1);
      expect((await alice.rpc(a, "version")).result).toBe("1.0.0");
    }
  });
});

test.describe("App Store uploads", () => {
  // Lightbox: a catalog app no other cloud test uses, so its DID document can name a test key here.
  const DID = "did:web:appos.assistant-ui.workers.dev:apps:lightbox";
  const upload = (swbn: Uint8Array, did = DID) => fetch(`${DASHBOARD}/api/cloud/store/${encodeURIComponent(did)}`, { method: "POST", body: swbn as BodyInit });

  test("a signed build above the live one is listed first in the app's feed and served at its bundle path", async () => {
    const signer = await newSigner();
    await mockRoute("https://appos.assistant-ui.workers.dev/apps/lightbox/did.json", didDocument(DID, [signer]), "application/did+json");
    // Above the committed builds, and above what an earlier run left on the same storage.
    const build = Math.floor(Date.now() / 1000);
    const app = await makeApp({ signer, did: DID, version: `0.0.${build}`, build, name: "Lightbox" });
    const listed = { version: `0.0.${build}`, build, hash: app.hash };
    const up = await upload(app.swbn);
    expect(up.status).toBe(200);
    expect(await up.json()).toEqual(listed);
    // The same bundle again (a retry) answers the same.
    const again = await upload(app.swbn);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(listed);
    // A build that isn't newer, one signed with a key the DID doesn't list, an unsigned one and an app the catalog
    // doesn't list are refused.
    const older = await makeApp({ signer, did: DID, version: `0.0.${build - 1}`, build: build - 1 });
    const refused = await upload(older.swbn);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe("not-newer");
    const forged = await makeApp({ signer: await newSigner(), did: DID, version: `0.0.${build + 1}`, build: build + 1 });
    expect((await upload(forged.swbn)).status).toBe(400);
    const { innerBundle } = await import("../../src/lib/swbn/integrity");
    expect((await (await upload(innerBundle(forged.swbn))).json()).error).toBe("unsigned");
    const stranger = await makeApp({ signer, version: "1.0.0", build: 1 });
    expect((await upload(stranger.swbn, stranger.did)).status).toBe(404);

    const feed = (await (await fetch(`${DASHBOARD}/apps/lightbox/updates.json`)).json()) as { versions: { build: number; src: string; hash: string }[] };
    expect(feed.versions[0]).toEqual({ ...listed, src: `/api/cloud/bundles/${encodeURIComponent(DID)}/${app.hash}` });
    expect(feed.versions.map((v) => v.build)).toContain(4); // The committed builds stay listed.
    const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());
    expect((await bytes(await fetch(new URL(feed.versions[0]!.src, DASHBOARD)))).equals(app.swbn)).toBe(true);
    const bundle = await fetch(`${DASHBOARD}/apps/lightbox/lightbox.swbn`);
    expect(bundle.headers.get("content-type")).toBe("application/webbundle");
    expect((await bytes(bundle)).equals(app.swbn)).toBe(true);
    // By ranges too, to any origin: the shell's sandbox opens it from here without downloading it.
    const part = await fetch(`${DASHBOARD}/apps/lightbox/lightbox.swbn`, { headers: { range: "bytes=10-19", origin: "https://abc.apps.auiusercontent.com" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 10-19/${app.swbn.length}`);
    expect(part.headers.get("access-control-allow-origin")).toBe("*");
    expect((await bytes(part)).equals(app.swbn.subarray(10, 20))).toBe(true);
  });
});
