// App Store uploads in the dashboard (dashboard/store-uploads.ts): which paths are a catalog app's feed or bundle,
// and the feed with uploaded builds added.
import { describe, expect, it } from "vitest";
import { catalogFile, feedPath, topBuild, uploadSrc, withUploads } from "../../dashboard/store-uploads.ts";

const BOARD = "did:web:assistant-ui.com:apps:board";
const hash = (c: string) => c.repeat(128);

describe("catalog paths", () => {
  it("finds an app's feed and bundle by path, as the static assets resolve it", () => {
    expect(catalogFile("/apps/board/did-web/updates.json")).toEqual({ did: BOARD, kind: "feed" });
    expect(catalogFile("/apps/Board/did-web//board.swbn")).toEqual({ did: BOARD, kind: "bundle" });
    expect(catalogFile("/apps/board/did-web/board-0.0.298-298.swbn")).toBeUndefined();
    expect(catalogFile("/apps/catalog.json")).toBeUndefined();
    expect(feedPath(BOARD)).toBe("/apps/board/did-web/updates.json");
    expect(feedPath("did:web:example.com:apps:other")).toBeUndefined();
  });
});

describe("withUploads", () => {
  const committed = {
    versions: [
      { version: "0.0.298", build: 298, src: "board-0.0.298-298.swbn", hash: hash("a") },
      { version: "0.0.297", build: 297, src: "board-0.0.297-297.swbn", hash: hash("b") },
    ],
  };

  it("lists uploads first, newest build first, by hash from the cloud", () => {
    const feed = withUploads(committed, [{ version: "0.0.300", build: 300, hash: hash("d") }, { version: "0.0.299", build: 299, hash: hash("c") }], BOARD);
    expect(feed.versions.map((v) => v.build)).toEqual([300, 299, 298, 297]);
    expect(feed.versions[0]).toEqual({ version: "0.0.300", build: 300, src: uploadSrc(BOARD, hash("d")), hash: hash("d") });
    expect(uploadSrc(BOARD, hash("d"))).toBe(`/api/cloud/bundles/did%3Aweb%3Aassistant-ui.com%3Aapps%3Aboard/${hash("d")}`);
    expect(topBuild(feed)).toBe(300);
  });

  it("an upload replaces the committed entry of its build; a committed build above the uploads stays first", () => {
    const feed = withUploads(committed, [{ version: "0.0.297", build: 297, hash: hash("b") }], BOARD);
    expect(feed.versions.map((v) => [v.build, v.src])).toEqual([
      [298, "board-0.0.298-298.swbn"],
      [297, uploadSrc(BOARD, hash("b"))],
    ]);
  });

  it("no uploads is the committed feed as it is", () => {
    expect(withUploads(committed, [], BOARD)).toBe(committed);
    expect(topBuild(committed)).toBe(298);
    expect(topBuild({ versions: [] })).toBe(0);
    expect(topBuild({ versions: [{ build: "9" }] })).toBe(0);
  });
});
