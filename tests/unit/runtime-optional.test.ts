// env.appos pieces a host may not offer are absent (undefined), never present-and-throwing: blobs and host.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { backendModules } from "../../cloud/runtime";

const dir = mkdtempSync(join(tmpdir(), "appos-runtime-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Appos = {
  blobs?: { head(key: string): Promise<unknown> };
  host?: { call(name: string, payload?: unknown): Promise<unknown> };
};
type Wrapped = new (ctx: unknown, env: object) => { appos(): Appos; __apposAttach(platform: object, info: object): boolean };

async function liveWorker(platform: object, info: object) {
  const mods = backendModules("export class Thing { constructor(ctx, env) { this.env = env; } appos() { return this.env.appos; } }", ["Thing"]);
  const sub = mkdtempSync(join(dir, "m-"));
  for (const [name, mod] of Object.entries(mods)) writeFileSync(join(sub, name), (mod as { js: string }).js);
  const { Thing } = (await import(/* @vite-ignore */ pathToFileURL(join(sub, "appos.js")).href)) as { Thing: Wrapped };
  const a = new Thing({}, {});
  a.__apposAttach(platform, { app: "did:key:x", owner: "u", version: "1", instance: { className: "Thing", name: "a", owner: "u" }, ...info });
  return a.appos();
}

describe("what a host may not offer", () => {
  it("blobs: there with the host's blob calls, undefined without", async () => {
    expect((await liveWorker({}, {})).blobs).toBeUndefined();
    const withBlobs = await liveWorker({ blobPut() {}, blobHead: async (key: string) => ({ key }) }, {});
    expect(await withBlobs.blobs!.head("a")).toEqual({ key: "a" });
  });

  it("host: there only when the host says so at attach and answers hostCall", async () => {
    const calls: unknown[] = [];
    const platform = { hostCall: async (name: string, payload: unknown) => (calls.push([name, payload]), { ok: true }) };
    // A platform that would answer anything (an RPC stub) but didn't say it offers calls: absent.
    expect((await liveWorker(platform, {})).host).toBeUndefined();
    expect((await liveWorker({}, { hostCalls: true })).host).toBeUndefined();
    const appos = await liveWorker(platform, { hostCalls: true });
    expect(await appos.host!.call("board.stepAnswer", { step: "s1" })).toEqual({ ok: true });
    expect(await appos.host!.call("ping")).toEqual({ ok: true });
    expect(calls).toEqual([["board.stepAnswer", { step: "s1" }], ["ping", null]]);
    expect(() => appos.host!.call("" as string)).toThrow(/name is a string/);
  });
});
