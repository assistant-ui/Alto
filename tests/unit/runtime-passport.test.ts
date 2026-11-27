// env.appos.origins and env.appos.passport (cloud/runtime.ts): the shell origins the host names at attach, and the
// platform's stamp on a request as a Passport provider. Passport reads only what the supervisor set (x-appos-*), so a
// request with no user (the open web) or a webhook answers null, and a client's token never counts.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { backendModules } from "../../cloud/runtime";

const dir = mkdtempSync(join(tmpdir(), "appos-passport-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const APP = `export class Probe {
  constructor(ctx, env) { this.env = env; }
  async fetch(request) {
    // The passport as an app calls it inside a request, next to caller().
    return Response.json({ principal: await this.env.appos.passport.validate(request), caller: this.env.appos.caller() ?? null, origins: this.env.appos.origins ?? null });
  }
  async onWebhook(request) {
    return Response.json({ principal: await this.env.appos.passport.validate(request) });
  }
}`;

type Probe = {
  env: { appos: { origins?: readonly string[]; passport: { validate(r: unknown): Promise<unknown> } } };
  fetch(r: Request): Promise<Response>;
  __apposAttach(p: object, i: object): boolean;
};
let ProbeClass: new (ctx: object, env: object) => Probe;

const INFO = { app: "did:key:zApp", owner: "simon", version: "1", instance: { className: "Probe", name: "p1", owner: "simon" } };

beforeAll(async () => {
  for (const [name, mod] of Object.entries(backendModules(APP, ["Probe"], { attachFirst: true }))) writeFileSync(join(dir, name), mod.js);
  ({ Probe: ProbeClass } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Probe: typeof ProbeClass });
});

const attached = (info: object = { ...INFO, origins: ["https://appos.example", "https://other-shell.example"] }) => {
  const p = new ProbeClass({}, {});
  p.__apposAttach({}, info);
  return p;
};
const ask = async (p: Probe, headers: Record<string, string>) => (await p.fetch(new Request("https://actor.invalid/x", { headers }))).json();

describe("env.appos.passport", () => {
  it("answers a stamped request as a Passport principal: the user, their roles as scopes, the app", async () => {
    const out = await ask(attached(), { "x-appos-user": "ada", "x-appos-roles": "editor" });
    expect(out.principal).toEqual({
      provider: "appos",
      credential: { header: "x-appos-user" },
      sub: "ada",
      scopes: ["editor"],
      claims: { app: "did:key:zApp", roles: ["editor"] },
    });
    // The same person caller() names.
    expect(out.caller).toEqual({ user: "ada", roles: ["editor"], role: "editor" });
  });

  it("carries via for a CLI's token, and ignores a via the platform doesn't set", async () => {
    const cli = await ask(attached(), { "x-appos-user": "ada", "x-appos-roles": "owner", "x-appos-via": "cli" });
    expect(cli.principal.claims).toEqual({ app: "did:key:zApp", roles: ["owner"], via: "cli" });
    expect(cli.caller.via).toBe("cli");
    const odd = await ask(attached(), { "x-appos-user": "ada", "x-appos-roles": "owner", "x-appos-via": "root" });
    expect(odd.principal.claims).toEqual({ app: "did:key:zApp", roles: ["owner"] });
  });

  it("is null for the open web: no user stamped, whatever token the request carries", async () => {
    const out = await ask(attached(), { authorization: "Bearer eyJhbGciOiJFZERTQSJ9.e30.sig" });
    expect(out.principal).toBeNull();
    expect(out.caller).toEqual({ roles: [], web: true });
  });

  it("is null for a webhook delivery and for anything that isn't a request", async () => {
    const p = attached();
    const hook = await (await p.fetch(new Request("https://actor.invalid/", { method: "POST", headers: { "x-appos-webhook": "1" } }))).json();
    expect(hook.principal).toBeNull();
    // A request object an app builds with a webhook marker is still nobody.
    expect(await p.env.appos.passport.validate(new Request("https://x.invalid/", { headers: { "x-appos-webhook": "1", "x-appos-user": "ada" } }))).toBeNull();
    for (const notRequest of [undefined, null, {}, { headers: {} }, "x-appos-user: ada"]) expect(await p.env.appos.passport.validate(notRequest)).toBeNull();
  });

  it("is the same object for every request, and frozen", () => {
    const p = attached();
    expect(p.env.appos.passport).toBe(p.env.appos.passport);
    expect(Object.isFrozen(p.env.appos.passport)).toBe(true);
  });
});

describe("env.appos.origins", () => {
  it("is the shell origins the host named when it attached the LiveWorker, frozen", async () => {
    const p = attached();
    expect((await ask(p, { "x-appos-user": "ada", "x-appos-roles": "owner" })).origins).toEqual(["https://appos.example", "https://other-shell.example"]);
    expect(Object.isFrozen(p.env.appos.origins)).toBe(true);
  });

  it("is undefined on a host that names none, and before the first attach", () => {
    expect(attached(INFO).env.appos.origins).toBeUndefined();
    expect(new ProbeClass({}, {}).env.appos.origins).toBeUndefined();
  });
});
