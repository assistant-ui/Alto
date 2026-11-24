import { describe, expect, it } from "vitest";
import { LINK_TTL_MS, keyHash, linkForKey, linkKey, linkState, liveLinks, lowered, makeLink, type Link } from "../../cloud/acl";

describe("share links (cloud/acl.ts)", () => {
  it("a new link lives 7 days, keeps only its key's hash, and its key comes back from the secret and its id", async () => {
    const { link, key } = await makeLink("secret", "editor", "alice", 1000);
    expect(link).toMatchObject({ role: "editor", by: "alice", at: 1000, expiresAt: 1000 + LINK_TTL_MS });
    expect(JSON.stringify(link)).not.toContain(key);
    expect(link.keyHash).toBe(await keyHash(key));
    expect(await linkKey("secret", link.id)).toBe(key);
    expect(await linkKey("other", link.id)).not.toBe(key);
    expect(key).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it("a rotation keeps the old link's role and lifetime; a link from before links stays without expiry", async () => {
    const old: Link = { id: "x", role: "viewer", keyHash: "", by: "a", at: 0, expiresAt: 3 * 86400_000 };
    expect((await makeLink("s", "viewer", "a", 10_000, old)).link.expiresAt).toBe(10_000 + 3 * 86400_000);
    expect((await makeLink("s", "viewer", "a", 10_000, { ...old, expiresAt: null })).link.expiresAt).toBeNull();
  });

  it("state: revoked wins, then expired, else live; only live ones count", () => {
    const l: Link = { id: "x", role: "editor", keyHash: "", by: "a", at: 0, expiresAt: 100 };
    expect(linkState(l, 99)).toBe("live");
    expect(linkState(l, 100)).toBe("expired");
    expect(linkState({ ...l, revokedAt: 50 }, 10)).toBe("revoked");
    expect(linkState({ ...l, expiresAt: null }, 1e15)).toBe("live");
    expect(liveLinks({ x: l, y: { ...l, id: "y", revokedAt: 1 } }, 0).map((x) => x.id)).toEqual(["x"]);
  });

  it("finds the link a key opens by hash; an unknown or empty key opens none", async () => {
    const a = await makeLink("s", "editor", "o", 0);
    const b = await makeLink("s", "viewer", "o", 0);
    const links = { [a.link.id]: a.link, [b.link.id]: b.link };
    expect((await linkForKey(links, b.key))?.id).toBe(b.link.id);
    expect(await linkForKey(links, "nope")).toBeUndefined();
    expect(await linkForKey(links, "")).toBeUndefined();
  });

  it("only editor to viewer is a lower role", () => {
    expect(lowered("editor", "viewer")).toBe(true);
    expect(lowered("viewer", "editor")).toBe(false);
    expect(lowered(undefined, "viewer")).toBe(false);
  });
});
