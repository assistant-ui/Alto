// The runtime (cloud/runtime.ts) for a request from the open web (docs/backend.md, "Open to the web"): the
// supervisor sends it with no x-appos-user, so the app sees nobody the platform vouches for. Never the owner, which
// is who env.appos.identity is outside a request (schedules).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
