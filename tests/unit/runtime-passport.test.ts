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

  it("carries the agent a host's sign-in names (x-appos-agent), in caller() and the claims; ignores one that isn't a name", async () => {
    const nom = await ask(attached(), { "x-appos-user": "ada", "x-appos-roles": "owner", "x-appos-via": "cli", "x-appos-agent": "nom" });
    expect(nom.principal.claims).toEqual({ app: "did:key:zApp", roles: ["owner"], via: "cli", agent: "nom" });
    expect(nom.caller).toEqual({ user: "ada", roles: ["owner"], role: "owner", via: "cli", agent: "nom" });
    for (const bad of ["Nom", "agent:nom", "", "n".repeat(33)]) {
      const odd = await ask(attached(), { "x-appos-user": "ada", "x-appos-roles": "owner", "x-appos-via": "cli", "x-appos-agent": bad });
      expect(odd.caller.agent).toBeUndefined();
    }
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

describe("an agent's request (docs/oauth.md)", () => {
  it("says via mcp or git; its grant tags its WebSockets but never reaches caller() or the passport", async () => {
    const tagged: string[][] = [];
    const sockets: { tags: string[]; closed?: [number, string] }[] = [];
    const ctx = {
      acceptWebSocket: (_ws: unknown, tags?: string[]) => {
        tagged.push(tags ?? []);
        sockets.push({ tags: tags ?? [] });
      },
      getWebSockets: (tag: string) => sockets.filter((s) => s.tags.includes(tag)).map((s) => ({ close: (code: number, reason: string) => (s.closed = [code, reason]) })),
    };
    const app = `export class Agentish {
      constructor(ctx, env) { this.ctx = ctx; this.env = env; }
      async fetch(request) {
        this.ctx.acceptWebSocket({}, ["mine"]);
        return Response.json({ caller: this.env.appos.caller() ?? null, principal: await this.env.appos.passport.validate(request) });
      }
    }`;
    for (const [name, mod] of Object.entries(backendModules(app, ["Agentish"], { attachFirst: true }))) writeFileSync(join(dir, `agent-${name}`), mod.js.replace('"./app.js"', '"./agent-app.js"'));
    const { Agentish } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "agent-appos.js")).href)) as {
      Agentish: new (ctx: object, env: object) => { fetch(r: Request): Promise<Response>; __apposAttach(p: object, i: object): boolean; __apposCloseGrant(g: unknown): number };
    };
    const a = new Agentish(ctx, {});
    a.__apposAttach({}, INFO);
    const grant = "G".repeat(16);
    const out = await (await a.fetch(new Request("https://actor.invalid/notes", { headers: { "x-appos-user": "ada", "x-appos-roles": "editor", "x-appos-via": "mcp", "x-appos-grant": grant } }))).json();
    expect(out.caller).toEqual({ user: "ada", roles: ["editor"], role: "editor", via: "mcp" });
    expect(out.principal.claims).toEqual({ app: "did:key:zApp", roles: ["editor"], via: "mcp" });
    expect(tagged[0]).toEqual(["mine", "appos.user:ada", `appos.grant:${grant}`]);
    // The person's page: no grant tag.
    await a.fetch(new Request("https://actor.invalid/", { headers: { "x-appos-user": "ada", "x-appos-roles": "editor" } }));
    expect(tagged[1]).toEqual(["mine", "appos.user:ada"]);
    // A malformed grant is no grant.
    await a.fetch(new Request("https://actor.invalid/", { headers: { "x-appos-user": "ada", "x-appos-roles": "editor", "x-appos-grant": "x" } }));
    expect(tagged[2]).toEqual(["mine", "appos.user:ada"]);
    // Revoking closes only that grant's sockets, with 4403.
    expect(a.__apposCloseGrant(grant)).toBe(1);
    expect(sockets.map((s) => s.closed?.[0] ?? null)).toEqual([4403, null, null]);
    expect(a.__apposCloseGrant("../x")).toBe(0);
  });
});
