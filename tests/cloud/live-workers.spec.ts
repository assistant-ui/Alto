// LiveWorkers in the cloud, through the real stack under wrangler dev
// (01-spec/08-live-workers.md): an app declared with appos.actors creates an
// LiveWorker, opens it, and its class reads platform-issued claims.
import { expect, test } from "@playwright/test";
import { SANDBOX_PORT, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);

test("create a LiveWorker in the cloud, open it, and read claims; grants and invites set roles", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const [a, b, c, d] = [`alice-${uniq()}`, `bob-${uniq()}`, `carol-${uniq()}`, `dave-${uniq()}`];
  const alice = await Frame.open(await Shell.as(a), app, "1.0.0");
  const bob = await Frame.open(await Shell.as(b), app, "1.0.0");
  const carol = await Frame.open(await Shell.as(c), app, "1.0.0");
  const dave = await Frame.open(await Shell.as(d), app, "1.0.0");

  // Create: the cloud names it; the creator owns it.
  const made = await alice.json("/actors/Probe", { method: "POST", body: "{}" });
  expect(made.status).toBe(201);
  const id = made.body.id as string;
  expect(id).toMatch(/^cloud-Probe-[A-Za-z0-9_-]{22}$/);
  expect(made.body.role).toBe("owner");
  expect((await alice.json("/actors/Nope", { method: "POST" })).body.error).toBe("no-class");

  // Open: RPC and fetch both carry { app, user, roles }.
  const base = `/actor/${id}`;
  expect((await alice.rpc(base, "identity")).result).toEqual({ app: app.did, user: a, roles: ["owner"] });
  expect((await alice.json(`${base}/claims`)).body).toEqual({ app: app.did, user: a, roles: ["owner"] });
  expect((await alice.json(`${base}/_info`)).body).toMatchObject({ id, isOwner: true, roles: ["owner"] });

  // Nobody else gets in until the owner grants a role.
  expect((await bob.rpc(base, "identity")).error).toBe("not-member");
  expect((await bob.json(`${base}/_members`, { method: "POST", body: JSON.stringify({ user: c, role: "editor" }) })).status).toBe(403);
  const granted = await alice.json(`${base}/_members`, { method: "POST", body: JSON.stringify({ user: b, role: "viewer" }) });
  expect(granted.body).toEqual({ owner: a, members: [b], roles: { [b]: "viewer" }, rev: 1, via: { [b]: "direct" } });
  expect((await bob.rpc(base, "identity")).result).toEqual({ app: app.did, user: b, roles: ["viewer"] });
  expect((await bob.json(`${base}/claims`)).body.roles).toEqual(["viewer"]);
  expect((await alice.json(`${base}/_members`, { method: "POST", body: JSON.stringify({ user: b, role: "owner" }) })).body.error).toBe("bad-role");

  // Invites name their role; viewers can't hand out editor links; only the owner makes one, a member gets the one there is.
  expect((await bob.json(`${base}/_invite?role=editor`)).status).toBe(403);
  expect((await bob.json(`${base}/_invite?role=viewer`)).status).toBe(403);
  const editorKey = (await alice.json(`${base}/_invite?role=editor`)).body.key as string;
  const viewerKey = (await alice.json(`${base}/_invite?role=viewer`)).body.key as string;
  expect((await bob.json(`${base}/_invite?role=viewer`)).body.key).toBe(viewerKey);
  expect(viewerKey).not.toBe(editorKey);
  expect((await carol.json(`${base}/_join`, { method: "POST", body: JSON.stringify({ key: viewerKey }) })).body).toEqual({ joined: true, role: "viewer" });
  expect((await dave.json(`${base}/_join`, { method: "POST", body: JSON.stringify({ key: editorKey }) })).body).toEqual({ joined: true, role: "editor" });
  expect((await dave.rpc<{ roles: string[] }>(base, "identity")).result?.roles).toEqual(["editor"]);

  // list(): every LiveWorker the user owns or holds a role in, with its size once its runner measured it (the Files app
  // shows it) and when it last changed (appos.files.list()).
  const size = expect.any(Number);
  const updated = expect.any(Number);
  // shared: someone besides its owner is in it.
  expect((await alice.json("/actors")).body.actors).toEqual([{ id, name: "Probe", role: "owner", size, shared: true, updated }]);
  expect((await bob.json("/actors")).body.actors).toEqual([{ id, name: "Probe", role: "viewer", size, shared: true, updated }]);
  expect((await dave.json("/actors")).body.actors).toEqual([{ id, name: "Probe", role: "editor", size, shared: true, updated }]);

  // Revoke.
  await alice.json(`${base}/_members`, { method: "DELETE", body: JSON.stringify({ user: b }) });
  expect((await bob.rpc(base, "identity")).error).toBe("not-member");
  expect((await bob.json("/actors")).body.actors).toEqual([]);

  // Only cloud ids reach the cloud.
  expect((await alice.json(`/actor/home.example.com-Probe-x/_info`)).status).toBe(404);
});

test("?home: the user's home file of the app, made once and the same one after; list() marks it", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const [a, b] = [`alice-${uniq()}`, `bob-${uniq()}`];
  const alice = await Frame.open(await Shell.as(a), app, "1.0.0");
  const bob = await Frame.open(await Shell.as(b), app, "1.0.0");
  const other = await alice.json("/actors/Probe", { method: "POST" });
  const first = await alice.json("/actors/Probe?home", { method: "POST" });
  expect(first.status).toBe(201);
  expect(first.body).toMatchObject({ name: "Probe", role: "owner", home: true });
  const again = await alice.json("/actors/Probe?home", { method: "POST" });
  expect(again.status).toBe(200);
  expect(again.body.id).toBe(first.body.id);
  const list = (await alice.json("/actors")).body.actors as { id: string; home?: boolean }[];
  expect(list.filter((x) => x.home).map((x) => x.id)).toEqual([first.body.id]);
  expect(list.find((x) => x.id === other.body.id)?.home).toBeUndefined();
  // Each user has their own.
  const theirs = await bob.json("/actors/Probe?home", { method: "POST" });
  expect(theirs.status).toBe(201);
  expect(theirs.body.id).not.toBe(first.body.id);
});

test("Delete: the owner moves a LiveWorker to Trash, restores it, or deletes it now; Trash empties after 30 days", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const [a, b] = [`alice-${uniq()}`, `bob-${uniq()}`];
  const alice = await Frame.open(await Shell.as(a), app, "1.0.0");
  const bob = await Frame.open(await Shell.as(b), app, "1.0.0");
  const post = (f: Frame, path: string, body: unknown = {}) => f.json(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ids = () => alice.json("/actors").then((r) => (r.body.actors as { id: string }[]).map((x) => x.id));
  const trash = () => alice.json("/trash").then((r) => r.body.actors as { id: string; title?: string; deleted: number }[]);

  const home = (await alice.json("/actors/Probe?home", { method: "POST" })).body.id as string;
  const plan = (await alice.json("/actors/Probe", { method: "POST" })).body.id as string;
  const kept = (await alice.json("/actors/Probe", { method: "POST" })).body.id as string;
  expect((await alice.rpc(`/actor/${plan}`, "identity")).status).toBe(200);
  await post(alice, `/actor/${plan}/_members`, { user: b, role: "editor" });
  expect((await bob.json("/actors")).body.actors.map((x: { id: string }) => x.id)).toEqual([plan]);

  // Only the owner deletes: a shared person gets 403 and the file stays.
  const refused = await post(bob, `/actor/${plan}/_delete`);
  expect([refused.status, refused.body.error]).toEqual([403, "forbidden"]);
  expect(await ids()).toContain(plan);

  // Delete: off every list, unreachable, in its owner's Trash with its title.
  const del = await post(alice, `/actor/${plan}/_delete`, { title: "Plan" });
  expect(del.status).toBe(200);
  expect(await ids()).not.toContain(plan);
  expect((await bob.json("/actors")).body.actors).toEqual([]);
  expect((await alice.rpc(`/actor/${plan}`, "identity")).error).toBe("no-actor");
  expect((await bob.rpc(`/actor/${plan}`, "identity")).error).toBe("no-actor");
  expect((await trash()).map((t) => [t.id, t.title])).toEqual([[plan, "Plan"]]);
  expect((await bob.json("/trash")).body.actors).toEqual([]);
  // Nobody else restores or purges it.
  expect((await post(bob, `/actor/${plan}/_restore`)).status).toBe(404);
  expect((await post(bob, `/actor/${plan}/_purge`)).status).toBe(404);

  // Restore: back, for its members too.
  expect((await post(alice, `/actor/${plan}/_restore`)).status).toBe(200);
  expect(await ids()).toContain(plan);
  expect((await bob.json("/actors")).body.actors.map((x: { id: string }) => x.id)).toEqual([plan]);
  expect((await alice.rpc(`/actor/${plan}`, "identity")).status).toBe(200);
  expect(await trash()).toEqual([]);

  // A home file in Trash: the next open makes a new one.
  await post(alice, `/actor/${home}/_delete`);
  const next = await alice.json("/actors/Probe?home", { method: "POST" });
  expect(next.status).toBe(201);
  expect(next.body.id).not.toBe(home);

  // Delete now: gone for good.
  await post(alice, `/actor/${kept}/_delete`);
  expect((await post(bob, `/actor/${kept}/_purge`)).status).toBe(404);
  expect((await post(alice, `/actor/${kept}/_purge`)).status).toBe(200);
  expect((await trash()).map((t) => t.id)).toEqual([home]);
  expect((await alice.rpc(`/actor/${kept}`, "identity")).error).toBe("no-actor");

  // The purge: nothing before 30 days, then the rest go for good.
  const deleted = (await trash())[0].deleted;
  const day = 86400_000;
  expect((await alice.json(`/trash?now=${deleted + 29 * day}`, { method: "POST" })).body.purged).toBe(0);
  expect((await alice.json(`/trash?now=${deleted + 30 * day}`, { method: "POST" })).body.purged).toBe(1);
  expect(await trash()).toEqual([]);
  expect((await post(alice, `/actor/${home}/_restore`)).body.error).toBe("no-actor");
  expect(await ids()).toEqual(expect.arrayContaining([plan, next.body.id]));
});

test("the shell's /api/cloud/actors: the person's LiveWorkers of every app, each with its app's newest build, for a device without the app", async () => {
  const [one, two] = [await makeApp({ signer: await newSigner(), version: "1.0.0" }), await makeApp({ signer: await newSigner(), version: "1.0.0" })];
  const sub = `erin-${uniq()}`;
  const shell = await Shell.as(sub);
  const a = await Frame.open(shell, one, "1.0.0");
  const b = await Frame.open(shell, two, "1.0.0");
  const x = (await a.json("/actors/Probe", { method: "POST", body: "{}" })).body.id as string;
  const y = (await b.json("/actors/Probe", { method: "POST", body: "{}" })).body.id as string;
  const list = (await (await shell.fetch("/api/cloud/actors")).json()) as { files: { id: string; role: string; app: { did: string; src: string } }[] };
  const src = (app: { did: string; hash: string }) => `/api/cloud/bundles/${encodeURIComponent(app.did)}/${app.hash}`;
  expect(list.files).toEqual(
    expect.arrayContaining([
      // Named in the person's files, unique by name alone across apps (cloud/drive.ts).
      { id: x, name: "Probe", role: "owner", title: "Probe", path: `/${sub}/Probe`, updated: expect.any(Number), app: { did: one.did, src: src(one) } },
      { id: y, name: "Probe", role: "owner", title: "Probe (2)", path: `/${sub}/Probe%20(2)`, updated: expect.any(Number), app: { did: two.did, src: src(two) } },
    ]),
  );
  expect(list.files).toHaveLength(2);
  // src is the bundle itself.
  expect(new Uint8Array(await (await shell.fetch(src(one))).arrayBuffer())).toEqual(one.swbn);
  // Someone else has none; signed out is refused.
  expect(((await (await (await Shell.as(`frank-${uniq()}`)).fetch("/api/cloud/actors")).json()) as { files: unknown[] }).files).toEqual([]);
  expect((await Shell.anonymous().fetch("/api/cloud/actors")).status).toBe(401);
});

test("when a LiveWorker last changed: when it was made, then when a call wrote to it; reads leave it", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const alice = await Frame.open(await Shell.as(`alice-${uniq()}`), app, "1.0.0");
  const before = Date.now();
  const id = (await alice.json("/actors/Probe", { method: "POST", body: "{}" })).body.id as string;
  const updated = async () => ((await alice.json("/actors")).body.actors as { id: string; updated?: number }[]).find((a) => a.id === id)?.updated;
  const made = (await updated())!;
  expect(made).toBeGreaterThanOrEqual(before);
  expect(made).toBeLessThanOrEqual(Date.now());

  // Reads (a GET, a POST that writes nothing) leave it.
  await new Promise((r) => setTimeout(r, 20));
  expect((await alice.json(`/actor/${id}/claims`)).status).toBe(200);
  expect((await alice.json(`/actor/${id}/length`, { method: "POST", body: "abc" })).body.bytes).toBe(3);
  await new Promise((r) => setTimeout(r, 300));
  expect(await updated()).toBe(made);

  // A write moves it on (its runner tells AppStore after the answer).
  const wrote = Date.now();
  expect(await (await alice.fetch(`/actor/${id}/note`, { method: "POST", body: "hello" })).text()).toBe("saved");
  await expect.poll(updated).toBeGreaterThanOrEqual(wrote);
});

/** Rows from wrangler dev's local traces of the cloud worker (its observability explorer). */
async function localLogs(sql: string): Promise<unknown[][]> {
  const res = await fetch(`http://localhost:${SANDBOX_PORT}/cdn-cgi/local/explorer/api/local/observability/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql }),
  });
  return ((await res.json()) as { result: { rows: unknown[][] } }).result.rows;
}

test("_info tells a spec a LiveWorker's longest call, to check against the CPU limit wrangler dev doesn't enforce", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const alice = await Frame.open(await Shell.as(`alice-${uniq()}`), app, "1.0.0");
  const base = await alice.liveWorker();
  const timing = async () => (await alice.json(`${base}/_info`)).body.test as { longestCallMs: number; cpuMs: number };
  expect((await alice.json(`${base}/claims`)).status).toBe(200);
  const quick = await timing();
  expect(quick.cpuMs).toBe(5000);
  expect(quick.longestCallMs).toBeLessThan(quick.cpuMs);
  // Some 0.7 s of CPU on a laptop: wall time, the most it could have used.
  expect((await alice.json(`${base}/burn?n=200000000`)).status).toBe(200);
  const burnt = await timing();
  expect(burnt.longestCallMs).toBeGreaterThan(Math.max(100, quick.longestCallMs));
});

/** A LiveWorker that fails as a deploy's reset fails it (Cloudflare's own words), on /reset always and on /once the first time. */
const RESET_BACKEND = `
import { DurableObject } from "cloudflare:workers";
const RESET = "Durable Object reset because its code was updated.";
export class Probe extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/count") return Response.json(this.ctx.storage.kv.get(url.searchParams.get("p")) ?? 0);
    const n = (this.ctx.storage.kv.get(path) ?? 0) + 1;
    this.ctx.storage.kv.put(path, n);
    if (path === "/reset" || (path === "/once" && n === 1)) throw new Error(RESET);
    return Response.json({ path, n });
  }
}`;

test("a deploy's reset mid-request: a read goes again once and answers; a write, or a second reset, is 503 with Retry-After", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: RESET_BACKEND });
  const alice = await Frame.open(await Shell.as(`alice-${uniq()}`), app, "1.0.0");
  const base = await alice.liveWorker();
  // The read was cut off once: it went again, and the person never saw it.
  expect((await alice.json(`${base}/once`)).body).toEqual({ path: "/once", n: 2 });
  for (const init of [{}, { method: "POST", body: "{}" }]) {
    const res = await alice.json(`${base}/reset`, init);
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("1");
    expect(res.body).toEqual({ error: "restarting", message: "appOS was updating. Try again." });
  }
  // The read reached the LiveWorker twice (the second reset is the 503), the write once.
  expect((await alice.json(`${base}/count?p=/reset`)).body).toBe(3);
});

test("a LiveWorker that answers before reading a posted body leaves no late read behind; a body it reads arrives whole", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const alice = await Frame.open(await Shell.as(`alice-${uniq()}`), app, "1.0.0");
  const base = await alice.liveWorker();
  const tag = uniq();
  // Statewire's /frames answers 423 to a stale lease without reading the frame: a small body and a large one.
  for (const size of [16, 300_000]) {
    const res = await alice.fetch(`${base}/early?t=${tag}`, { method: "POST", body: "x".repeat(size) });
    expect(res.status).toBe(423);
  }
  expect((await alice.json(`${base}/length`, { method: "POST", body: "y".repeat(300_000) })).body).toEqual({ bytes: 300_000, length: "300000" });
  expect((await alice.json(`${base}/length`)).body).toEqual({ bytes: 0, length: null });

  // The runtime reports a read of a request after its response as "Can't read from request stream after
  // response has been sent." on the invocation that forwarded the body.
  const traces = `SELECT trace_id FROM logs WHERE message LIKE '%t=${tag}%'`;
  await expect.poll(async () => (await localLogs(traces)).length).toBeGreaterThan(0);
  await new Promise((r) => setTimeout(r, 500));
  expect(await localLogs(`SELECT message FROM logs WHERE message LIKE '%request stream%' AND trace_id IN (${traces})`)).toEqual([]);
});
