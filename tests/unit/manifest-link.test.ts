// appOS finds an app's manifest as the web does: only where its primary document's <link rel="manifest"> points.
import { describe, expect, it } from "vitest";
import { packFiles } from "../../src/lib/pack";
import { ManifestError, readManifest } from "../../src/lib/swbn/manifest";

const page = (head: string) => ({ path: "/index.html", body: `<!doctype html><html><head>${head}<title>T</title></head></html>` });
const json = (path: string, m: unknown) => ({ path, body: JSON.stringify(m) });

describe("readManifest", () => {
  it("reads the manifest the page links, relative to the page, and no other", () => {
    const wbn = packFiles([
      page('<link rel="manifest" href="app/site.json">'),
      json("/app/site.json", { name: "T", version: "2.0.0" }),
      json("/manifest.webmanifest", { name: "T", version: "1.0.0" }),
    ]);
    expect(readManifest(wbn).version).toBe("2.0.0");
  });

  it("refuses a page that links none, even beside /manifest.webmanifest or /manifest.json", () => {
    for (const path of ["/manifest.webmanifest", "/manifest.json"]) {
      const wbn = packFiles([page(""), json(path, { name: "T" })]);
      expect(() => readManifest(wbn)).toThrow(ManifestError);
      expect(() => readManifest(wbn)).toThrow('links no web app manifest (<link rel="manifest">)');
    }
  });

  it("refuses a link to a file the bundle doesn't have, or one that isn't a JSON object", () => {
    expect(() => readManifest(packFiles([page('<link rel="manifest" href="/m.json">')]))).toThrow("at /m.json, which the bundle doesn't have");
    expect(() => readManifest(packFiles([page('<link rel="manifest" href="/m.json">'), { path: "/m.json", body: "{" }]))).toThrow("is not JSON");
    expect(() => readManifest(packFiles([page('<link rel="manifest" href="/m.json">'), json("/m.json", [1])]))).toThrow("not a JSON object");
  });
});
