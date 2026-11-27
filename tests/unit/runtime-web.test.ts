// The runtime (cloud/runtime.ts) for a request from the open web (docs/backend.md, "Open to the web") or at a signed
// URL ("Signed URLs"): the supervisor sends it with no x-appos-user, so the app sees nobody the platform vouches for.
// Never the owner, which is who env.appos.identity is outside a request (schedules).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, expect, it } from "vitest";
import { backendModules } from "../../cloud/runtime";

const dir = mkdtempSync(join(tmpdir(), "appos-web-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const APP = `export class Repo {
  constructor(ctx, env) { this.env = env; }
  fetch(request) {
    const id = this.env.appos.identity;
    return Response.json({ user: id.user ?? null, roles: id.roles, caller: this.env.appos.caller() ?? null, auth: request.headers.get("authorization") });
  }
}`;

it("a fetch() with no platform user runs as nobody: no user, no roles, caller { web: true }; a signed one as its user", async () => {
  for (const [name, mod] of Object.entries(backendModules(APP, ["Repo"], { attachFirst: true }))) writeFileSync(join(dir, name), mod.js);
  const { Repo } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as {
    Repo: new (ctx: object, env: object) => { fetch(r: Request): Promise<Response>; __apposAttach(p: object, i: object): boolean };
  };
  const repo = new Repo({}, {});
  repo.__apposAttach({}, { app: "did:key:x", owner: "simon", version: "1", instance: { className: "Repo", name: "r1", owner: "simon" } });

  const web = await (await repo.fetch(new Request("https://actor.invalid/info/refs", { headers: { authorization: "Basic eDp5" } }))).json();
  expect(web).toEqual({ user: null, roles: [], caller: { roles: [], web: true }, auth: "Basic eDp5" });

  const signed = await (await repo.fetch(new Request("https://actor.invalid/", { headers: { "x-appos-user": "simon", "x-appos-roles": "owner" } }))).json();
  expect(signed).toEqual({ user: "simon", roles: ["owner"], caller: { user: "simon", roles: ["owner"], role: "owner" }, auth: null });
});

const PKG = `export class Pkg {
  constructor(ctx, env) { this.env = env; }
  async fetch(request) {
    const id = this.env.appos.identity;
    const appos = [...request.headers.keys()].filter((k) => k.startsWith("x-appos-"));
    return Response.json({ user: id.user ?? null, roles: id.roles, caller: this.env.appos.caller() ?? null, principal: await this.env.appos.passport.validate(request), appos });
  }
}`;

it("a fetch() at a signed URL runs as nobody too: caller { roles: [], signed: true } and nothing more, no passport, the header gone", async () => {
  const sub = join(dir, "signed");
  mkdirSync(sub);
  for (const [name, mod] of Object.entries(backendModules(PKG, ["Pkg"], { attachFirst: true }))) writeFileSync(join(sub, name), mod.js);
  const { Pkg } = (await import(/* @vite-ignore */ pathToFileURL(join(sub, "appos.js")).href)) as {
    Pkg: new (ctx: object, env: object) => { fetch(r: Request): Promise<Response>; __apposAttach(p: object, i: object): boolean };
  };
  const pkg = new Pkg({}, {});
  pkg.__apposAttach({}, { app: "did:key:x", owner: "simon", version: "1", instance: { className: "Pkg", name: "p1", owner: "simon" } });

  // No signer: who had the URL signed isn't known here, so nothing in it can pass for the owner's approval.
  const signed = await (await pkg.fetch(new Request("https://actor.invalid/pkg.tgz", { headers: { "x-appos-signed": "1" } }))).json();
  expect(signed).toEqual({ user: null, roles: [], caller: { roles: [], signed: true }, principal: null, appos: [] });

  // A request the platform stamped with its user is that user's, whatever else it carries.
  const stamped = await (await pkg.fetch(new Request("https://actor.invalid/pkg.tgz", { headers: { "x-appos-user": "ana", "x-appos-roles": "viewer", "x-appos-signed": "1" } }))).json();
  expect(stamped).toMatchObject({ user: "ana", roles: ["viewer"], caller: { user: "ana", roles: ["viewer"], role: "viewer" } });
});
