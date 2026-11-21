import { describe, expect, it, vi } from "vitest";
import { externalUrl, openExternal } from "../../src/lib/external-link";

describe("appos.openExternal", () => {
  it("takes https, and http only on loopback", () => {
    expect(externalUrl("https://claude.com/cai/oauth/authorize?x=1")).toBe("https://claude.com/cai/oauth/authorize?x=1");
    expect(externalUrl("http://localhost:3000/a")).toBe("http://localhost:3000/a");
    for (const bad of ["http://example.com/", "javascript:alert(1)", "data:text/html,x", "blob:https://a/b", "file:///etc", "nope", 42, undefined]) {
      expect(externalUrl(bad)).toBeUndefined();
    }
  });
  it("opens a fresh top-level page with no opener and no referrer", () => {
    const open = vi.fn();
    expect(openExternal("https://claude.ai/", open as never)).toBe(true);
    expect(open).toHaveBeenCalledWith("https://claude.ai/", "_blank", "noopener,noreferrer");
    expect(openExternal("javascript:alert(1)", open as never)).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
