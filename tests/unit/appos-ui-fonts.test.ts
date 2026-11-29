// appos-ui's fonts at /__appos/fonts/ (packages/appos-ui/vite.js): signed apps name these files for good, so each
// served name stays, with the same bytes. A new file comes under a new name and is added here; none is ever removed
// or changed.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apposUiFontFiles } from "appos-ui/vite";

const pkg = join(import.meta.dirname, "../../packages/appos-ui");

const SHIPPED: Record<string, string> = {
  "OFL.txt": "fb416816f5812eab3801911329643fe754619c04b93845ca21163299fef4d681",
  "geist-cyrillic-ext-wght-normal.woff2": "2317fa4bb293c9c0b110e18315d529235c47a0ddd3338cea3d8c7955e927899e",
  "geist-cyrillic-wght-normal.woff2": "6894439694946a589d157ece003086960a6a4013d74a813dab7602efdb3d8c09",
  "geist-latin-ext-wght-normal.woff2": "824f485b5d26e2f2da3c2b236132ece1bc8e4e43373452950bb0e40548b4313f",
  "geist-latin-wght-normal.woff2": "19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1",
  "geist-mono-cyrillic-ext-wght-normal.woff2": "cd8800999070b729e1cc0bf7a48da6c3ac096a044251171b9a7574b56d96d4b4",
  "geist-mono-cyrillic-wght-normal.woff2": "4866787fc952dbdbd591d6923d67bc21c2d894b93f34ab69d0cdf25d47bfb2df",
  "geist-mono-latin-ext-wght-normal.woff2": "1a189eb997c3e2ece68373e387afaec9e8617424186c4b1ab3cff7c54ba6223b",
  "geist-mono-latin-wght-normal.woff2": "684ad5b531f81d43c1e8c7038262d5db7cdc1f68006e04d6c7769efa8d33c8cc",
  "geist-mono-symbols2-wght-normal.woff2": "5bb66d8319ba1602bb2eb67dce8d79c2b4687be8ce183a0574433e949b3c60ad",
  "geist-mono-vietnamese-wght-normal.woff2": "d39b60889a94a527a7f73c7988a2d6efb6c081614aef683b0b386c02d74c2175",
  "geist-vietnamese-wght-normal.woff2": "8fa40e5d248247735eb97a0bd593b8852440430600d6ba01364c31fe0abc1fe1",
};

describe("appos-ui's fonts at /__appos/fonts/", () => {
  it("serves every file ever shipped, each with the bytes it shipped with", () => {
    const served = apposUiFontFiles();
    for (const name of Object.keys(SHIPPED)) expect(served, `${name} is still served`).toContain(name);
    const digests = Object.fromEntries(served.map((name) => [name, createHash("sha256").update(readFileSync(join(pkg, "fonts", name))).digest("hex")]));
    // A file not pinned yet fails here too: pin it once it ships.
    expect(digests).toEqual(SHIPPED);
  });

  it("serves every file fonts.css names there", () => {
    const css = readFileSync(join(pkg, "src/fonts.css"), "utf8");
    const named = [...css.matchAll(/url\("\/__appos\/fonts\/([^"]+)"\)/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const name of named) expect(apposUiFontFiles()).toContain(name);
  });
});
