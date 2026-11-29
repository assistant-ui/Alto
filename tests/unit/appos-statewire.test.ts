// appos-statewire/server reads who attaches and from where out of env.appos (cloud/runtime.ts): passport for the
// user, origins for the pages that may attach. An app writes nothing for either. Here against the real runtime's
// env.appos, and a host's runtime from before both fields (the headers, as before; no origin check).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resource } from "@assistant-ui/tap";
import { useStatewireCommands, useStatewireState } from "statewire/host";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appOSStatewireOptions } from "../../packages/appos-statewire/src/server";
import { StatewireLiveWorker, durable } from "../../examples/draw/backend/live-worker";
import { backendModules } from "../../cloud/runtime";

const SHELL = "https://appos.example";
const dir = mkdtempSync(join(tmpdir(), "appos-sw-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A real env.appos: the runtime's, attached with the shell's origins (or none, as an older host). */
let envOf: (origins?: string[]) => { appos: unknown };
beforeAll(async () => {
  const app = `export class Probe { constructor(ctx, env) { this.env = env; } }`;
  for (const [name, mod] of Object.entries(backendModules(app, ["Probe"], { attachFirst: true }))) writeFileSync(join(dir, name), mod.js);
  const { Probe } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as {
    Probe: new (ctx: object, env: object) => { env: { appos: unknown }; __apposAttach(p: object, i: object): boolean };
  };
  envOf = (origins) => {
    const p = new Probe({}, {});
    p.__apposAttach({}, { app: "did:key:zApp", owner: "simon", version: "1", instance: { className: "Probe", name: "p1", owner: "simon" }, ...(origins ? { origins } : {}) });
    return p.env;
  };
});

const stamped = { "x-appos-user": "ada", "x-appos-roles": "editor" };
const authorizeWith = (env: unknown, httpHeaders: Record<string, string>, clientHeaders: Record<string, string> = {}) =>
  appOSStatewireOptions(env).authorize!({ httpHeaders, clientHeaders });
const refusal = async (p: unknown) => {
  try {
    await p;
  } catch (e) {
    return e instanceof Response ? e.status : `threw ${String(e)}`;
  }
  return "attached";
};

describe("appOSStatewireOptions", () => {
  it("authorizes as the user the platform stamped, with their roles", async () => {
    expect(await authorizeWith(envOf([SHELL]), stamped)).toMatchObject({ identity: "ada", claims: { roles: ["editor"] } });
    // A CLI's attach is the same principal as its person's page: Statewire binds a client id to it.
    expect(await authorizeWith(envOf([SHELL]), { ...stamped, "x-appos-via": "cli" })).toMatchObject({ identity: "ada", claims: { roles: ["editor"] } });
  });

  it("refuses (403) an attach with no stamped user, and never reads a user from the client's first frame", async () => {
    expect(await refusal(authorizeWith(envOf([SHELL]), {}))).toBe(403);
    expect(await refusal(authorizeWith(envOf([SHELL]), {}, stamped))).toBe(403);
    expect(await refusal(authorizeWith(envOf([SHELL]), { authorization: "Bearer x" }))).toBe(403);
  });

  it("lets an Origin in only from the shell's origins", () => {
    const allowed = appOSStatewireOptions(envOf([SHELL])).allowedOrigins as (o: string) => boolean;
    expect(allowed(SHELL)).toBe(true);
    expect(allowed("https://evil.example")).toBe(false);
    expect(allowed("https://abc.apps.auiusercontent.com")).toBe(false);
  });

  it("on a host whose runtime has neither field: the stamped headers, and no origin check (as before)", async () => {
    const old = { appos: { identity: {} } };
    expect(await authorizeWith(old, stamped)).toMatchObject({ identity: "ada", claims: { roles: ["editor"] } });
    expect(await refusal(authorizeWith(old, {}))).toBe(403);
    expect((appOSStatewireOptions(old).allowedOrigins as (o: string) => boolean)("https://evil.example")).toBe(true);
  });
});

describe("Draw's StatewireLiveWorker", () => {
  const Host = resource((restored: unknown) => {
    const [state] = useStatewireState(() => (restored as { n: number } | undefined) ?? { n: 0 });
    const commands = useStatewireCommands({ bump: () => void state.n++ });
    return durable(state, commands);
  });
  class Counter extends StatewireLiveWorker((restored) => Host(restored)) {}

  // A Durable Object's state, enough for statewire: storage, and blockConcurrencyWhile, whose work the runtime finishes
  // before the first request (ready).
  const ctx = () => {
    const data = new Map<string, unknown>();
    const blocked: Promise<unknown>[] = [];
    return {
      ready: () => Promise.all(blocked),
      storage: {
        get: async (k: string) => data.get(k),
        put: async (k: string, v: unknown) => void data.set(k, v),
        delete: async (k: string) => data.delete(k),
        list: async ({ prefix }: { prefix: string }) => new Map([...data].filter(([k]) => k.startsWith(prefix))),
      },
      blockConcurrencyWhile: <T>(fn: () => Promise<T>) => {
        const p = fn();
        blocked.push(p);
        return p;
      },
      acceptWebSocket: () => {},
      getWebSockets: () => [],
    };
  };
  // GET /stream checks the Origin, then authorize, then the client id: 403 is a refusal, 400 got past both checks.
  const stream = async (env: unknown, headers: Record<string, string>) => {
    const state = ctx();
    const counter = new Counter(state as never, env as never);
    await state.ready();
    return counter.fetch(new Request("https://appos.invalid/sw/stream", { headers })) as Promise<Response>;
  };

  it("each LiveWorker checks its own env.appos: the shell's origin with a stamped user passes", async () => {
    expect((await stream(envOf([SHELL]), { ...stamped, origin: SHELL })).status).toBe(400);
    expect((await stream(envOf([SHELL]), stamped)).status).toBe(400);
  });

  it("refuses another origin, and an attach with no stamped user", async () => {
    expect((await stream(envOf([SHELL]), { ...stamped, origin: "https://evil.example" })).status).toBe(403);
    expect((await stream(envOf([SHELL]), { origin: SHELL })).status).toBe(403);
    // Another LiveWorker, on a host with other shell origins, decides by its own.
    expect((await stream(envOf(["https://other.example"]), { ...stamped, origin: SHELL })).status).toBe(403);
  });
});
