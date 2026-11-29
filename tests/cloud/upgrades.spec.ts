// A cloud LiveWorker follows its feed by itself (docs/backend.md, "Versions"): the app's store reads the feeds its
// running builds trust (every 2 s here, APPOS_TEST_FEED_POLL_MS; a minute in production) and asks each LiveWorker to
// check; any request that finds a LiveWorker behind (a CLI's too) moves it first. Same rules as a page's newer build:
// the keys must follow from the running build's, the build must be higher, and only a feed the running build
// trusts counts. `_info` reads never check, so a test that only reads `_info` sees the poll alone.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { MOCK, didDocument, makeApp, newSigner } from "./apps";
import type { Signer } from "../../src/lib/swbn/integrity";
import { Cli, Frame, Shell, mockHits, mockRoute } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const WEB = () => `did:web:appos-test.example.com:apps:${uniq()}`;
const docUrl = (did: string) => `https://appos-test.example.com/apps/${did.split(":").at(-1)}/did.json`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A build of `did`, published at a src the mock serves (the feed's bundles are never uploaded by a client). */
async function published(signer: Signer, did: string, build: number, appos?: Record<string, unknown>) {
  const app = await makeApp({ signer, did, version: `0.0.${build}`, build, appos });
  const src = `https://appos-test.example.com/b/${uniq()}-${build}.swbn`;
  await mockRoute(src, app.swbn, "application/octet-stream");
  return { ...app, build, src, entry: { version: `0.0.${build}`, build, src } };
}

/** An app with a DID document naming `feed`, an owner's LiveWorker started on build `start`, and the owner's CLI. */
async function setup(start = 1, keys?: Signer[], appos?: Record<string, unknown>) {
  const signer = keys?.[0] ?? (await newSigner());
  const did = WEB();
  const feed = `https://appos-test.example.com/feeds/${uniq()}/updates.json`;
  await mockRoute(docUrl(did), didDocument(did, keys ?? [signer], feed), "application/did+json");
  const first = await makeApp({ signer, did, version: `0.0.${start}`, build: start, appos });
  const sub = `owner-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, first, `0.0.${start}`, start);
  const a = await owner.liveWorker();
  await owner.json(`${a}/`); // The owner's build starts it.
  const cli = await Cli.as(sub, did);
  const running = async () => (await owner.json(`${a}/_info`)).body.running as { version: string; build: number; hash: string };
  const cliVersion = async () => (await cli.json(`${a}/_rpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method: "version" }) })).body;
  return { signer, did, feed, shell, owner, a, cli, running, cliVersion };
}

async function feedAnswers(url: string, status: number) {
  await fetch(`${MOCK}/__control/route`, {
    method: "POST",
    body: JSON.stringify({ url, status, contentType: "text/plain", body: Buffer.from("down").toString("base64") }),
  });
}

test.describe("cloud LiveWorkers follow their feed", () => {
  test("a LiveWorker nobody opens takes the newest build its feed lists, by itself", async () => {
    const s = await setup(1);
    await mockRoute(s.feed, { versions: [] });
    // One request (a CLI's) after the start: the store learns the feed the running build trusts.
    expect((await s.cliVersion()).result).toBe("0.0.1");
    const [b2, b3] = [await published(s.signer, s.did, 2), await published(s.signer, s.did, 3)];
    // Published: the feed now lists two newer builds. Nobody sends the LiveWorker anything; only `_info` is read.
    await mockRoute(s.feed, { versions: [b3.entry, b2.entry] });
    await expect.poll(async () => (await s.running()).build, { timeout: 20_000 }).toBe(3);
    expect((await s.running()).hash).toBe(b3.hash);
    expect((await s.owner.rpc(s.a, "upgraded")).result).toBe("0.0.1->0.0.3");
    expect((await mockHits())[b2.src]).toBeUndefined(); // Straight to the newest.
  });

  test("a CLI request that finds the LiveWorker behind moves it first and is served by the new build", async () => {
    const s = await setup(1);
    const b2 = await published(s.signer, s.did, 2);
    await mockRoute(s.feed, { versions: [b2.entry] });
    expect((await s.cliVersion()).result).toBe("0.0.2");
    expect((await s.running()).build).toBe(2);
    // The owner's page still on build 1 keeps working against build 2 (an older page is never refused here).
    expect((await s.owner.rpc(s.a, "version")).result).toBe("0.0.2");
  });

  test("the first call the new build serves ends the streams the old build answered; a client that reconnects reaches the new one", async () => {
    const s = await setup(1);
    await mockRoute(s.feed, { versions: [] });
    expect((await s.cliVersion()).result).toBe("0.0.1");
    const held = (await s.cli.fetch(`${s.a}/events`)).body!.getReader();
    expect(new TextDecoder().decode((await held.read()).value)).toContain("data: 0");
    let ended = false;
    const end = (async () => {
      for (;;) if ((await held.read().catch(() => ({ done: true }))).done) return (ended = true);
    })();
    // The store's poll moves it, as in production (Harvest's file, build 7): the old build runs until the next call.
    const b2 = await published(s.signer, s.did, 2);
    await mockRoute(s.feed, { versions: [b2.entry] });
    await expect.poll(async () => (await s.running()).build, { timeout: 20_000 }).toBe(2);
    expect(ended).toBe(false);
    expect((await s.cliVersion()).result).toBe("0.0.2");
    expect(await Promise.race([end, sleep(10_000).then(() => false)])).toBe(true);
    const again = (await s.cli.fetch(`${s.a}/events`)).body!.getReader();
    expect(new TextDecoder().decode((await again.read()).value)).toContain("data: 0");
    await again.cancel();
  });

  test("the upgrade ends an open-web stream the old build answered too, cleanly", async () => {
    const appos = { openWeb: true };
    const s = await setup(1, undefined, appos);
    await mockRoute(s.feed, { versions: [] });
    expect((await s.cliVersion()).result).toBe("0.0.1");
    // The handle is claimed on the first listing, as Home does; the owner opens the file to the web.
    expect((await s.shell.fetch("/api/cloud/actors")).status).toBe(200);
    const opened = await s.owner.json(`${s.a}/_openweb`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ open: true }) });
    expect(opened.status).toBe(200);
    // From the open web: no sign-in, at the file's address.
    const res = await fetch(`${opened.body.openWeb.url as string}/info/refs?events`);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const held = res.body!.getReader();
    expect(new TextDecoder().decode((await held.read()).value)).toContain("data: 0");
    // A stream the supervisor tracks ends cleanly when it is cut; one it doesn't fails with its facet instead.
    const end = (async () => {
      for (;;) if ((await held.read()).done) return true;
    })();
    const b2 = await published(s.signer, s.did, 2, appos);
    await mockRoute(s.feed, { versions: [b2.entry] });
    await expect.poll(async () => (await s.running()).build, { timeout: 20_000 }).toBe(2);
    expect((await s.cliVersion()).result).toBe("0.0.2");
    expect(await Promise.race([end, sleep(10_000).then(() => false)])).toBe(true);
  });

  test("a newer build from another signer is ignored; the newest one the LiveWorker's keys sign is taken", async () => {
    const oldKey = await newSigner();
    const newKey = await newSigner();
    // The DID document lists both keys; build 3 is signed by the new key alone, which the LiveWorker never trusted.
    const s = await setup(1, [oldKey, newKey]);
    const b2 = await published(oldKey, s.did, 2);
    const b3 = await published(newKey, s.did, 3);
    await mockRoute(s.feed, { versions: [b3.entry, b2.entry] });
    expect((await s.cliVersion()).result).toBe("0.0.2");
    await sleep(5_000); // Two polls.
    expect((await s.running()).build).toBe(2);
    expect((await s.owner.json(`${s.a}/_info`)).body.pending ?? null).toBeNull();
  });

  test("never a downgrade: a LiveWorker above everything its feed lists stays", async () => {
    const s = await setup(3);
    const [b1, b2] = [await published(s.signer, s.did, 1), await published(s.signer, s.did, 2)];
    await mockRoute(s.feed, { versions: [b2.entry, b1.entry] });
    expect((await s.cliVersion()).result).toBe("0.0.3");
    await sleep(5_000);
    expect((await s.running()).build).toBe(3);
    expect((await s.cliVersion()).result).toBe("0.0.3");
    const hits = await mockHits();
    expect(hits[b1.src] ?? 0).toBe(0);
    expect(hits[b2.src] ?? 0).toBe(0);
  });

  test("a feed that can't be read changes nothing and is read again", async () => {
    const s = await setup(1);
    await feedAnswers(s.feed, 500);
    expect((await s.cliVersion()).result).toBe("0.0.1"); // Served by the running build.
    await expect.poll(async () => (await mockHits())[s.feed] ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    expect((await s.running()).build).toBe(1);
    const b2 = await published(s.signer, s.did, 2);
    await mockRoute(s.feed, { versions: [b2.entry] });
    await expect.poll(async () => (await s.running()).build, { timeout: 20_000 }).toBe(2);
  });

  test("an upgrade that fails leaves the LiveWorker on its running build, and readable", async () => {
    const s = await setup(1);
    // Build 3's bundle with one byte changed after signing (refused, and skipped for the next one down); build 2's bundle isn't there.
    const b3 = await published(s.signer, s.did, 3);
    const tampered = b3.swbn.slice();
    tampered[Buffer.from(tampered).indexOf("0.0.3")] ^= 1;
    await mockRoute(b3.src, tampered, "application/octet-stream");
    const missing = { version: "0.0.2", build: 2, src: `https://appos-test.example.com/b/${uniq()}-gone.swbn` };
    await mockRoute(s.feed, { versions: [b3.entry, missing] });
    expect((await s.cliVersion()).result).toBe("0.0.1");
    await sleep(5_000);
    expect((await s.running()).build).toBe(1);
    expect((await s.owner.rpc(s.a, "version")).result).toBe("0.0.1");
    expect((await s.cli.fetch(`${s.a}/`, { method: "POST", body: "still writable" })).status).toBe(200);
    expect((await s.cliVersion()).result).toBe("0.0.1");
    expect((await s.owner.json(`${s.a}/_info`)).body.pending ?? null).toBeNull();
    const hits = await mockHits();
    expect(hits[b3.src]).toBeGreaterThanOrEqual(1);
    expect(hits[missing.src]).toBeGreaterThanOrEqual(1);
    // A good build, once published, still gets through.
    const b4 = await published(s.signer, s.did, 4);
    await mockRoute(s.feed, { versions: [b4.entry, b3.entry, missing] });
    await expect.poll(async () => (await s.running()).build, { timeout: 20_000 }).toBe(4);
  });

  test("a full store prunes builds nothing runs, and the LiveWorker still follows its feed", async () => {
    test.setTimeout(180_000);
    const s = await setup(1);
    await mockRoute(s.feed, { versions: [] });
    expect((await s.cliVersion()).result).toBe("0.0.1");
    // Builds 2..50 uploaded: the store holds 50, its most (build 1 runs).
    const shell = await Shell.as(`uploader-${uniq()}`);
    const builds: { hash: string }[] = [];
    for (let b = 2; b <= 50; b++) {
      const app = await makeApp({ signer: s.signer, did: s.did, version: `0.0.${b}`, build: b });
      expect((await shell.upload(s.did, app.swbn)).status).toBe(200);
      builds[b] = app;
    }
    const b51 = await published(s.signer, s.did, 51);
    await mockRoute(s.feed, { versions: [b51.entry] });
    await expect.poll(async () => (await s.running()).build, { timeout: 20_000 }).toBe(51);
    const kept = async (hash: string) => (await shell.fetch(`/api/cloud/bundles/${encodeURIComponent(s.did)}/${hash}/info`)).status;
    // Down to 40: builds 2..11 went; build 1 stayed (it ran when the store pruned), and so did the newest ten.
    expect(await kept(builds[2]!.hash)).toBe(404);
    expect(await kept(builds[11]!.hash)).toBe(404);
    expect(await kept(builds[12]!.hash)).toBe(200);
    expect(await kept(builds[50]!.hash)).toBe(200);
    expect(await kept(b51.hash)).toBe(200);
  });

  test("the same build stored by several requests at once, while the store prunes, is stored once and none is refused", async () => {
    // LiveWorkers reading one feed store its new build at once (the store asks them 8 at a time); the prune's questions
    // to each LiveWorker let the others in between the "stored already?" check and the insert. One prune makes the
    // room: the others find the build stored, or the room made, and prune nothing more (Nov 26: three of them were
    // refused as "at most 50", and one pruned a build for nothing).
    test.setTimeout(180_000);
    const s = await setup(1);
    // More LiveWorkers make the prune ask more of them, as a busy app's store does: a wider window for the others.
    for (let i = 0; i < 23; i++) await s.owner.liveWorker();
    const shell = await Shell.as(`uploader-${uniq()}`);
    const builds: { hash: string }[] = [];
    for (let b = 2; b <= 50; b++) {
      const app = await makeApp({ signer: s.signer, did: s.did, version: `0.0.${b}`, build: b });
      expect((await shell.upload(s.did, app.swbn)).status).toBe(200);
      builds[b] = app;
    }
    const b51 = await makeApp({ signer: s.signer, did: s.did, version: "0.0.51", build: 51 });
    const all = await Promise.all(Array.from({ length: 8 }, () => shell.upload(s.did, b51.swbn)));
    expect(all.map((r) => r.status)).toEqual(Array(8).fill(200));
    const kept = async (hash: string) => (await shell.fetch(`/api/cloud/bundles/${encodeURIComponent(s.did)}/${hash}/info`)).status;
    expect(await kept(builds[11]!.hash)).toBe(404);
    expect(await kept(builds[12]!.hash)).toBe(200);
  });

  test("a cloud Board on the previous published build takes the newest on a CLI request", async () => {
    // The real Board bundles and their store-only feed (public/apps/board/did-web), as in api.spec.ts.
    const BOARD = "did:web:assistant-ui.com:apps:board";
    const FEED = "https://appos.assistant-ui.workers.dev/apps/board/did-web/updates.json";
    await mockRoute(
      "https://assistant-ui.com/apps/board/did.json",
      {
        "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
        id: BOARD,
        verificationMethod: [{ id: `${BOARD}#key-1`, type: "Multikey", controller: BOARD, publicKeyMultibase: "z6Mkjmc2fjhYjtYfbBtVnqGbtcTAhAoofWNB8AbG9x5H5z3e" }],
        authentication: [`${BOARD}#key-1`],
        assertionMethod: [`${BOARD}#key-1`],
        service: [{ id: `${BOARD}#updates`, type: "AppOSUpdates", serviceEndpoint: FEED }],
      },
      "application/did+json",
    );
    const dir = new URL("../../public/apps/board/did-web/", import.meta.url);
    const feed = JSON.parse(readFileSync(new URL("updates.json", dir), "utf8")) as { versions: { version: string; build: number; src: string; hash: string }[] };
    const [newest, previous] = feed.versions;
    const sub = `board-owner-${uniq()}`;
    const old = { did: BOARD, swbn: new Uint8Array(readFileSync(new URL(previous!.src, dir))), hash: previous!.hash };
    const owner = await Frame.open(await Shell.as(sub), old, previous!.version, previous!.build);
    const a = await owner.liveWorker("Board");
    await owner.json(`${a}/`);
    expect((await owner.json(`${a}/_info`)).body.running.build).toBe(previous!.build);
    const cli = await Cli.as(sub, BOARD);
    const info = await cli.json(`${a}/api/board/info`);
    expect(info.status).toBe(200);
    expect(info.body.build).toBe(newest!.build);
    expect((await owner.json(`${a}/_info`)).body.running).toMatchObject({ build: newest!.build, hash: newest!.hash });
  });
});
