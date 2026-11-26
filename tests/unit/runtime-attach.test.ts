// A facet the runtime started again on its own (its isolate evicted, an abort) has nothing attached, under a supervisor
// that attached the one before. Where the host attaches before every call (the cloud: attachFirst), such a call is
// refused before any app code runs, with FACET_UNATTACHED, for the host to attach it and call again. Elsewhere it runs
// as it always did.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { FACET_UNATTACHED, backendModules, isUnattached } from "../../cloud/runtime";

const dir = mkdtempSync(join(tmpdir(), "appos-attach-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const APP = `export class Thing {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.ran = []; }
  fetch(request) { this.ran.push("fetch"); return new Response(this.env.appos.instance.name); }
  name() { this.ran.push("rpc"); return this.env.appos.instance.name; }
  onSchedule() { this.ran.push("schedule"); }
  onUpgrade() { this.ran.push("upgrade"); }
  onAccess() { this.ran.push("access"); }
  onWebhook() { this.ran.push("webhook"); return new Response("hook"); }
}`;

type Wrapped = {
  ran: string[];
  fetch(request: Request): Promise<Response>;
  __apposAttach(platform: object, info: object): boolean;
  __apposRpc(method: string, args: unknown[], caller?: object): Promise<unknown>;
  __apposScheduled(id: string, data: unknown, info?: object): Promise<boolean>;
  __apposUpgrade(from: string, to: string): Promise<boolean>;
  __apposAccess(event: object): Promise<boolean>;
};

async function facet(attachFirst: boolean): Promise<Wrapped> {
  const sub = mkdtempSync(join(dir, "m-"));
  for (const [name, mod] of Object.entries(backendModules(APP, ["Thing"], { attachFirst }))) writeFileSync(join(sub, name), mod.js);
  const { Thing } = (await import(/* @vite-ignore */ pathToFileURL(join(sub, "appos.js")).href)) as { Thing: new (ctx: object, env: object) => Wrapped };
  return new Thing({}, {});
}
const INFO = { app: "did:key:x", owner: "u", version: "1", instance: { className: "Thing", name: "t1", owner: "u" } };
const run = (f: Wrapped) => [
  () => f.fetch(new Request("https://actor.invalid/")),
  () => f.fetch(new Request("https://actor.invalid/_webhook", { method: "POST", headers: { "x-appos-webhook": "1" } })),
  () => f.__apposRpc("name", []),
  () => f.__apposScheduled("s1", null),
  () => f.__apposUpgrade("1", "2"),
  () => f.__apposAccess({ type: "granted", user: "v" }),
];

describe("a call into a facet with nothing attached", () => {
  it("is refused before any app code runs where the host attaches first, and runs once attached", async () => {
    const f = await facet(true);
    for (const call of run(f)) {
      let error: unknown;
      try {
        await call();
      } catch (e) {
        error = e;
      }
      expect(isUnattached(error)).toBe(true);
    }
    expect(f.ran).toEqual([]);
    f.__apposAttach({}, INFO);
    expect(await (await f.fetch(new Request("https://actor.invalid/"))).text()).toBe("t1");
    expect(await f.__apposRpc("name", [])).toBe("t1");
    for (const call of run(f).slice(1)) await call();
    expect(f.ran).toEqual(["fetch", "rpc", "webhook", "rpc", "schedule", "upgrade", "access"]);
  });

  it("runs as it is where the host may call before attaching: only env.appos itself says it isn't ready", async () => {
    const f = await facet(false);
    await expect(f.__apposScheduled("s1", null)).resolves.toBe(true);
    expect(f.ran).toEqual(["schedule"]);
    await expect(f.__apposRpc("name", [])).rejects.toThrow("env.appos.instance is ready once the first request arrives.");
  });

  it("tells the refusal by its message, whatever carried it", () => {
    expect(isUnattached(new Error(FACET_UNATTACHED))).toBe(true);
    expect(isUnattached(`Error: ${FACET_UNATTACHED}`)).toBe(true);
    expect(isUnattached(new Error("env.appos is ready once the first request arrives, not in the constructor."))).toBe(false);
  });
});
