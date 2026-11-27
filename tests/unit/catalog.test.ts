// The App Store's catalog (src/lib/catalog.ts, public/apps/catalog.json).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCatalog } from "../../src/lib/catalog";
import { parseSignedBundle } from "../../src/lib/swbn/integrity";
import { readManifest } from "../../src/lib/swbn/manifest";
import { parseUpdateManifest, pickUpdate } from "../../src/lib/swbn/updates";

const BASE = "https://appos.assistant-ui.workers.dev/apps/catalog.json";
const DOCS = "did:web:simonfarshid.com:apps:docs";

describe("parseCatalog", () => {
  it("resolves URLs against the catalog", () => {
    const [app] = parseCatalog(
      { apps: [{ id: DOCS, name: "Docs", description: "Pages.", icon: "docs/icon.svg", publisher: "simonfarshid.com", feed: "docs/updates.json", bundle: "docs/docs.swbn" }] },
      BASE,
    );
    expect(app).toEqual({
      id: DOCS,
      name: "Docs",
      description: "Pages.",
      icon: "https://appos.assistant-ui.workers.dev/apps/docs/icon.svg",
      publisher: "simonfarshid.com",
      feed: "https://appos.assistant-ui.workers.dev/apps/docs/updates.json",
      bundle: "https://appos.assistant-ui.workers.dev/apps/docs/docs.swbn",
    });
  });

  it("skips entries without a valid DID, name or bundle, and repeats", () => {
    const apps = parseCatalog(
      {
        apps: [
          { id: "not-a-did", name: "Bad", bundle: "a.swbn" },
          { id: DOCS, bundle: "a.swbn" },
          { id: DOCS, name: "No bundle" },
          { id: DOCS, name: "Docs", bundle: "javascript:alert(1)" },
          { id: DOCS, name: "Docs", bundle: "docs.swbn" },
          { id: DOCS, name: "Again", bundle: "again.swbn" },
          null,
          "x",
        ],
      },
      BASE,
    );
    expect(apps.map((a) => a.name)).toEqual(["Docs"]);
    // Missing fields get defaults; a bad icon is dropped.
    expect(apps[0]).toMatchObject({ description: "", publisher: DOCS });
    expect(apps[0].icon).toBeUndefined();
  });

  it("throws on a file that is not a catalog", () => {
    expect(() => parseCatalog(null, BASE)).toThrow();
    expect(() => parseCatalog([], BASE)).toThrow();
    expect(() => parseCatalog({ apps: {} }, BASE)).toThrow();
  });
});

describe("public/apps/catalog.json", () => {
  const PUBLIC = resolve(import.meta.dirname, "../../public");
  const apps = parseCatalog(JSON.parse(readFileSync(resolve(PUBLIC, "apps/catalog.json"), "utf8")), BASE);
  const local = (url: string) => resolve(PUBLIC, new URL(url).pathname.slice(1));

  it("lists Docs, Draw, Riff, Markdown, Files, Lightbox, CodeStorage, Indexical, Board and Harvest", () => {
    expect(apps.map((a) => a.name)).toEqual(["Docs", "Draw", "Riff", "Markdown", "Files", "Lightbox", "CodeStorage", "Indexical", "Board", "Harvest"]);
  });

  for (const app of apps) {
    it(`${app.name}: the bundle is signed as its DID and follows its feed`, () => {
      const signed = parseSignedBundle(new Uint8Array(readFileSync(local(app.bundle))));
      expect(signed.webBundleId).toBe(app.id);
      const manifest = readManifest(signed.bundle);
      expect(manifest.update).toBe(app.feed);
      expect(app.icon && existsSync(local(app.icon))).toBe(true);
      // The bundle is the feed's newest build, so adding never starts behind.
      const feed = parseUpdateManifest(JSON.parse(readFileSync(local(app.feed!), "utf8")), app.feed!);
      const newest = pickUpdate(feed, undefined)!;
      expect(readFileSync(local(app.bundle)).equals(readFileSync(local(newest.src)))).toBe(true);
      expect(app.description.length).toBeGreaterThan(0);
      // An extension picks the app whose CLI an address serves (docs/cli.md): it is the bundle's own.
      if (app.extension) expect(manifest.extension).toBe(app.extension);
    });
  }

  it("names an extension at most once", () => {
    const named = apps.flatMap((a) => (a.extension ? [a.extension] : []));
    expect(new Set(named).size).toBe(named.length);
    expect(apps.find((a) => a.name === "Board")?.extension).toBe("board");
  });
});
