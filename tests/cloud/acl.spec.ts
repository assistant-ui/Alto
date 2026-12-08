// Per-file sharing in the cloud (cloud/acl.ts): the owner's share links, the
// link each person came by, revoking a person (their link is replaced),
// keys from before links, what the app hears (onAccess, caller(), people()),
// a revoked person's open stream ending, and the role each answer says
// (x-appos-role), with a new role ending the person's stream and WebSocket.
import { expect, test } from "@playwright/test";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
const del = (body: unknown) => ({ method: "DELETE", body: JSON.stringify(body) });

async function four() {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const ids = [`alice-${uniq()}`, `bob-${uniq()}`, `carol-${uniq()}`, `dave-${uniq()}`];
  const frames = await Promise.all(ids.map(async (u) => Frame.open(await Shell.as(u, { name: u.split("-")[0] }), app, "1.0.0")));
  return { app, ids, frames };
}

test("links: only the owner makes, lists and revokes them; a join records its link; a revoked or expired link opens nothing", async () => {
  const { ids: [, b, c, d], frames: [alice, bob, carol, dave] } = await four();
  const a = await alice.liveWorker();

  // Make: a key once, a 7-day life, the owner only.
  const made = await alice.json(`${a}/_links`, post({ role: "editor" }));
  expect(made.status).toBe(201);
  expect(made.body).toMatchObject({ role: "editor", key: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/) });
  expect(made.body.expiresAt - Date.now()).toBeGreaterThan(6.9 * 86400_000);
  const viewerLink = (await alice.json(`${a}/_links`, post({ role: "viewer" }))).body;

  // A join gives the link's role at once and remembers the link.
  expect((await bob.json(`${a}/_join`, post({ key: made.body.key }))).body).toEqual({ joined: true, role: "editor" });
  expect((await carol.json(`${a}/_join`, post({ key: viewerLink.key }))).body).toEqual({ joined: true, role: "viewer" });
  // Only the owner makes or sees links, editors included.
  expect((await bob.json(`${a}/_links`, post({ role: "viewer" }))).status).toBe(403);
  expect((await bob.json(`${a}/_links`)).status).toBe(403);

  const list = (await alice.json(`${a}/_links`)).body.links as any[];
  const byId = Object.fromEntries(list.map((l) => [l.id, l]));
  expect(byId[made.body.id]).toMatchObject({ role: "editor", state: "live", key: made.body.key, joined: [b] });
  expect(byId[viewerLink.id]).toMatchObject({ role: "viewer", state: "live", joined: [c] });
  // The owner sees how each person came in; members see who is on the file.
  expect((await alice.json(`${a}/_members`)).body.via).toEqual({ [b]: made.body.id, [c]: viewerLink.id });
  expect((await bob.json(`${a}/_members`)).body.via).toBeUndefined();

  // Revoke a link: nobody new gets in by it; who came by it stays.
  expect((await alice.json(`${a}/_links`, del({ id: viewerLink.id }))).body).toEqual({ revoked: viewerLink.id });
  expect((await dave.json(`${a}/_join`, post({ key: viewerLink.key }))).body.error).toBe("bad-key");
  expect((await carol.rpc(a, "identity")).result).toMatchObject({ roles: ["viewer"] });
  const after = ((await alice.json(`${a}/_links`)).body.links as any[]).find((l) => l.id === viewerLink.id);
  expect(after.state).toBe("revoked");
  expect(after.key).toBeUndefined();

  // Rotate: the old key is dead, the new one has the same role.
  const rotated = await alice.json(`${a}/_links`, post({ rotate: made.body.id }));
  expect(rotated.status).toBe(201);
  expect(rotated.body.role).toBe("editor");
  expect((await dave.json(`${a}/_join`, post({ key: made.body.key }))).body.error).toBe("bad-key");

  // An expired link says so.
  const short = (await alice.json(`${a}/_links`, post({ role: "viewer", expiresIn: 1000 }))).body;
  await new Promise((r) => setTimeout(r, 1200));
  expect((await dave.json(`${a}/_join`, post({ key: short.key }))).body.error).toBe("link-expired");
  expect((await dave.json(`${a}/_join`, post({ key: rotated.body.key }))).body).toEqual({ joined: true, role: "editor" });
  expect((await alice.json(`${a}/_members`)).body.via[d]).toBe(rotated.body.id);
});

test("revoking a person replaces their live link, ends their stream, and tells the app before the next request; people() keeps their name", async () => {
  const { ids: [o, b, c], frames: [alice, bob, carol] } = await four();
  const a = await alice.liveWorker();
  const link = (await alice.json(`${a}/_links`, post({ role: "editor" }))).body;
  await bob.json(`${a}/_join`, post({ key: link.key }));
  await carol.json(`${a}/_join`, post({ key: link.key }));

  // caller(): the platform's user and role, never the request's.
  expect((await bob.json(`${a}/caller`, { headers: { "x-appos-user": "mallory", "x-appos-roles": "owner", "x-appos-via": "cli" } })).body).toEqual({ user: b, roles: ["editor"], role: "editor" });
  expect((await bob.rpc(a, "caller")).result).toEqual({ user: b, roles: ["editor"], role: "editor" });

  // Bob holds a stream.
  const stream = await bob.fetch(`${a}/events`);
  const reader = stream.body!.getReader();
  await reader.read();
  const ended = (async () => {
    for (;;) if ((await reader.read().catch(() => ({ done: true }))).done) return true;
  })();

  // Revoke Bob: the link he came by is replaced (Carol keeps her role; the old key opens nothing more).
  const out = await alice.json(`${a}/_members`, del({ user: b }));
  expect(out.body.members).toEqual([c]);
  expect(out.body.rotated).toMatchObject({ role: "editor", key: expect.any(String) });
  expect(out.body.rotated.id).not.toBe(link.id);
  expect(await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 5000))])).toBe(true);
  expect((await bob.json(`${a}/caller`)).body.error).toBe("not-member");
  expect((await bob.json(`${a}/_join`, post({ key: link.key }))).body.error).toBe("bad-key");
  expect((await carol.rpc(a, "identity")).result).toMatchObject({ roles: ["editor"] });
  expect((await bob.json(`${a}/_join`, post({ key: out.body.rotated.key }))).body).toEqual({ joined: true, role: "editor" });
  await alice.json(`${a}/_members`, del({ user: b }));

  // Carol leaves on her own.
  expect((await carol.json(`${a}/_members`, del({ user: c }))).body).toEqual({ left: true });

  // The app heard each change, in order, with a growing rev and no caller.
  const events = (await alice.rpc<any[]>(a, "accessEvents")).result!;
  expect(events.map((e) => [e.type, e.user, e.role ?? null, e.was ?? null])).toEqual([
    ["granted", b, "editor", null],
    ["granted", c, "editor", null],
    ["revoked", b, null, "editor"],
    ["granted", b, "editor", null],
    ["revoked", b, null, "editor"],
    ["left", c, null, "editor"],
  ]);
  expect(events.every((e, i) => i === 0 || e.rev > events[i - 1].rev)).toBe(true);
  expect(events[0].caller).toEqual({ roles: [], access: true });

  // people(): everyone who ever held a role, with a name, the gone ones with role null.
  const people = (await alice.rpc<any[]>(a, "people")).result!;
  expect(people).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: o, role: "owner", name: "alice" }),
      expect.objectContaining({ id: b, role: null, name: "bob" }),
      expect.objectContaining({ id: c, role: null, name: "carol" }),
    ]),
  );
  expect((await alice.json(`${a}/_people`)).body.people).toHaveLength(3);
  // profiles() stays the current people only.
  expect((await alice.rpc<any[]>(a, "profiles")).result!.map((p) => p.id)).toEqual([o]);
});

test("each answer says the caller's role now, never the app's word; a new role ends their stream and closes their WebSocket", async () => {
  const { ids: [, b], frames: [alice, bob, carol] } = await four();
  const a = await alice.liveWorker();
  await alice.json(`${a}/_members`, post({ user: b, role: "viewer" }));
  // The probe's /echo says x-appos-role: owner itself.
  const roleOf = async (f: Frame, path = `${a}/echo`, init: RequestInit = {}) => {
    const res = await f.fetch(path, init);
    return [res.status, res.headers.get("x-appos-role")];
  };
  expect(await roleOf(alice)).toEqual([200, "owner"]);
  expect(await roleOf(bob)).toEqual([200, "viewer"]);
  expect(await roleOf(bob, `${a}/_rpc`, post({ method: "identity", args: [] }))).toEqual([200, "viewer"]);
  expect(await roleOf(bob, `${a}/_info`)).toEqual([200, "viewer"]);
  // Not on it: no role.
  expect(await roleOf(carol)).toEqual([403, null]);

  // Bob holds a stream and a WebSocket.
  const stream = await bob.fetch(`${a}/events`);
  const reader = stream.body!.getReader();
  await reader.read();
  const ended = (async () => {
    for (;;) if ((await reader.read().catch(() => ({ done: true }))).done) return true;
  })();
  const ws = new WebSocket(`${DASHBOARD.replace(/^http/, "ws")}/api/cloud/app/v1${a}/ws`, {
    headers: { authorization: `Bearer ${bob.token}`, origin: DASHBOARD, "x-appos-client-version": bob.version, "x-appos-client-hash": bob.hash },
  } as unknown as string[]);
  const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("websocket failed")));
  });

  // A higher role: both end, since each was let in as a viewer; the next answer says editor.
  await alice.json(`${a}/_members`, post({ user: b, role: "editor" }));
  expect(await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 5000))])).toBe(true);
  expect(await closed).toBe(4403);
  expect(await roleOf(bob)).toEqual([200, "editor"]);
  expect((await bob.json(`${a}/caller`)).body).toMatchObject({ role: "editor" });
});

test("an app that throws in onAccess hears the event again before the next request", async () => {
  const { ids: [, b], frames: [alice, bob] } = await four();
  const a = await alice.liveWorker();
  await alice.rpc(a, "failAccess", 1);
  await alice.json(`${a}/_members`, post({ user: b, role: "viewer" }));
  // The grant stands even though the app threw.
  expect((await bob.rpc(a, "identity")).result).toMatchObject({ roles: ["viewer"] });
  const events = (await alice.rpc<any[]>(a, "accessEvents")).result!;
  expect(events.map((e) => [e.type, e.user])).toEqual([["granted", b]]);
});

test("keys from before links keep working until rotated; the app's share sheet (_invite) hands out the role's standing link", async () => {
  const { ids: [, b, c, d], frames: [alice, bob, carol, dave] } = await four();
  const a = await alice.liveWorker();
  const old = (await alice.json(`${a}/_links`, post({ seedLegacy: "editor" }))).body.key as string;

  // The old key joins, and becomes a link of its own (no expiry) that people are shown as joined by.
  expect((await bob.json(`${a}/_join`, post({ key: old }))).body).toEqual({ joined: true, role: "editor" });
  const legacy = ((await alice.json(`${a}/_links`)).body.links as any[]).find((l) => l.joined.includes(b));
  expect(legacy).toMatchObject({ role: "editor", state: "live", expiresAt: null, key: old });
  // _invite answers the same key to the owner and to an editor.
  expect((await alice.json(`${a}/_invite?role=editor`)).body).toEqual({ key: old, role: "editor" });
  expect((await bob.json(`${a}/_invite?role=editor`)).body).toEqual({ key: old, role: "editor" });
  // No standing viewer link: only the owner makes one.
  expect((await bob.json(`${a}/_invite?role=viewer`)).status).toBe(403);
  const viewerKey = (await alice.json(`${a}/_invite?role=viewer`)).body.key as string;
  expect((await bob.json(`${a}/_invite?role=viewer`)).body.key).toBe(viewerKey);
  expect((await carol.json(`${a}/_join`, post({ key: viewerKey }))).body.role).toBe("viewer");
  expect((await carol.json(`${a}/_invite?role=editor`)).status).toBe(403);

  // Rotate the old link: its key is dead; _invite hands out the new one.
  const fresh = (await alice.json(`${a}/_links`, post({ rotate: legacy.id }))).body;
  expect((await dave.json(`${a}/_join`, post({ key: old }))).body.error).toBe("bad-key");
  expect((await alice.json(`${a}/_invite?role=editor`)).body.key).toBe(fresh.key);
  expect((await dave.json(`${a}/_join`, post({ key: fresh.key }))).body.role).toBe("editor");
  expect((await bob.rpc(a, "identity")).result).toMatchObject({ roles: ["editor"] });
  void d;
});
