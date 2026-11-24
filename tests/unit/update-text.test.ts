// The "Update to join" sheet (packages/appos-client): never "Draw undefined".
import { describe, expect, it } from "vitest";
import { releaseText, updateRequiredText, upgradeSheet } from "../../packages/appos-client/src/update-text";

describe("update-required text", () => {
  it("names the version and build the LiveWorker runs", () => {
    expect(updateRequiredText("Draw", { version: "0.0.1", build: 3, hash: "ab" })).toBe("This live file runs Draw 0.0.1 (3). Update to join.");
    expect(updateRequiredText("Draw", { version: "2.0.0" })).toBe("This live file runs Draw 2.0.0. Update to join.");
    expect(updateRequiredText("Draw", { build: 4 })).toBe("This live file runs Draw build 4. Update to join.");
  });

  it("never prints a missing version", () => {
    for (const details of [{}, { version: undefined }, { version: null }, { version: "" }, { version: 3 }, { build: 0 }, { build: "3" }]) {
      const text = updateRequiredText("Draw", details as Record<string, unknown>);
      expect(text).toBe("This live file needs a newer Draw. Update to join.");
      expect(text).not.toMatch(/undefined|null/);
    }
    expect(releaseText({})).toBeUndefined();
  });
});

describe("upgrade sheet", () => {
  const details = { running: "0.0.23", runningBuild: 23, requested: "0.0.24", requestedBuild: 24 };
  const msg = "This live file runs 0.0.23 (23); its owner must approve 0.0.24 (24).";

  it("gives the owner Approve and Deny", () => {
    expect(upgradeSheet("Board", "upgrade-pending", msg, { ...details, canApprove: true })).toEqual({
      title: "Update Board?",
      text: "This file runs Board 0.0.23 (23). Approve 0.0.24 (24) to update it for everyone.",
      actions: ["deny", "approve"],
    });
    expect(upgradeSheet("Board", "upgrade-denied", msg, { ...details, canApprove: true }).actions).toEqual(["approve"]);
  });

  it("tells anyone else to wait for the owner, with nothing to press", () => {
    expect(upgradeSheet("Board", "upgrade-pending", msg, { ...details, canApprove: false })).toEqual({
      title: "Waiting for the owner",
      text: msg,
      actions: [],
    });
    expect(upgradeSheet("Board", "upgrade-denied", "declined", details).title).toBe("Update declined");
  });
});
