// appos-client/linux's source offer (packages/appos-client/src/linux/source.ts) and its Vite plugin (vite.ts): an app's
// SOURCE.md names the source for the unkernel that's installed and its distro image's GPL packages, where they're
// published, and carries the GPL-2.0 written offer; the build puts it in linux/ with the kernel and its licenses.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkUnkernel, gplPackages, readConfig, sourceOffer, UNKERNEL_VERSION } from "../../packages/appos-client/src/linux/source";
import { linux } from "../../packages/appos-client/src/linux/vite";

/** This file's folder in TMPDIR, gone after its tests (scripts/own-tmpdir.mjs). */
const scratch = mkdtempSync(join(tmpdir(), "appos-linux-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** An app folder with a linux.json and, given `packages`, the image build's package list. */
function app(packages?: string) {
  const dir = mkdtempSync(join(scratch, "app-"));
  writeFileSync(join(dir, "linux.json"), JSON.stringify({ name: "demo", packages: ["git"], sourceUrl: "https://host.example/demo/linux-source/" }));
  if (packages) writeFileSync(join(dir, "linux-packages.txt"), packages);
  return join(dir, "linux.json");
}

const LIST = "# demo-3.24.4-x: package version origin aports-commit license\ngit 2.54.1-r0 git abc GPL-2.0-only\nmusl 1.2.5-r9 musl def MIT\nlibgcc 15.2.0-r2 gcc fed GPL-2.0-or-later AND LGPL-2.1-or-later\n";

describe("an app's Linux source offer", () => {
  it("is for the unkernel appos-client installs", () => {
    expect(() => checkUnkernel()).not.toThrow();
  });

  it("names every source file, where they're published, and offers the source for three years", () => {
    const offer = sourceOffer(readConfig(app()));
    expect(offer).toContain(`https://host.example/demo/linux-source/${UNKERNEL_VERSION}/`);
    for (const name of ["linux-7.3.4.tar.xz", "busybox-1.37.0.tar.bz2", "unkernel-3ef745b6d1bbe3c0af1f96cb0ed5591bf7ea2d56.tar.gz", "aports-busybox-"]) expect(offer).toContain(name);
    expect(offer).toMatch(/at least three years/);
    expect(offer).not.toContain("demo.erofs");
  });

  it("lists the distro image's GPL packages, each with the aports commit it was built from", () => {
    const config = app(LIST);
    expect(gplPackages(join(config, "..", "linux-packages.txt"))).toEqual([
      { name: "git", version: "2.54.1-r0", origin: "git", commit: "abc", license: "GPL-2.0-only" },
      { name: "libgcc", version: "15.2.0-r2", origin: "gcc", commit: "fed", license: "GPL-2.0-or-later AND LGPL-2.1-or-later" },
    ]);
    expect(gplPackages(join(config, "..", "missing.txt"))).toEqual([]);
    const offer = sourceOffer(readConfig(config));
    expect(offer).toContain("demo.erofs");
    expect(offer).toContain("git 2.54.1-r0 (GPL-2.0-only), from `alpine/git/` at aports abc.");
    expect(offer).not.toContain("musl");
  });
});

describe("appos-client/linux/vite", () => {
  it("puts the kernel, its licenses and the app's SOURCE.md in the build's linux/", async () => {
    const outDir = mkdtempSync(join(scratch, "out-"));
    const [, build] = linux(app());
    (build.configResolved as (c: unknown) => void)({ build: { outDir } });
    await (build.closeBundle as () => Promise<void>)();
    expect(readdirSync(join(outDir, "linux")).sort()).toEqual(["LICENSE", "LICENSE-MIT", "SOURCE.md", "THIRD-PARTY.md", "unkernel.wasm.gz"]);
    expect(readFileSync(join(outDir, "linux/SOURCE.md"), "utf8")).toContain("https://host.example/demo/linux-source/");
  });
});
