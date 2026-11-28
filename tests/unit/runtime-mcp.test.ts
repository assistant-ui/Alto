// A file's MCP server (appos.mcp; cloud/runtime.ts): the platform module hands /mcp to the class's onMcp(request),
// never to fetch(), and only with a caller the platform verified. Every other path is fetch()'s, as before.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { backendModules } from "../../cloud/runtime";

const dir = mkdtempSync(join(tmpdir(), "appos-mcp-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const APP = `export class Served {
  constructor(ctx, env) { this.env = env; }
  onMcp(request) { return Response.json({ by: "onMcp", path: new URL(request.url).pathname, caller: this.env.appos.caller() ?? null }); }
  fetch(request) { return Response.json({ by: "fetch", path: new URL(request.url).pathname }); }
}
export class Plain {
  fetch(request) { return Response.json({ by: "fetch", path: new URL(request.url).pathname }); }
}`;

type Facet = { fetch(r: Request): Promise<Response>; __apposAttach(p: object, i: object): boolean; __apposRpc(m: string, a: unknown[], c?: object): Promise<unknown> };
let classes: Record<"Served" | "Plain", new (ctx: object, env: object) => Facet>;

const INFO = { app: "did:key:zApp", owner: "simon", version: "1", instance: { className: "Served", name: "s1", owner: "simon" } };
const ada = { "x-appos-user": "ada", "x-appos-roles": "editor", "x-appos-via": "mcp" };

async function facet(name: "Served" | "Plain") {
  if (!classes) {
    for (const [file, mod] of Object.entries(backendModules(APP, ["Served", "Plain"], { attachFirst: true }))) writeFileSync(join(dir, file), mod.js);
    classes = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as typeof classes;
  }
  const f = new classes[name]({}, {});
  f.__apposAttach({}, INFO);
  return f;
}
const at = async (f: Facet, path: string, headers: Record<string, string> = {}) => {
  const res = await f.fetch(new Request(`https://actor.invalid${path}`, { method: "POST", headers, body: "{}" }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("/mcp", () => {
  it("reaches onMcp with the platform's caller, never fetch()", async () => {
    expect(await at(await facet("Served"), "/mcp?x=1", ada)).toEqual({
      status: 200,
      body: { by: "onMcp", path: "/mcp", caller: { user: "ada", roles: ["editor"], role: "editor", via: "mcp" } },
    });
  });

  it("runs nothing for nobody: the open web and a signed URL get 401", async () => {
    const f = await facet("Served");
    expect(await at(f, "/mcp")).toEqual({ status: 401, body: { error: "signed-out", message: "Sign in through appOS." } });
    expect((await at(f, "/mcp", { "x-appos-signed": "1" })).status).toBe(401);
  });

  it("is 404 for a class without onMcp, which never sees it in fetch()", async () => {
    expect(await at(await facet("Plain"), "/mcp", ada)).toMatchObject({ status: 404, body: { error: "no-mcp" } });
  });

  it("is that path alone here: the supervisor keeps the segment's other spellings (worker.ts isMcpPath), so these are fetch()'s", async () => {
    const f = await facet("Served");
    for (const path of ["/mcp/x", "/mcps", "/agent", "/"]) expect((await at(f, path, ada)).body).toEqual({ by: "fetch", path });
  });

  it("onMcp can't be called over _rpc", async () => {
    await expect((await facet("Served")).__apposRpc("onMcp", [], { user: "ada", roles: ["editor"] })).rejects.toThrow(/can't be called/);
  });
});
