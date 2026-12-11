// The terminal's Linux source (apps/vscode/linux-source.ts): the bundle's SOURCE.md names the source for the unkernel
// that's installed, where it's published, and carries the GPL-2.0 written offer.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkUnkernel, SOURCE_URL, sourceOffer, UNKERNEL_VERSION } from "../../apps/vscode/linux-source";

/** This file's folder in TMPDIR, gone after its tests (scripts/own-tmpdir.mjs). */
const scratch = mkdtempSync(join(tmpdir(), "vscode-linux-source-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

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

describe("the distro image's GPL packages", () => {
  it("are the ones packages.txt lists under a GPL, each with the aports commit it was built from", async () => {
    const { writeFileSync } = await import("node:fs");
    const { gplPackages } = await import("../../apps/vscode/linux-source");
    const list = join(scratch, "packages.txt");
    writeFileSync(list, "# vscode-3.24.4-x: package version origin aports-commit license\ngit 2.54.1-r0 git abc GPL-2.0-only\nmusl 1.2.5-r9 musl def MIT\nlibgcc 15.2.0-r2 gcc fed GPL-2.0-or-later AND LGPL-2.1-or-later\n");
    expect(gplPackages(list)).toEqual([
      { name: "git", version: "2.54.1-r0", origin: "git", commit: "abc", license: "GPL-2.0-only" },
      { name: "libgcc", version: "15.2.0-r2", origin: "gcc", commit: "fed", license: "GPL-2.0-or-later AND LGPL-2.1-or-later" },
    ]);
    expect(gplPackages(join(list, "..", "missing.txt"))).toEqual([]);
  });
});
