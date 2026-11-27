// A person's files in the cloud (cloud/drive.ts, docs/backend.md "Files and folders"), handles (cloud/handles.ts)
// and inviting by handle, through the real stack under wrangler dev.
import { expect, test } from "@playwright/test";
import { makeApp, newSigner } from "./apps";
import { Frame, Shell, auiToken } from "./client";
import { DASHBOARD } from "./apps";

const uniq = () => Math.random().toString(36).slice(2, 10);

async function drive(shell: Shell, body?: unknown) {
  const res = await shell.fetch("/api/cloud/drive", body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const titles = async (shell: Shell) =>
  Object.fromEntries(((await (await shell.fetch("/api/cloud/actors")).json()) as { files: { id: string; title?: string; folder?: string }[] }).files.map((f) => [f.id, [f.title, f.folder ?? ""]]));

test("new files are named after their app, unique by name; rename, move and folders refuse taken names; Trash frees a name", async () => {
  const draw = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const notes = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const sub = `ada-${uniq()}`;
  const shell = await Shell.as(sub);
  const d = await Frame.open(shell, draw, "1.0.0");
  const n = await Frame.open(shell, notes, "1.0.0");
  const make = async (f: Frame, name?: string) => (await f.json(`/actors/Probe${name ? `?name=${encodeURIComponent(name)}` : ""}`, { method: "POST" })).body.id as string;
  const a = await make(d, "Draw");
  const b = await make(d, "Draw");
  const c = await make(n, "draw");
  const p = await make(n);
  expect(await titles(shell)).toEqual({ [a]: ["Draw", ""], [b]: ["Draw (2)", ""], [c]: ["draw (3)", ""], [p]: ["Probe", ""] });

  // A person's rename onto a taken name is refused; another sticks.
  expect((await drive(shell, { op: "rename", app: notes.did, id: c, name: "DRAW" })).body.error).toBe("name-taken");
  expect((await drive(shell, { op: "rename", app: notes.did, id: c, name: "a/b" })).body.error).toBe("bad-name");
  expect((await drive(shell, { op: "rename", app: notes.did, id: c, name: "Groceries" })).body.file).toMatchObject({ name: "Groceries", named: true });
  // An app's own title (appos.setTitle) doesn't change a name a person gave.
  expect((await drive(shell, { op: "rename", app: notes.did, id: c, name: "Heading", auto: true })).body.file.name).toBe("Groceries");

  // Folders: nested, unique names shared with files, moves refuse a taken name.
  const work = (await drive(shell, { op: "mkdir", name: "Work" })).body.folder;
  const plans = (await drive(shell, { op: "mkdir", name: "Plans", parent: work.id })).body.folder;
  expect((await drive(shell, { op: "mkdir", name: "work" })).body.folder.name).toBe("work (2)");
  expect((await drive(shell, { op: "folder", id: work.id, parent: plans.id })).body.error).toBe("bad-move");
  expect((await drive(shell, { op: "move", app: draw.did, id: a, folder: plans.id })).status).toBe(200);
  await drive(shell, { op: "rename", app: draw.did, id: b, name: "Draw" });
  expect((await drive(shell, { op: "move", app: draw.did, id: b, folder: plans.id })).body.error).toBe("name-taken");
  expect((await drive(shell, { op: "rmdir", id: plans.id })).body.error).toBe("not-empty");
  expect((await titles(shell))[a]).toEqual(["Draw", plans.id]);
  expect((await drive(shell)).body.folders.map((f: { name: string }) => f.name)).toEqual(["Work", "Plans", "work (2)"]);

  // Trash: its name is free meanwhile; restoring takes the next one, in its folder.
  expect((await d.json(`/actor/${a}/_delete`, { method: "POST", body: "{}" })).status).toBe(200);
  expect((await drive(shell, { op: "move", app: draw.did, id: b, folder: plans.id })).status).toBe(200);
  expect((await d.json(`/actor/${a}/_restore`, { method: "POST" })).body).toEqual({ restored: true, title: "Draw (2)" });
  expect((await titles(shell))[a]).toEqual(["Draw (2)", plans.id]);
  // Delete forever: gone from the Drive too.
  await d.json(`/actor/${a}/_delete`, { method: "POST", body: "{}" });
  await d.json(`/actor/${a}/_purge`, { method: "POST" });
  expect((await drive(shell)).body.files.some((f: { id: string }) => f.id === a)).toBe(false);

  // Someone else's Drive is theirs: the same op names nothing there.
  const eve = await Shell.as(`eve-${uniq()}`);
  expect((await drive(eve, { op: "rename", app: notes.did, id: c, name: "Mine" })).body.error).toBe("no-file");
  // Signed out: refused.
  expect((await Shell.anonymous().fetch("/api/cloud/drive")).status).toBe(401);
});

test("the migration names files from before the Drive: dry first, the oldest keeps its name", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const sub = `mia-${uniq()}`;
  const shell = await Shell.as(sub);
  const f = await Frame.open(shell, app, "1.0.0");
  const x = (await f.json("/actors/Probe", { method: "POST" })).body.id as string;
  const y = (await f.json("/actors/Probe", { method: "POST" })).body.id as string;
  // Made now, they're named already: nothing to do.
  const migrate = async (dry: boolean) =>
    (await (await shell.fetch("/api/cloud/drive/migrate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dry, names: { [app.did]: "Probe app" } }) })).json()) as any;
  expect(await migrate(true)).toEqual({ dry: true, assigned: [] });
  // A CLI on the person's device login reaches the same route; never a browser.
  const cli = await fetch(`${DASHBOARD}/api/cloud/cli/drive/migrate`, { method: "POST", headers: { authorization: `Bearer ${await auiToken(sub)}`, "content-type": "application/json" }, body: "{}" });
  expect(await cli.json()).toEqual({ dry: true, assigned: [] });
  const browser = await fetch(`${DASHBOARD}/api/cloud/cli/drive`, { headers: { authorization: `Bearer ${await auiToken(sub)}`, origin: DASHBOARD } });
  expect(browser.status).toBe(403);
  expect(Object.keys(await titles(shell))).toEqual(expect.arrayContaining([x, y]));
});

test("handles: claimed from the email's local part, unique, changeable; invite by handle grants through _members", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const tag = uniq();
  const [a, b] = [`han-${tag}`, `ben-${tag}`];
  // The mock's email is <sub>@test: the handle starts from the sub.
  const alice = await Shell.as(a);
  const me = (await (await alice.fetch("/api/cloud/me")).json()) as { user: string; handle: string };
  expect(me).toEqual({ user: a, handle: a });
  const bob = await Shell.as(b);
  expect(((await (await bob.fetch("/api/cloud/me")).json()) as { handle: string }).handle).toBe(b);
  const set = (shell: Shell, handle: string) => shell.fetch("/api/cloud/me/handle", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle }) }).then(async (r) => ({ status: r.status, body: (await r.json()) as any }));
  expect((await set(bob, a)).body.error).toBe("handle-taken");
  expect((await set(bob, "api")).body.error).toBe("reserved");
  expect((await set(bob, `b-${tag}`)).body.handle).toBe(`b-${tag}`);

  // The owner invites by handle: the shell looks up the id, then grants it.
  const found = (await (await alice.fetch(`/api/cloud/people/@B-${tag}`)).json()) as { id: string; handle: string };
  expect(found).toMatchObject({ id: b, handle: `b-${tag}` });
  expect(JSON.stringify(found)).not.toContain("@test");
  expect((await (await alice.fetch(`/api/cloud/people/${b}`)).json()).error).toBe("no-person");
  const owner = await Frame.open(alice, app, "1.0.0");
  const id = (await owner.json("/actors/Probe", { method: "POST" })).body.id as string;
  const granted = await owner.json(`/actor/${id}/_members`, { method: "POST", body: JSON.stringify({ user: found.id, role: "editor" }) });
  expect(granted.body.roles).toEqual({ [b]: "editor" });
  // Shared now: the owner's listing says so; bob's names it with the owner's name, at his top level.
  const mine = ((await (await alice.fetch("/api/cloud/actors")).json()) as { files: { id: string; shared?: true }[] }).files.find((f) => f.id === id);
  expect(mine?.shared).toBe(true);
  const his = ((await (await bob.fetch("/api/cloud/actors")).json()) as { files: { id: string; title?: string; role: string; folder?: string }[] }).files.find((f) => f.id === id);
  expect(his).toMatchObject({ title: "Probe", role: "editor", shared: true });
  expect(his?.folder).toBeUndefined();
});

test("a file's address /<handle>/<folders>/<name>: the owner and members reach it, with or without an extension; anyone else gets the same 404", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const tag = uniq();
  const [o, m, x] = [`own-${tag}`, `mem-${tag}`, `out-${tag}`];
  const owner = await Shell.as(o);
  const member = await Shell.as(m);
  const outsider = await Shell.as(x);
  const f = await Frame.open(owner, app, "1.0.0");
  const id = (await f.json("/actors/Probe?name=Q4%20plan", { method: "POST" })).body.id as string;
  const work = (await drive(owner, { op: "mkdir", name: "Work" })).body.folder;
  await drive(owner, { op: "move", app: app.did, id, folder: work.id });
  // The listing carries the address (the owner's handle is claimed on first listing).
  const listed = ((await (await owner.fetch("/api/cloud/actors")).json()) as { handle: string; files: { id: string; path?: string }[] });
  expect(listed.handle).toBe(o);
  expect(listed.files.find((g) => g.id === id)?.path).toBe(`/${o}/Work/Q4%20plan`);

  const resolve = async (shell: Shell, p: string) => {
    const res = await shell.fetch(`/api/cloud/path?p=${encodeURIComponent(p)}`);
    return { status: res.status, body: (await res.json()) as any };
  };
  expect((await resolve(owner, `/${o}/Work/Q4%20plan`)).body).toMatchObject({ app: app.did, id, role: "owner", hash: app.hash });
  expect((await resolve(owner, `/${o}/work/q4 plan.board`)).body).toMatchObject({ id });
  // Not shared: the same answer as a path that names nothing.
  const nobody = await resolve(outsider, `/${o}/Work/Q4%20plan`);
  const missing = await resolve(outsider, `/${o}/Work/Nothing`);
  expect(nobody).toEqual(missing);
  expect(nobody.status).toBe(404);
  // Shared with a member: they reach it by the owner's address.
  await f.json(`/actor/${id}/_members`, { method: "POST", body: JSON.stringify({ user: m, role: "viewer" }) });
  expect((await resolve(member, `/${o}/Work/Q4%20plan`)).body).toMatchObject({ id, role: "viewer" });
  const theirs = ((await (await member.fetch("/api/cloud/actors")).json()) as { files: { id: string; path?: string; folder?: string }[] }).files.find((g) => g.id === id);
  expect(theirs).toMatchObject({ path: `/${o}/Work/Q4%20plan` });
  expect(theirs?.folder).toBeUndefined();
  // Renamed or moved: the old address names nothing; the new one works.
  await drive(owner, { op: "rename", app: app.did, id, name: "Plan" });
  expect((await resolve(member, `/${o}/Work/Q4%20plan`)).status).toBe(404);
  expect((await resolve(member, `/${o}/Work/Plan`)).body.id).toBe(id);
  // In Trash: nothing there. Signed out: refused.
  await f.json(`/actor/${id}/_delete`, { method: "POST", body: "{}" });
  expect((await resolve(owner, `/${o}/Work/Plan`)).status).toBe(404);
  expect((await Shell.anonymous().fetch(`/api/cloud/path?p=${encodeURIComponent(`/${o}/Work/Plan`)}`)).status).toBe(401);
});

test("a CLI on its device login resolves an address at /api/cloud/cli/path: the same answers as /api/cloud/path", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const tag = uniq();
  const [o, m, x] = [`cpo-${tag}`, `cpm-${tag}`, `cpx-${tag}`];
  const owner = await Shell.as(o);
  const f = await Frame.open(owner, app, "1.0.0");
  const id = (await f.json("/actors/Probe?name=Plan", { method: "POST" })).body.id as string;
  const work = (await drive(owner, { op: "mkdir", name: "Work" })).body.folder;
  await drive(owner, { op: "move", app: app.did, id, folder: work.id });
  // The owner's handle is claimed on their first listing.
  expect(((await (await owner.fetch("/api/cloud/actors")).json()) as { handle: string }).handle).toBe(o);
  await f.json(`/actor/${id}/_members`, { method: "POST", body: JSON.stringify({ user: m, role: "viewer" }) });

  const cli = async (sub: string | null, p: string, headers: Record<string, string> = {}) => {
    const auth: Record<string, string> = sub ? { authorization: `Bearer ${await auiToken(sub)}` } : {};
    const res = await fetch(`${DASHBOARD}/api/cloud/cli/path?p=${encodeURIComponent(p)}`, { headers: { ...auth, ...headers } });
    return { status: res.status, body: (await res.json()) as any };
  };
  expect(await cli(o, `/${o}/Work/Plan`)).toMatchObject({ status: 200, body: { app: app.did, id, role: "owner", hash: app.hash } });
  expect(await cli(m, `/${o}/work/plan.board`)).toMatchObject({ status: 200, body: { app: app.did, id, role: "viewer" } });
  // A stranger, a path that names nothing, a folder: the same 404.
  const missing = await cli(x, `/${o}/Work/Nothing`);
  expect(missing).toMatchObject({ status: 404, body: { error: "not-found" } });
  expect(await cli(x, `/${o}/Work/Plan`)).toEqual(missing);
  expect(await cli(o, `/${o}/Work`)).toEqual(missing);
  // No token: 401. A browser: 403, as on every CLI route.
  expect(await cli(null, `/${o}/Work/Plan`)).toMatchObject({ status: 401, body: { error: "signed-out" } });
  expect((await cli(o, `/${o}/Work/Plan`, { origin: DASHBOARD })).status).toBe(403);
  // In Trash: nothing there.
  await f.json(`/actor/${id}/_delete`, { method: "POST", body: "{}" });
  expect(await cli(o, `/${o}/Work/Plan`)).toEqual(missing);
});
