// The shell's end of the backend handle: which paths it sends on.
import { describe, expect, it } from "vitest";
import { backendUrl, shellOnly } from "../../src/lib/backend";

const ORIGIN = "https://appos.assistant-ui.workers.dev";
const at = (p: unknown) => backendUrl(p, ORIGIN)?.href;

describe("backend paths", () => {
  it("map into /api/cloud/app/v1 on the shell's own origin", () => {
    expect(at("/actor/cloud-Board-kitchen/sw/stream")).toBe(`${ORIGIN}/api/cloud/app/v1/actor/cloud-Board-kitchen/sw/stream`);
    expect(at("/instance/Notes/_rpc?x=1")).toBe(`${ORIGIN}/api/cloud/app/v1/instance/Notes/_rpc?x=1`);
  });

  it("never leave the backend namespace", () => {
    for (const p of [
      "/../../auth/logout",
      "/%2e%2e/%2e%2e/auth/logout",
      "/.%2e/token",
      "//evil.example/x",
      "https://evil.example/",
      "relative",
      "/\\evil",
      "/a\nb",
      "",
      42,
      null,
    ]) {
      expect(at(p), String(p)).toBeUndefined();
    }
  });
});

describe("the shell's own calls", () => {
  it("never come from an app frame: Delete, Restore, Delete now, Trash, opening a file to the web, and its agents", () => {
    for (const p of ["/trash", "/actor/cloud-Repo-k/_delete", "/actor/cloud-Repo-k/_restore", "/actor/cloud-Repo-k/_purge", "/actor/cloud-Repo-k/_openweb", "/actor/cloud-Repo-k/_openweb?x", "/actor/cloud-Repo-k/_agents"]) {
      expect(shellOnly(p), p).toBe(true);
    }
    for (const p of ["/actor/cloud-Repo-k/_info", "/actor/cloud-Repo-k/openweb", "/actor/cloud-Repo-k/_rpc", "/actors"]) expect(shellOnly(p), p).toBe(false);
  });
});
