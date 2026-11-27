// The Share sheet's one link control over a file's links (src/lib/share-access.ts).
import { describe, expect, it } from "vitest";
import { accessChange, initials, linkAccess, linkToCopy, type ShareLinkRow } from "../../src/lib/share-access";

const link = (id: string, role: "editor" | "viewer", at: number, state: ShareLinkRow["state"] = "live", key: string | null = `k-${id}`): ShareLinkRow => ({
  id,
  role,
  at,
  expiresAt: at + 7 * 86400_000,
  state,
  ...(key ? { key } : {}),
});

describe("linkAccess", () => {
  it("is the broadest live link's role, or none", () => {
    expect(linkAccess([])).toBe("none");
    expect(linkAccess([link("a", "editor", 1, "revoked"), link("b", "viewer", 2, "expired")])).toBe("none");
    expect(linkAccess([link("a", "viewer", 1)])).toBe("viewer");
    expect(linkAccess([link("a", "viewer", 1), link("b", "editor", 2)])).toBe("editor");
  });
});

describe("linkToCopy", () => {
  it("is the newest live link of the role with a key", () => {
    const links = [link("old", "editor", 1), link("new", "editor", 3), link("gone", "editor", 4, "revoked"), link("v", "viewer", 5), link("keyless", "editor", 6, "live", null)];
    expect(linkToCopy(links, "editor")?.id).toBe("new");
    expect(linkToCopy(links, "viewer")?.id).toBe("v");
    expect(linkToCopy(links, "none")).toBeUndefined();
  });
});

describe("accessChange", () => {
  const both = [link("e", "editor", 1), link("v", "viewer", 2), link("x", "editor", 3, "revoked")];
  it("only people added: revokes every live link", () => {
    expect(accessChange(both, "none")).toEqual({ revoke: ["e", "v"] });
    expect(accessChange([], "none")).toEqual({ revoke: [] });
  });
  it("can view: revokes the editor links, keeps or makes a viewer link", () => {
    expect(accessChange(both, "viewer")).toEqual({ revoke: ["e"] });
    expect(accessChange([link("e", "editor", 1)], "viewer")).toEqual({ revoke: ["e"], make: "viewer" });
    expect(accessChange([], "viewer")).toEqual({ revoke: [], make: "viewer" });
  });
  it("can edit: keeps viewer links (they give less), makes an editor link when none is live", () => {
    expect(accessChange([link("v", "viewer", 1)], "editor")).toEqual({ revoke: [], make: "editor" });
    expect(accessChange(both, "editor")).toEqual({ revoke: [] });
  });
});

describe("initials", () => {
  it("takes the first and last word's first letter", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("Ada King Lovelace")).toBe("AL");
    expect(initials("ada")).toBe("A");
    expect(initials("@ada")).toBe("A");
    expect(initials("  ")).toBe("?");
    expect(initials("émile zola")).toBe("ÉZ");
  });
});
