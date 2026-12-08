// The terminal's Linux (apps/vscode/src/linux.ts) with unkernel stood in for: it boots once, at the first terminal,
// tells that terminal what it's doing, and says when the data disk was left out. unkernel itself needs a browser.
import { beforeEach, describe, expect, it, vi } from "vitest";

const kernel = { skippedDisks: [] as { reason: string }[], exited: new Promise(() => {}), spawn: vi.fn(async () => ({ shell: true })) };
const boots: unknown[] = [];
vi.mock("unkernel", () => ({ createKernel: async (options: unknown) => (boots.push(options), kernel) }));

beforeEach(() => {
  boots.length = 0;
  kernel.skippedDisks = [];
  vi.stubGlobal("location", new URL("http://app.localhost/"));
  vi.stubGlobal("fetch", async () => new Response(new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0])));
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("the terminal's Linux", () => {
  it("boots once, at the first terminal, from the bundle's image with the data disk, and opens each shell in /workspace", async () => {
    const { linuxShells } = await import("../../apps/vscode/src/linux");
    const spawn = linuxShells({} as IDBDatabase, "/W", () => {});
    const said: string[] = [];
    await spawn({ cols: 80, rows: 24 }, (text) => said.push(text));
    await spawn({ cols: 100, rows: 30 }, (text) => said.push(text));
    expect(said).toEqual(["Starting Linux…\r\n"]);
    expect(boots).toHaveLength(1);
    expect(boots[0]).toMatchObject({
      distro: { kind: "http", url: "http://app.localhost/linux/vscode.erofs", readOnly: true },
      disks: [{ kind: "data", backend: "opfs", optional: true }],
    });
    expect(kernel.spawn).toHaveBeenLastCalledWith(undefined, undefined, { cols: 100, rows: 30, cwd: "/workspace" });
  });

  it("says when the data disk was left out", async () => {
    kernel.skippedDisks = [{ reason: "another window has it" }];
    vi.resetModules();
    const { linuxShells } = await import("../../apps/vscode/src/linux");
    const said: string[] = [];
    await linuxShells({} as IDBDatabase, "/W", () => {})({ cols: 80, rows: 24 }, (text) => said.push(text));
    expect(said.at(-1)).toBe("Changes outside /workspace won't be kept: another window has it\r\n");
  });
});
