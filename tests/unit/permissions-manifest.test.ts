import { describe, expect, it } from "vitest";
import { BASE_FRAME_ALLOW, frameAllow, parsePermissions } from "../../src/lib/swbn/manifest";

describe("appos.permissions", () => {
  it("keeps known names once and ignores the rest", () => {
    expect(parsePermissions(["local-network", "camera", "local-network", 3])).toEqual(["local-network"]);
    expect(parsePermissions(["camera"])).toBeUndefined();
    expect(parsePermissions("local-network")).toBeUndefined();
    expect(parsePermissions(undefined)).toBeUndefined();
  });

  it("delegates local-network as Chrome's local-network-access feature", () => {
    expect(frameAllow(["local-network"])).toEqual(["local-network-access"]);
    expect(frameAllow(undefined)).toEqual([]);
  });

  it("gives every frame copying and the screen wake lock, never the mic by default", () => {
    expect(BASE_FRAME_ALLOW).toContain("clipboard-write");
    expect(BASE_FRAME_ALLOW).toContain("screen-wake-lock");
    expect(BASE_FRAME_ALLOW).not.toContain("microphone");
  });
});
