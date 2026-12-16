// apposd end to end, through appOS's own shell client: real signed bundles of real apps (Markdown, Draw) and a probe
// that tries what an app's code might, each file in its own box.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { parseLiveWorkerId } from "../src/kit.ts";
import { type Host, type Shell, type Signed, type SignedIn, call, newKey, rpc, signIn, signed, startHost, startShell } from "./helpers.ts";

let host: Host;
let shell: Shell;
let me: SignedIn;
let markdown: Signed;
let draw: Signed;
let probe: Signed;
let probeV2: Signed;

before(async () => {
  host = await startHost();
  shell = await startShell();
  me = await signIn(host, shell);
  markdown = await signed(await newKey(), "markdown", "Doc", 1);
  draw = await signed(await newKey(), "draw", "Board", 1);
  const probeKey = await newKey();
  probe = await signed(probeKey, "probe", "Probe", 1, { network: ["example.com"] });
  probeV2 = await signed(probeKey, "probe", "Probe", 2, { network: ["example.com"] });
});
after(async () => {
  await host?.close();
  await shell?.close();
});

test("a file of a real app runs in its box: the first create sends the build once", async () => {
  const { id } = await me.client.create(markdown.app, "Doc");
  assert.match(id, new RegExp(`^127\\.0\\.0\\.1:\\d+-Doc-[A-Za-z0-9_-]{22}$`));
  assert.ok(existsSync(join(host.dataDir, "builds", `${markdown.hash}.swbn`)), "the host kept the build it was sent");
  const t = performance.now();
  assert.deepEqual(await rpc(me, markdown.app, id, "write", "# Groceries\n\neggs"), { rev: 1 });
  const coldMs = performance.now() - t;
  assert.deepEqual(await rpc(me, markdown.app, id, "read"), { text: "# Groceries\n\neggs", rev: 1 });
  assert.equal(await rpc(me, markdown.app, id, "title"), "Groceries");
  const warm: number[] = [];
  for (let i = 0; i < 20; i++) {
    const s = performance.now();
    await rpc(me, markdown.app, id, "read");
    warm.push(performance.now() - s);
  }
  warm.sort((a, b) => a - b);
  console.log(`markdown: first call ${Math.round(coldMs)} ms (box start), warm median ${warm[10]!.toFixed(1)} ms, p95 ${warm[18]!.toFixed(1)} ms`);

  // A second file of the same app is a second box with storage of its own.
  const other = await me.client.create(markdown.app, "Doc");
  assert.deepEqual(await rpc(me, markdown.app, other.id, "read"), { text: "", rev: 0 });
  const listed = await me.client.list(markdown.app);
  assert.deepEqual(listed.map((e) => e.id).sort(), [id, other.id].sort());
  assert.ok(listed.every((e) => e.name === "Doc" && e.role === "owner"));
});

test("an app's files are its own: another app lists none and reaches none", async () => {
  const [doc] = await me.client.list(markdown.app);
  assert.ok(doc);
  assert.deepEqual(await me.client.list(draw.app), []);
  // Draw's shell asking for Markdown's file by its id: no such file, for Draw.
  await assert.rejects(rpc(me, draw.app, doc.id, "read"), { code: "no-actor", status: 404 });
});

test("Draw, a heavier real backend (Statewire), boots in its box and answers", async () => {
  const { id } = await me.client.create(draw.app, "Board");
  assert.deepEqual(await rpc(me, draw.app, id, "strokes", 0), { strokes: [] });
});

test("the platform reaches the box: who's calling, the owner, blobs the host keeps, the sealing key", async () => {
  const { id } = await me.client.create(probe.app, "Probe");
  const who = (await rpc(me, probe.app, id, "whoami")) as { identity: unknown; envKeys: string[]; processEnv: string[] };
  assert.deepEqual(who.identity, { app: probe.did, user: "u_owner", roles: ["owner"] });
  assert.deepEqual(who.envKeys, ["appos"]);
  assert.deepEqual(who.processEnv, [], "the box's process.env holds none of the host's");
  assert.deepEqual(await rpc(me, probe.app, id, "people"), [{ id: "u_owner", role: "owner", name: "Kinfe" }]);
  assert.deepEqual(await rpc(me, probe.app, id, "keep", "eggs, milk"), { size: 10, text: "eggs, milk", list: ["note.txt"] });
  assert.equal(await rpc(me, probe.app, id, "sealed"), 43);
  // The blob lives in the host's folder for the file, not the box's.
  assert.ok(readdirSync(join(host.dataDir, "host", id.split("-").slice(1).join("-"), "blobs")).length > 0);
});

test("the file's fetch() gets the host's claims, never the shell's token or proof; its x-appos-* headers don't get out", async () => {
  const [file] = await me.client.list(probe.app);
  assert.ok(file);
  const res = await call(me, probe.app, file.id, "/notes/a%20b?x=1", {
    method: "POST",
    body: "hello",
    headers: { "x-appos-user": "someone-else", "x-app": "mine" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-appos-role"), null, "an app can't speak for the platform");
  assert.equal(res.headers.get("x-mine"), "kept");
  const seen = (await res.json()) as { path: string; search: string; body: string; headers: Record<string, string> };
  assert.equal(seen.path, "/notes/a%20b");
  assert.equal(seen.search, "?x=1");
  assert.equal(seen.body, "hello");
  assert.equal(seen.headers["x-appos-user"], "u_owner");
  assert.equal(seen.headers["x-appos-roles"], "owner");
  assert.equal(seen.headers["x-app"], "mine");
  for (const k of ["authorization", "dpop", "x-appos-client-hash", "x-appos-app"]) assert.equal(seen.headers[k], undefined, `${k} stays with the host`);
});

test("the network: https to the app's listed hosts only", async () => {
  const [file] = await me.client.list(probe.app);
  assert.ok(file);
  const listed = (await rpc(me, probe.app, file.id, "net", "https://example.com/")) as { ok?: { status: number; start: string } };
  assert.equal(listed.ok?.status, 200, "example.com is listed (this test needs the internet)");
  const refused = async (url: string, why: RegExp) => {
    const r = (await rpc(me, probe.app, file.id, "net", url)) as { ok?: { status: number; start: string } };
    assert.equal(r.ok?.status, 403, url);
    assert.match(r.ok!.start, why);
  };
  await refused("https://www.iana.org/", /not in this app's appos\.network/);
  await refused("http://127.0.0.1:22/", /https on port 443 only/);
  await refused("https://127.0.0.1/", /not in this app's appos\.network/);
  await refused(`${host.origin}/appos-host/v1/files`, /https on port 443 only/);
});

test("the walls: another file's box, the host's folder for this file, the host's records, a socket", async () => {
  const [file] = await me.client.list(probe.app);
  const [doc] = await me.client.list(markdown.app);
  assert.ok(file && doc);
  const own = file.id.split("-").slice(1).join("-");
  const docId = doc.id.split("-").slice(1).join("-");
  const out = await rpc(me, probe.app, file.id, "escape", {
    otherFile: join(host.dataDir, "boxes", docId, "liveworker.sqlite"),
    sealKey: join(host.dataDir, "host", own, "seal-key"),
    hostIndex: join(host.dataDir, "host", own, "host.sqlite"),
    records: join(host.dataDir, "apposd.sqlite"),
    build: join(host.dataDir, "builds", `${probe.hash}.js`),
  });
  // Seatbelt refuses with EPERM. On Linux the rest of the disk isn't in the box at all, and its only network is a
  // loopback of its own.
  const linux = process.platform === "linux";
  const outside = { error: linux ? "ENOENT" : "EPERM" };
  assert.deepEqual(out, {
    otherFile: outside,
    sealKey: outside,
    hostIndex: outside,
    records: outside,
    build: outside,
    socket: { error: linux ? "ENETUNREACH" : "EPERM" },
    ownFile: { ok: "x" },
  });
});

test("a box that dies starts again at the next call, on its own folder", async () => {
  const [file] = await me.client.list(probe.app);
  assert.ok(file);
  const before = (await rpc(me, probe.app, file.id, "count")) as number;
  const boot = await rpc(me, probe.app, file.id, "boot");
  await assert.rejects(rpc(me, probe.app, file.id, "crash"), { code: "box-exited", status: 503 });
  assert.equal(await rpc(me, probe.app, file.id, "count"), before + 1);
  assert.notEqual(await rpc(me, probe.app, file.id, "boot"), boot);
});

test("a newer build moves the file and runs onUpgrade once; an older shell is served by the newer build", async () => {
  const { id } = await me.client.create(probe.app, "Probe");
  assert.equal(await rpc(me, probe.app, id, "count"), 1);
  assert.deepEqual(await rpc(me, probe.app, id, "upgrades"), []);
  // The shell runs 1.0.2 now: the host asks for it once (409 bundle-unknown), then the file moves to it.
  assert.equal(await rpc(me, probeV2.app, id, "count"), 2);
  assert.deepEqual(await rpc(me, probeV2.app, id, "upgrades"), [["1.0.1", "1.0.2"]]);
  const info = (await (await call(me, probeV2.app, id, "/_info")).json()) as {
    running: { version: string; build: number; hash: string };
    id: string;
    isOwner: boolean;
    roles: string[];
  };
  assert.deepEqual(info.running, { version: "1.0.2", build: 2, hash: probeV2.hash });
  assert.equal(info.id, id);
  assert.equal(info.isOwner, true);
  // A shell still on 1.0.1 is served by 1.0.2; nothing runs onUpgrade again.
  assert.equal(await rpc(me, probe.app, id, "count"), 3);
  assert.deepEqual(await rpc(me, probe.app, id, "upgrades"), [["1.0.1", "1.0.2"]]);
});

test("GET /files lists every app's files, with where to get each app", async () => {
  const files = await me.client.files();
  const dids = new Set(files.map((f) => f.app.did));
  assert.ok(dids.has(markdown.did) && dids.has(draw.did) && dids.has(probe.did));
  const doc = files.find((f) => f.app.did === markdown.did)!;
  assert.ok(doc.app.bundle);
  const res = await fetch(doc.app.bundle);
  assert.equal(res.status, 200);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), markdown.bytes);
});

test("error reports from an app's pages are kept", async () => {
  await me.client.errorReports(markdown.app, [{ code: "render", message: "x is undefined", route: "/doc", count: 2 }]);
  assert.deepEqual(
    host.host.store.reports(markdown.did).map((r) => ({ code: r.code, message: r.message, route: r.route, count: r.count })),
    [{ code: "render", message: "x is undefined", route: "/doc", count: 2 }],
  );
});

test("apposd restarts with every file, build and sign-in kept", async () => {
  const [doc] = await me.client.list(markdown.app);
  assert.ok(doc);
  await host.stop();
  await host.restart();
  assert.deepEqual(await rpc(me, markdown.app, doc.id, "read"), { text: "# Groceries\n\neggs", rev: 1 });
  const [file] = await me.client.list(probe.app);
  assert.ok(file);
  assert.deepEqual(await rpc(me, probe.app, file.id, "listed"), ["note.txt"]);
});

test("delete removes the file, its box's folder and the host's folder for it", async () => {
  const { id } = await me.client.create(markdown.app, "Doc");
  await rpc(me, markdown.app, id, "write", "gone soon");
  const key = parseLiveWorkerId(id)!;
  const local = `${key.name}-${key.key}`;
  assert.ok(existsSync(join(host.dataDir, "boxes", local)));
  const res = await call(me, markdown.app, id, "/_delete", { method: "POST" });
  assert.equal(res.status, 200);
  assert.ok(!existsSync(join(host.dataDir, "boxes", local)));
  assert.ok(!existsSync(join(host.dataDir, "host", local)));
  assert.ok(!(await me.client.list(markdown.app)).some((e) => e.id === id));
  await assert.rejects(rpc(me, markdown.app, id, "read"), { code: "no-actor" });
});

test("calls this host doesn't have say so", async () => {
  const [doc] = await me.client.list(markdown.app);
  assert.ok(doc);
  for (const [path, code] of [
    ["/_members", "not-on-host"],
    ["/_rpc/x", "not-found"],
    ["/mcp", "no-mcp"],
  ] as const) {
    const res = await call(me, markdown.app, doc.id, path);
    assert.equal(((await res.json()) as { error: string }).error, code, path);
  }
  assert.deepEqual(await me.client.logins(), []);
});
