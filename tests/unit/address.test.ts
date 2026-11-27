// A file's address and git at it (src/lib/address.ts): what the dashboard sends to the cloud as git, and what it
// leaves for the SPA and its other routes.
import { describe, expect, it } from "vitest";
import { addressPath, parseGitAddress } from "../../src/lib/address";
import { ROOT, Tree, type Sql } from "../../cloud/drive";
import { DatabaseSync } from "node:sqlite";

describe("addressPath", () => {
  it("percent-encodes each part, so spaces and slashes in names stay in their segment", () => {
    expect(addressPath("simon", ["New repository"])).toBe("/simon/New%20repository");
    expect(addressPath("simon", ["My Work", "Café", "a+b#c?d"])).toBe("/simon/My%20Work/Caf%C3%A9/a%2Bb%23c%3Fd");
  });
});

describe("parseGitAddress", () => {
  it("takes git's three smart HTTP routes under <address>.git", () => {
    expect(parseGitAddress("/simon/new-repository.git/info/refs")).toEqual({ handle: "simon", segments: ["new-repository"], route: "/info/refs" });
    expect(parseGitAddress("/simon/Work/repo.git/git-upload-pack")).toEqual({ handle: "simon", segments: ["Work", "repo"], route: "/git-upload-pack" });
    expect(parseGitAddress("/simon/repo.git/git-receive-pack")?.route).toBe("/git-receive-pack");
  });

  it("decodes folders and names with spaces; .git comes off the last name only", () => {
    expect(parseGitAddress("/simon/My%20Work/New%20repository.git/info/refs")?.segments).toEqual(["My Work", "New repository"]);
    expect(parseGitAddress("/simon/a.git/b.git/info/refs")?.segments).toEqual(["a.git", "b"]);
    // A name that ends in .git itself: its address plus .git.
    expect(parseGitAddress("/simon/old.git.git/info/refs")?.segments).toEqual(["old.git"]);
    // The display extension stays for the resolver, which drops it as for any address.
    expect(parseGitAddress("/simon/plan.repo.git/info/refs")?.segments).toEqual(["plan.repo"]);
  });

  it("reads the handle as an address does: any case, an @ allowed", () => {
    expect(parseGitAddress("/Simon/repo.git/info/refs")?.handle).toBe("simon");
    expect(parseGitAddress("/%40simon/repo.git/info/refs")?.handle).toBe("simon");
  });

  it("leaves everything else alone: other routes, no name, reserved or bad handles, bad encoding, empty segments", () => {
    for (const p of [
      "/simon/repo",
      "/simon/repo.git",
      "/simon/repo.git/",
      "/simon/repo.git/HEAD",
      "/simon/repo.git/objects/info/packs",
      "/simon/repo.git/info/refs/x",
      "/simon/repo/info/refs",
      "/simon.git/info/refs",
      "/simon/.git/info/refs",
      "/simon//repo.git/info/refs",
      "/api/repo.git/info/refs",
      "/apps/codestorage/x.git/info/refs",
      "/assets/x.git/git-upload-pack",
      "/-bad/repo.git/info/refs",
      "/simon/%E0%A4%A.git/info/refs",
      "/simon/repo.GIT/info/refs",
      `/simon/${"d/".repeat(70)}repo.git/info/refs`,
    ]) {
      expect(parseGitAddress(p), p).toBeUndefined();
    }
  });

  it("names the file the resolver finds: with or without the display extension, case aside, never one in Trash", () => {
    const db = new DatabaseSync(":memory:");
    const sql: Sql = {
      exec: (q, ...b) => {
        const rows = db.prepare(q).all(...(b as never[])) as Record<string, unknown>[];
        return { toArray: () => rows };
      },
    };
    const tree = new Tree(sql);
    const work = tree.mkdir("Work", ROOT, 1);
    tree.add("did:x", "cloud-Repo-a", "New repository", 1, work.id);
    tree.add("did:x", "cloud-Repo-b", "old.git", 2);
    const at = (p: string) => tree.resolve(parseGitAddress(p)!.segments);
    expect(at("/simon/Work/New%20repository.git/info/refs")?.id).toBe("cloud-Repo-a");
    expect(at("/simon/work/new%20repository.repo.git/info/refs")?.id).toBe("cloud-Repo-a");
    expect(at("/simon/old.git.git/info/refs")?.id).toBe("cloud-Repo-b");
    expect(at("/simon/Work/New-repository.git/info/refs")).toBeUndefined();
    tree.trash("did:x", "cloud-Repo-a", 3);
    expect(at("/simon/Work/New%20repository.git/info/refs")).toBeUndefined();
  });
});
