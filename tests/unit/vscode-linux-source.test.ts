// The terminal's Linux source (apps/vscode/linux-source.ts): the bundle's SOURCE.md names the source for the unkernel
// that's installed, where it's published, and carries the GPL-2.0 written offer.
import { describe, expect, it } from "vitest";
import { checkUnkernel, SOURCE_URL, sourceOffer, UNKERNEL_VERSION } from "../../apps/vscode/linux-source";

describe("the Linux source offer", () => {
  it("is for the unkernel the app installs", () => {
    expect(() => checkUnkernel()).not.toThrow();
    expect(SOURCE_URL).toContain(`/linux-source/${UNKERNEL_VERSION}/`);
  });

  it("names every source file, where they're published, and offers the source for three years", () => {
    const offer = sourceOffer();
    expect(offer).toContain(SOURCE_URL);
    for (const name of ["linux-7.3.4.tar.xz", "busybox-1.37.0.tar.bz2", "unkernel-3ef745b6d1bbe3c0af1f96cb0ed5591bf7ea2d56.tar.gz", "aports-busybox-"]) expect(offer).toContain(name);
    expect(offer).toMatch(/at least three years/);
  });
});
