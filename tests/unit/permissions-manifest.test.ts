import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { resetDb } from "../../src/lib/db";
import { answerPrompt, askDeclared, currentPrompt, frameAllowFor, grantsOf } from "../../src/lib/permissions";
import { BASE_FRAME_ALLOW, frameAllow, parsePermissions } from "../../src/lib/swbn/manifest";

const yes = () => true;
const no = () => false;

describe("appos.permissions", () => {
  it("keeps known names once and ignores the rest", () => {
    expect(parsePermissions(["local-network", "camera", "local-network", 3])).toEqual(["local-network"]);
    expect(parsePermissions(["camera"])).toBeUndefined();
    expect(parsePermissions("local-network")).toBeUndefined();
    expect(parsePermissions(undefined)).toBeUndefined();
  });

  it("delegates local-network as Chrome's local-network-access feature", () => {
    expect(frameAllow(["local-network"], no)).toEqual(["local-network-access"]);
    expect(frameAllow(undefined, yes)).toEqual([]);
  });

  it("delegates a declared clipboard-read, which every frame doesn't get, only once the clipboard is allowed", () => {
    expect(parsePermissions(["clipboard-read", "clipboard-write"])).toEqual(["clipboard-read"]);
    expect(frameAllow(["clipboard-read", "local-network"], no)).toEqual(["local-network-access"]);
    expect(frameAllow(["clipboard-read", "local-network"], (cap) => cap === "clipboard")).toEqual(["clipboard-read", "local-network-access"]);
    expect(BASE_FRAME_ALLOW).not.toContain("clipboard-read");
  });

  it("gives every frame copying and the screen wake lock, never the mic by default", () => {
    expect(BASE_FRAME_ALLOW).toContain("clipboard-write");
    expect(BASE_FRAME_ALLOW).toContain("screen-wake-lock");
    expect(BASE_FRAME_ALLOW).not.toContain("microphone");
  });
});

describe("the clipboard grant", () => {
  const app = { bundleId: "did:key:z6MkVSCode", name: "VS Code", key: "vscode" };

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    resetDb();
  });

  it("puts clipboard-read on the frame only for an app that declared it and was allowed it", () => {
    expect(frameAllowFor(["clipboard-read"], {})).not.toContain("clipboard-read");
    expect(frameAllowFor(["clipboard-read"], { clipboard: "denied" })).not.toContain("clipboard-read");
    expect(frameAllowFor(undefined, { clipboard: "granted" })).not.toContain("clipboard-read");
    expect(frameAllowFor(["clipboard-read"], { clipboard: "granted" }).split("; ")).toEqual([...BASE_FRAME_ALLOW, "clipboard-read"]);
    expect(frameAllowFor(undefined, { microphone: "granted" }).split("; ")).toEqual([...BASE_FRAME_ALLOW, "microphone"]);
  });

  it("asks once per app that declares clipboard-read, and keeps the answer by DID", async () => {
    askDeclared({ ...app, bundleId: "did:key:z6MkOther" }, ["local-network"]);
    askDeclared(app, ["clipboard-read"]);
    await expect.poll(() => currentPrompt()?.cap).toBe("clipboard");
    expect(currentPrompt()?.did).toBe(app.bundleId);
    answerPrompt(currentPrompt()!.id, "granted");
    await expect.poll(() => grantsOf(app.bundleId)).toEqual({ clipboard: "granted" });
    expect(currentPrompt()).toBeUndefined();
    expect(frameAllowFor(["clipboard-read"], await grantsOf(app.bundleId))).toContain("clipboard-read");

    askDeclared(app, ["clipboard-read"]);
    await new Promise((r) => setTimeout(r, 20));
    expect(currentPrompt()).toBeUndefined();
    expect(await grantsOf("did:key:z6MkOther")).toEqual({});
  });
});
