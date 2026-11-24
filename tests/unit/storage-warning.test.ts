// A live file's owner hears once that it is filling, at 80% of its quota, and again only after it went back under 70%.
import { describe, expect, it } from "vitest";
import { STORAGE_WARN, STORAGE_WARN_CLEAR, storageWarning } from "../../cloud/storage-warning";

const MB = 1 << 20;

describe("storage warning", () => {
  it("warns once at 80% and stays quiet until the file is back under 70%", () => {
    expect(STORAGE_WARN).toBe(0.8);
    expect(STORAGE_WARN_CLEAR).toBe(0.7);
    expect(storageWarning(200 * MB, 256 * MB, false)).toBeNull();
    expect(storageWarning(205 * MB, 256 * MB, false)).toBe("warn");
    expect(storageWarning(300 * MB, 256 * MB, false)).toBe("warn");
    // Warned: nothing more while it stays high, even over the quota.
    expect(storageWarning(210 * MB, 256 * MB, true)).toBeNull();
    expect(storageWarning(300 * MB, 256 * MB, true)).toBeNull();
    expect(storageWarning(190 * MB, 256 * MB, true)).toBeNull();
    // Back under 70%: the next climb warns again.
    expect(storageWarning(170 * MB, 256 * MB, true)).toBe("clear");
  });
});
