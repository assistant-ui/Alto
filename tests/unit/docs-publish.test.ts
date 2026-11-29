// The Docs app (apps/docs) and its publish script (scripts/docs-publish.mjs):
// versions bump, every published bundle verifies as the Docs DID, and the
// committed release feed (public/apps/docs) is signed by the key the DID
// document (apps/docs/did.json, mirrored at simonfarshid.com) lists.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keysFromDidDocument, updateFeedsFromDidDocument } from "../../src/lib/swbn/identity";
import { parseSignedBundle, verifySignatures } from "../../src/lib/swbn/integrity";
import { readBundleFile, readManifest } from "../../src/lib/swbn/manifest";
import { parseUpdateManifest } from "../../src/lib/swbn/updates";
// @ts-expect-error plain JS module
import { highestBuild, latestVersion, nextDev, nextRelease } from "../../scripts/docs-publish.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const run = promisify(execFile);
const TEST_DID = "did:web:docs-test.example.com:apps:docs";
const RELEASE_UPDATE = "https://appos.assistant-ui.workers.dev/apps/docs/updates.json";

async function inspect(file: string) {
  const signed = parseSignedBundle(new Uint8Array(readFileSync(file)));
  const signers = await verifySignatures(signed);
  return { signed, signers, manifest: readManifest(signed.bundle) };
}

describe("versions and builds", () => {
  it("bumps the display version; --version may go down (it is only text)", () => {
    expect(nextRelease(undefined)).toBe("0.0.1");
    expect(nextRelease("1.0.0")).toBe("1.0.1");
    expect(nextRelease("1.2.3", "minor")).toBe("1.3.0");
    expect(nextRelease("1.2.3", "major")).toBe("2.0.0");
    expect(nextRelease("1.2.3", "patch", "1.4.0")).toBe("1.4.0");
    expect(nextRelease("1.0.0", "patch", "0.0.1")).toBe("0.0.1");
    expect(nextDev("0.0.1")).toBe("0.0.2-dev");
  });
  it("numbers builds above every feed's highest, legacy entries counting as 0", () => {
    expect(highestBuild([[{ version: "1.0.0" }], [{ version: "1.0.0.1" }]])).toBe(0);
    expect(highestBuild([[{ version: "0.0.1", build: 3 }], [{ version: "0.0.2-dev", build: 7 }, { version: "1.0.0" }]])).toBe(7);
  });
  it("reads the current release's version from its newest build, else its highest version", () => {
    expect(latestVersion([{ version: "1.0.0" }, { version: "0.9.0" }])).toBe("1.0.0");
    expect(latestVersion([{ version: "1.0.0" }, { version: "0.0.1", build: 2 }, { version: "0.0.2", build: 3 }])).toBe("0.0.2");
    expect(latestVersion([])).toBeUndefined();
  });
});

describe("pnpm docs:publish", () => {
  let dir: string;
  let key: string;
  let multikey: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "appos-docs-publish-"));
    key = join(dir, "docs.pem");
    const { stdout } = await run(process.execPath, ["scripts/appos.mjs", "keygen", key, "--did", TEST_DID], { cwd: ROOT });
    multikey = /Multikey:\s+(z\S+)/.exec(stdout)![1];
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const publish = (...args: string[]) =>
    run(
      process.execPath,
      ["scripts/docs-publish.mjs", "--key", key, "--did", TEST_DID, "--feed", join(dir, "release"), "--dev-feed", join(dir, "local"), ...args],
      { cwd: ROOT },
    );
  const builds = (out: string) =>
    JSON.parse(readFileSync(join(out, "updates.json"), "utf8")).versions.map((v: { version: string; build?: number }) => [
      v.version,
      v.build,
    ]);

  it("bumps the release, numbers its build, signs it, and lists it in updates.json", { timeout: 60_000 }, async () => {
    const out = join(dir, "release");
    await publish("--out", out);
    await publish("--out", out);
    await publish("--out", out, "--minor");
    expect(builds(out)).toEqual([
      ["0.1.0", 3],
      ["0.0.2", 2],
      ["0.0.1", 1],
    ]);
    const feed = JSON.parse(readFileSync(join(out, "updates.json"), "utf8"));
    expect(parseUpdateManifest(feed, RELEASE_UPDATE).map((e) => e.src)).toEqual([
      "https://appos.assistant-ui.workers.dev/apps/docs/docs-0.1.0-3.swbn",
      "https://appos.assistant-ui.workers.dev/apps/docs/docs-0.0.2-2.swbn",
      "https://appos.assistant-ui.workers.dev/apps/docs/docs-0.0.1-1.swbn",
    ]);

    const { signed, signers, manifest } = await inspect(join(out, "docs-0.1.0-3.swbn"));
    expect(signed.webBundleId).toBe(TEST_DID);
    expect(signers).toHaveLength(1);
    const doc = {
      id: TEST_DID,
      verificationMethod: [{ id: `${TEST_DID}#k`, type: "Multikey", controller: TEST_DID, publicKeyMultibase: multikey }],
      assertionMethod: [`${TEST_DID}#k`],
    };
    expect(keysFromDidDocument(doc, TEST_DID)).toEqual(signers);
    expect(manifest).toMatchObject({
      version: "0.1.0",
      build: 3,
      did: TEST_DID,
      update: RELEASE_UPDATE,
      channels: { dev: "https://mac-mini.taile68139.ts.net:10061/updates.json" },
    });
    // docs.swbn, the install link's file, is the newest.
    expect(readFileSync(join(out, "docs.swbn"))).toEqual(readFileSync(join(out, "docs-0.1.0-3.swbn")));
    // The pages are in it, rendered.
    const html = new TextDecoder().decode(readBundleFile(signed.bundle, "/index.html")!);
    expect(html).toContain("appOS Docs");
  });

  it("--local makes dev-channel builds above the release, and the next release goes above those", { timeout: 90_000 }, async () => {
    const out = join(dir, "local");
    const base = "https://docs-dev.example.com";
    await publish("--local", "--base", base);
    await publish("--local", "--base", base);
    expect(builds(out)).toEqual([
      ["0.1.1-dev", 5],
      ["0.1.1-dev", 4],
    ]);
    const { manifest, signed } = await inspect(join(out, "docs-0.1.1-dev-5.swbn"));
    expect(signed.webBundleId).toBe(TEST_DID);
    // Same feeds as a release: stable is the release feed, dev is the local one.
    expect(manifest).toMatchObject({ version: "0.1.1-dev", build: 5, update: RELEASE_UPDATE, channels: { dev: `${base}/updates.json` } });
    // The next release is build 6: above the dev builds, so dev users can move to it.
    await publish("--out", join(dir, "release"));
    expect(builds(join(dir, "release"))[0]).toEqual(["0.1.1", 6]);
  });
});

describe("the committed release feed (public/apps/docs)", () => {
  const DID = "did:web:simonfarshid.com:apps:docs";
  const doc = JSON.parse(readFileSync(join(ROOT, "apps/docs/did.json"), "utf8"));
  const feed = JSON.parse(readFileSync(join(ROOT, "public/apps/docs/updates.json"), "utf8"));

  it("the DID document lists the key and the feed", () => {
    expect(doc.id).toBe(DID);
    expect(keysFromDidDocument(doc, DID)).toHaveLength(1);
    expect(updateFeedsFromDidDocument(doc, DID)).toEqual([RELEASE_UPDATE]);
  });

  it("every version is signed as the Docs DID by that key", async () => {
    expect(feed.versions.length).toBeGreaterThan(0);
    for (const { version, build, src } of feed.versions as { version: string; build?: number; src: string }[]) {
      const { signed, signers, manifest } = await inspect(join(ROOT, "public/apps/docs", src));
      expect(signed.webBundleId).toBe(DID);
      expect(signers).toEqual(keysFromDidDocument(doc, DID));
      expect(manifest).toMatchObject({ version, did: DID, update: RELEASE_UPDATE });
      expect(manifest.build).toBe(build);
    }
    // The newest is the feed's newest build-numbered release (from 0.0.1 on), above the legacy 1.0.0, whatever its version.
    const newest = parseUpdateManifest(feed, RELEASE_UPDATE)[0];
    expect(newest).toMatchObject({ version: feed.versions[0].version, build: feed.versions[0].build });
    expect(newest.build).toBeGreaterThanOrEqual(1);
    expect(readFileSync(join(ROOT, "public/apps/docs/docs.swbn"))).toEqual(
      readFileSync(join(ROOT, "public/apps/docs", feed.versions[0].src)),
    );
  });
});
