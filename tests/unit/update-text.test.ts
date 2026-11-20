// The "Update to join" sheet (packages/appos-client): never "Draw undefined".
import { describe, expect, it } from "vitest";
import { releaseText, updateRequiredText } from "../../packages/appos-client/src/update-text";

describe("update-required text", () => {
  it("names the version and build the actor runs", () => {
    expect(updateRequiredText("Draw", { version: "0.0.1", build: 3, hash: "ab" })).toBe("This actor runs Draw 0.0.1 (3). Update to join.");
    expect(updateRequiredText("Draw", { version: "2.0.0" })).toBe("This actor runs Draw 2.0.0. Update to join.");
    expect(updateRequiredText("Draw", { build: 4 })).toBe("This actor runs Draw build 4. Update to join.");
  });

  it("never prints a missing version", () => {
    for (const details of [{}, { version: undefined }, { version: null }, { version: "" }, { version: 3 }, { build: 0 }, { build: "3" }]) {
      const text = updateRequiredText("Draw", details as Record<string, unknown>);
      expect(text).toBe("This actor needs a newer Draw. Update to join.");
      expect(text).not.toMatch(/undefined|null/);
    }
    expect(releaseText({})).toBeUndefined();
  });
});
