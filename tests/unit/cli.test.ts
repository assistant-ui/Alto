import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Bundle } from "wbn";
import { checkIdentity, labelForId } from "../../src/lib/swbn/identity";
import { parseSignedBundle, verifySignatures } from "../../src/lib/swbn/integrity";
import { manifestDid, readManifest } from "../../src/lib/swbn/manifest";
import { decodeFileList } from "../../src/lib/swbn/range";
import { bundleCli } from "../../scripts/cli-bundle.ts";

const run = promisify(execFile);
const SOURCE = resolve(import.meta.dirname, "../../scripts/appos.mjs");
// The CLI as other machines get it, one file with src/lib built in (scripts/cli-bundle.ts), run outside the repo with
// nothing to resolve from.
const built = mkdtempSync(join(tmpdir(), "appos-cli-built-"));
const BUILT = join(built, "appos.mjs");
let CLI = SOURCE;

let dir: string;
let env: NodeJS.ProcessEnv;
const dirs: string[] = [];

function cli(...args: string[]) {
  return run(process.execPath, [CLI, ...args], { cwd: dir, env });
}

/** A new folder with an app in it, where the next tests run the CLI. */
function fresh() {
  dir = mkdtempSync(join(tmpdir(), "appos-cli-"));
  dirs.push(dir);
  env = { ...process.env, APPOS_KEYS_DIR: join(dir, "keys"), INIT_CWD: dir, NODE_PATH: "" };
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "app/index.html"), "<!doctype html><title>CLI</title>hi");
  writeFileSync(join(dir, "app/main.js"), "console.log(1)");
}

beforeAll(async () => {
  fresh();
  writeFileSync(BUILT, await bundleCli());
}, 60_000);
afterAll(() => {
  for (const d of [...dirs, built]) rmSync(d, { recursive: true, force: true });
});

describe.each([
  ["from source", SOURCE],
  ["built into one file", BUILT],
])("the CLI %s", (_, path) => {
  beforeAll(() => {
    CLI = path;
    fresh();
  });
  afterAll(() => {
    CLI = SOURCE;
  });
  describe("appos keygen / sign / origin", () => {
    it("keygen writes a 600 key and prints the did:key and a did.json", async () => {
      const { stdout } = await cli("keygen", "my.key", "--did", "did:web:example.com:apps:todo");
      expect(statSync(join(dir, "my.key")).mode & 0o777).toBe(0o600);
      expect(stdout).toMatch(/did:key:\s+did:key:z6Mk/);
      expect(stdout).toContain("https://example.com/apps/todo/did.json");
      const doc = JSON.parse(stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1));
      expect(doc.id).toBe("did:web:example.com:apps:todo");
      expect(doc.verificationMethod[0].publicKeyMultibase).toMatch(/^z6Mk/);
      await expect(cli("keygen", "my.key")).rejects.toThrow(/not overwriting/);
    });

    it("sign makes a .swbn the sandbox's verifier accepts as the key's did:key", async () => {
      const { stdout: keyOut } = await cli("keygen", "k2.key");
      const did = /did:key:\s+(did:key:\S+)/.exec(keyOut)![1];
      await cli("sign", "app", "--key", "k2.key", "--no-build");
      const bytes = new Uint8Array(readFileSync(join(dir, "app.swbn")));
      const signed = parseSignedBundle(bytes);
      expect(signed.webBundleId).toBe(did);
      expect([...bytes.subarray(10, 16)]).toEqual([0x44, 0x32, 0x62, 0, 0, 0xa2]); // version 2b; webBundleId and apposFiles
      const signers = await verifySignatures(signed);
      expect((await checkIdentity(did, signers, await labelForId(did))).method).toBe("key");
      expect(new Bundle(signed.bundle).urls.map((u) => new URL(u, "https://x/").pathname).sort()).toEqual(["/", "/index.html", "/main.js"]);
    });

    it("sign packs the node_modules inside a build, not the project's own", async () => {
      mkdirSync(join(dir, "built/node_modules"), { recursive: true });
      mkdirSync(join(dir, "built/vscode/node_modules/jschardet"), { recursive: true });
      writeFileSync(join(dir, "built/node_modules/dep.js"), "x");
      writeFileSync(join(dir, "built/index.html"), "<!doctype html><title>Built</title>");
      writeFileSync(join(dir, "built/vscode/node_modules/jschardet/jschardet.min.js"), "x");
      await cli("keygen", "k8.key");
      await cli("sign", "built", "--key", "k8.key", "--out", "built.swbn", "--no-build");
      const signed = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "built.swbn"))));
      expect(new Bundle(signed.bundle).urls.map((u) => new URL(u, "https://x/").pathname).sort()).toEqual(["/", "/index.html", "/vscode/node_modules/jschardet/jschardet.min.js"]);
    });

    it("sign packs no install's node_modules from a project folder and follows no symlink out of the folder", async () => {
      // The pack root is the app folder itself (no dist/): its backend's install is not part of the app.
      mkdirSync(join(dir, "proj/backend/node_modules/dep"), { recursive: true });
      mkdirSync(join(dir, "outside"), { recursive: true });
      writeFileSync(join(dir, "proj/package.json"), "{}");
      writeFileSync(join(dir, "proj/index.html"), "<!doctype html><title>Proj</title>");
      writeFileSync(join(dir, "proj/backend/node_modules/dep/index.js"), "x");
      writeFileSync(join(dir, "proj/backend/main.js"), "x");
      writeFileSync(join(dir, "outside/secret.txt"), "x");
      symlinkSync(join(dir, "outside"), join(dir, "proj/linked"));
      symlinkSync(join(dir, "outside/secret.txt"), join(dir, "proj/secret.txt"));
      await cli("keygen", "k9.key");
      await cli("sign", "proj", "--key", "k9.key", "--out", "proj.swbn", "--no-build");
      const signed = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "proj.swbn"))));
      expect(new Bundle(signed.bundle).urls.map((u) => new URL(u, "https://x/").pathname).sort()).toEqual(["/", "/backend/main.js", "/index.html", "/package.json"]);
    });

    it("sign --did signs as a did:web the document must list", async () => {
      await cli("keygen", "k3.key");
      const { stdout } = await cli("sign", "app", "--key", "k3.key", "--did", "did:web:example.com:apps:todo", "--out", "web.swbn", "--no-build");
      expect(stdout).toMatch(/must list z6Mk/);
      const signed = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "web.swbn"))));
      expect(signed.webBundleId).toBe("did:web:example.com:apps:todo");
      await expect(cli("sign", "app", "--key", "k3.key", "--did", "todo.example.com", "--no-build")).rejects.toThrow(/not a supported DID/);
      await expect(
        cli("sign", "app", "--key", "k3.key", "--did", "did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp", "--no-build"),
      ).rejects.toThrow(/different key/);
    });

    it("without the file list, the signer writes the same bytes as wbn-sign", async () => {
      await cli("keygen", "k5.key");
      await run(process.execPath, [CLI, "sign", "app", "--key", "k5.key", "--out", "b.swbn", "--no-build"], {
        cwd: dir,
        env: { ...env, APPOS_NO_FILE_LIST: "1" },
      });
      const ours = readFileSync(join(dir, "b.swbn"));
      const signed = parseSignedBundle(new Uint8Array(ours));
      const { SignedWebBundle, NodeCryptoSigningStrategy } = await import("wbn-sign");
      const key = crypto.createPrivateKey(readFileSync(join(dir, "k5.key")));
      const theirs = await SignedWebBundle.fromWebBundle(signed.bundle, [new NodeCryptoSigningStrategy(key)], { webBundleId: signed.webBundleId });
      expect(Buffer.from(theirs.getSignedWebBundleBytes()).equals(ours)).toBe(true);
    });

    it("resign adds the file list with the key that signed it, and nothing else changes", async () => {
      await cli("keygen", "k6.key");
      await cli("keygen", "k7.key");
      await run(process.execPath, [CLI, "sign", "app", "--key", "k6.key", "--did", "did:web:example.com:apps:old", "--out", "old.swbn", "--no-build"], {
        cwd: dir,
        env: { ...env, APPOS_NO_FILE_LIST: "1" },
      });
      const before = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "old.swbn"))));
      expect(decodeFileList(before.blockAttributes)).toBeUndefined();
      await expect(cli("resign", "old.swbn", "--key", "k7.key")).rejects.toThrow(/wasn't signed with this key/);
      await cli("resign", "old.swbn", "--key", "k6.key");
      const after = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "old.swbn"))));
      expect(after.webBundleId).toBe("did:web:example.com:apps:old");
      expect(Buffer.from(after.bundle).equals(Buffer.from(before.bundle))).toBe(true);
      expect(decodeFileList(after.blockAttributes)?.files.has("/main.js")).toBe(true);
      expect(await verifySignatures(after)).toEqual(await verifySignatures(before));
      const { stdout } = await cli("resign", "old.swbn", "--key", "k6.key");
      expect(stdout).toMatch(/has its file list already/);
    });

    it("origin prints the origin for a DID", async () => {
      const did = "did:web:simonfarshid.com:apps:todo";
      const { stdout } = await cli("origin", did);
      expect(stdout.trim()).toBe(`https://${await labelForId(did)}.apps.auiusercontent.com`);
    });

    it("refuses a DID the shell refuses, by the shell's own parseDid", async () => {
      // A did:key that isn't an Ed25519 Multikey: the CLI's old copy of the rule took it.
      await expect(cli("origin", "did:key:z6MkBAD")).rejects.toThrow(/"did:key:z6MkBAD" is not a supported DID/);
      await expect(cli("keygen", "web.key", "--did", "did:web:localhost")).rejects.toThrow(/is not a did:web/);
    });
  });

  describe("appos push", () => {
    it("signs folders with a stable per-folder key", async () => {
      const bodies: Buffer[] = [];
      const server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          bodies.push(Buffer.concat(chunks));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ status: "installed", appId: "a1", name: "CLI" }));
        });
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      try {
        await cli("push", "app", "--url", url, "--token", "t", "--no-build");
        writeFileSync(join(dir, "app/main.js"), "console.log(2)");
        await cli("push", "app", "--url", url, "--token", "t", "--no-build");
      } finally {
        server.close();
      }
      const [a, b] = bodies.map((body) => parseSignedBundle(new Uint8Array(body)));
      expect(a.webBundleId).toMatch(/^did:key:z6Mk/);
      expect(b.webBundleId).toBe(a.webBundleId);
      await verifySignatures(b);
      const keyFiles = readdirSync(join(dir, "keys"));
      expect(keyFiles).toHaveLength(1);
      expect(keyFiles[0]).toMatch(/^app-[0-9a-f]{12}\.pem$/);
      expect(statSync(join(dir, "keys", keyFiles[0])).mode & 0o777).toBe(0o600);
    });
  });

  describe("appos secrets", () => {
    it("sends the server env of a Next.js app's .env files as Next's own loader reads them, KEY: value lines included", async () => {
      const payloads: { secrets: Record<string, string> }[] = [];
      const server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          payloads.push(JSON.parse(Buffer.from(JSON.parse(Buffer.concat(chunks).toString()).payload, "base64url").toString()));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ rev: payloads.length }));
        });
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      mkdirSync(join(dir, "nx/node_modules"), { recursive: true });
      symlinkSync(realpathSync(resolve(import.meta.dirname, "../../examples/next-hello/node_modules/next")), join(dir, "nx/node_modules/next"), "dir");
      writeFileSync(join(dir, "nx/package.json"), JSON.stringify({ private: true, dependencies: { next: "16.4.6" } }));
      writeFileSync(
        join(dir, "nx/.env"),
        'DB_PASSWORD=sk-test-dbpass-111\nCOLON_KEY: sk-test-colon-222\nexport EXPORTED=sk-test-export\nQUOTED="sk-test # kept"\nTOKEN=sk-test-file\nNEXT_PUBLIC_SITE=https://site.test\n',
      );
      writeFileSync(join(dir, "nx/.env.local"), "DB_PASSWORD=sk-test-local-wins\n");
      writeFileSync(join(dir, "nx/other.env"), "ONLY: sk-test-only\n");
      try {
        await cli("keygen", "sec.key");
        // No NODE_ENV, as in a shell: production's files, as `next build` loads them (vitest's NODE_ENV=test loads .env.test*).
        // __NEXT_PROCESSED_ENV, as a shell a Next started has: @next/env would read nothing.
        const { NODE_ENV: _, ...shell } = env;
        const { stdout } = await run(process.execPath, [CLI, "secrets", "nx", "--key", "sec.key", "--cloud", url], {
          cwd: dir,
          env: { ...shell, TOKEN: "sk-test-shell", __NEXT_PROCESSED_ENV: "true" },
        });
        await cli("secrets", "nx", "--key", "sec.key", "--cloud", url, "--env", "other.env");
        expect(stdout).toMatch(/: DB_PASSWORD, COLON_KEY, EXPORTED, QUOTED, TOKEN set \(revision 1\)/);
      } finally {
        server.close();
      }
      expect(payloads.map((p) => p.secrets)).toEqual([
        // .env.local wins over .env, and the shell's value for a name the files hold wins over both, as in Next.
        { DB_PASSWORD: "sk-test-local-wins", COLON_KEY: "sk-test-colon-222", EXPORTED: "sk-test-export", QUOTED: "sk-test # kept", TOKEN: "sk-test-shell" },
        { ONLY: "sk-test-only" },
      ]);
    });
  });

  describe("manifest appos.did", () => {
    it("sign uses manifest.appos.did and refuses a different --did", async () => {
      mkdirSync(join(dir, "pub"));
      writeFileSync(join(dir, "pub/index.html"), '<!doctype html><link rel="manifest" href="/app.webmanifest"><title>P</title>');
      writeFileSync(join(dir, "pub/app.webmanifest"), JSON.stringify({ id: "/", appos: { did: "did:web:example.com:apps:p" } }));
      await cli("keygen", "k4.key");
      await cli("sign", "pub", "--key", "k4.key", "--no-build");
      const signed = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "pub.swbn"))));
      expect(signed.webBundleId).toBe("did:web:example.com:apps:p");
      expect(manifestDid(signed.bundle)).toBe("did:web:example.com:apps:p");
      await expect(cli("sign", "pub", "--key", "k4.key", "--did", "did:web:example.com:other", "--no-build")).rejects.toThrow(/appos.did/);
    });
  });

  describe("appos publish", () => {
    it("signs <name>-<version>.swbn and keeps updates.json next to it", async () => {
      const update = "https://example.com/apps/up/updates.json";
      const did = "did:web:example.com:apps:up";
      const manifest = (version: unknown) =>
        writeFileSync(join(dir, "up/manifest.webmanifest"), JSON.stringify({ name: "Up App", version, appos: { did, update } }));
      mkdirSync(join(dir, "up"));
      writeFileSync(join(dir, "up/index.html"), '<!doctype html><link rel="manifest" href="manifest.webmanifest"><title>Up</title>');
      manifest("1.0.0");
      await cli("keygen", "up.key");
      const first = await cli("publish", "up", "--key", "up.key", "--out", "site", "--no-build");
      expect(first.stdout).toContain("updates.json lists 1 version: 1.0.0");
      expect(first.stdout).toContain(update);
      const v1 = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "site/up-app-1.0.0.swbn"))));
      expect(v1.webBundleId).toBe(did);
      await verifySignatures(v1);

      manifest("1.10.0");
      await cli("publish", "up", "--key", "up.key", "--out", "site", "--no-build");
      manifest("1.2.0");
      await cli("publish", "up", "--key", "up.key", "--out", "site", "--no-build");
      expect(JSON.parse(readFileSync(join(dir, "site/updates.json"), "utf8"))).toEqual({
        versions: [
          { version: "1.10.0", src: "up-app-1.10.0.swbn", hash: expect.stringMatching(/^[0-9a-f]{128}$/) },
          { version: "1.2.0", src: "up-app-1.2.0.swbn", hash: expect.stringMatching(/^[0-9a-f]{128}$/) },
          { version: "1.0.0", src: "up-app-1.0.0.swbn", hash: expect.stringMatching(/^[0-9a-f]{128}$/) },
        ],
      });
      const v12 = parseSignedBundle(new Uint8Array(readFileSync(join(dir, "site/up-app-1.2.0.swbn"))));
      expect(readManifest(v12.bundle)).toMatchObject({ version: "1.2.0", update });

      // The same version again needs --force; it replaces its entry.
      await expect(cli("publish", "up", "--key", "up.key", "--out", "site", "--no-build")).rejects.toThrow(/exists/);
      await cli("publish", "up", "--key", "up.key", "--out", "site", "--no-build", "--force");
      expect(JSON.parse(readFileSync(join(dir, "site/updates.json"), "utf8")).versions).toHaveLength(3);

      manifest("1.0-beta");
      await expect(cli("publish", "up", "--key", "up.key", "--out", "site", "--no-build")).rejects.toThrow(/must be like 1\.2\.3/);
      await expect(cli("publish", "up", "--key", "up.key", "--no-build")).rejects.toThrow(/--out/);
    });

    it("publishes builds to channel feeds and promotes them without re-signing", async () => {
      const did = "did:web:example.com:apps:ch";
      const update = "https://example.com/apps/ch/updates.json";
      const beta = "https://example.com/apps/ch/updates-beta.json";
      const manifest = (version: string, build: unknown) =>
        writeFileSync(
          join(dir, "ch/manifest.webmanifest"),
          JSON.stringify({ name: "Ch", version, appos: { did, build, update, channels: { beta } } }),
        );
      mkdirSync(join(dir, "ch"));
      writeFileSync(join(dir, "ch/index.html"), '<!doctype html><link rel="manifest" href="manifest.webmanifest"><title>Ch</title>');
      await cli("keygen", "ch.key");
      const pub = (...args: string[]) => cli("publish", "ch", "--key", "ch.key", "--out", "chsite", "--no-build", ...args);
      const feed = (f: string) => JSON.parse(readFileSync(join(dir, "chsite", f), "utf8")).versions;

      // A legacy 1.0.0 on stable, then 0.0.1 with a build: listed first.
      writeFileSync(
        join(dir, "ch/manifest.webmanifest"),
        JSON.stringify({ name: "Ch", version: "1.0.0", appos: { did, update, channels: { beta } } }),
      );
      expect((await pub()).stderr).toMatch(/no appos\.build/);
      manifest("0.0.1", 1);
      await pub();
      expect(feed("updates.json").map((v: { version: string; build?: number }) => [v.version, v.build])).toEqual([
        ["0.0.1", 1],
        ["1.0.0", undefined],
      ]);
      expect(feed("updates.json")[0]).toMatchObject({ src: "ch-0.0.1-1.swbn", hash: expect.stringMatching(/^[0-9a-f]{128}$/) });

      // Beta: the channel's own file, named after appos.channels.beta. Free-form versions are fine with a build.
      manifest("0.0.2-beta.1", 2);
      await pub("--channel", "beta");
      expect(feed("updates-beta.json")).toEqual([
        { version: "0.0.2-beta.1", build: 2, src: "ch-0.0.2-beta.1-2.swbn", hash: expect.stringMatching(/^[0-9a-f]{128}$/) },
      ]);
      const swbn = readFileSync(join(dir, "chsite/ch-0.0.2-beta.1-2.swbn"));
      expect(readManifest(parseSignedBundle(new Uint8Array(swbn)).bundle)).toMatchObject({ version: "0.0.2-beta.1", build: 2 });

      // Builds only go up, and a build number belongs to one bundle.
      manifest("0.0.0", 1);
      await expect(pub("--channel", "beta")).rejects.toThrow(/Builds only go up/);
      manifest("0.0.2", 2);
      await expect(pub()).rejects.toThrow(/updates-beta\.json already has build 2/);
      manifest("x", "2");
      await expect(pub()).rejects.toThrow(/appos\.build must be a whole number/);

      // Promote beta → stable: the same entry and bytes, not re-signed.
      const out = await cli("promote", "chsite", "--from", "beta", "--to", "stable");
      expect(out.stdout).toMatch(/Promoted 0\.0\.2-beta\.1 \(2\) from updates-beta\.json to updates\.json/);
      expect(feed("updates.json")[0]).toEqual(feed("updates-beta.json")[0]);
      expect(readFileSync(join(dir, "chsite/ch-0.0.2-beta.1-2.swbn"))).toEqual(swbn);
      // Again: nothing to do. A build the feed lacks is refused.
      expect((await cli("promote", "chsite", "--from", "beta", "--to", "stable")).stdout).toMatch(/already lists/);
      await expect(cli("promote", "chsite", "--from", "beta", "--to", "stable", "--build", "9")).rejects.toThrow(/no build 9/);

      // To a feed in another folder: the bundle is copied next to it, and checked against its hash.
      await cli("promote", "chsite", "--from", "stable", "--to", "elsewhere/updates.json", "--build", "1");
      expect(JSON.parse(readFileSync(join(dir, "elsewhere/updates.json"), "utf8")).versions[0]).toMatchObject({ build: 1 });
      expect(readFileSync(join(dir, "elsewhere/ch-0.0.1-1.swbn"))).toEqual(readFileSync(join(dir, "chsite/ch-0.0.1-1.swbn")));
      writeFileSync(join(dir, "chsite/ch-0.0.1-1.swbn"), Buffer.concat([readFileSync(join(dir, "chsite/ch-0.0.1-1.swbn")), Buffer.from([0])]));
      await expect(cli("promote", "chsite", "--from", "stable", "--to", "other/updates.json", "--build", "1")).rejects.toThrow(/does not match/);
    });

    it("--keep prunes a feed to its newest builds plus pinned ones, and deletes only bundles no feed lists", async () => {
      const did = "did:web:example.com:apps:kp";
      const update = "https://example.com/apps/kp/updates.json";
      const beta = "https://example.com/apps/kp/updates-beta.json";
      mkdirSync(join(dir, "kp"));
      writeFileSync(join(dir, "kp/index.html"), '<!doctype html><link rel="manifest" href="manifest.webmanifest"><title>Kp</title>');
      await cli("keygen", "kp.key");
      const pub = (build: number, ...args: string[]) => {
        writeFileSync(
          join(dir, "kp/manifest.webmanifest"),
          JSON.stringify({ name: "Kp", version: `0.0.${build}`, appos: { did, build, update, channels: { beta } } }),
        );
        return cli("publish", "kp", "--key", "kp.key", "--out", "kpsite", "--no-build", ...args);
      };
      const feedFile = join(dir, "kpsite/updates.json");
      const builds = (f = feedFile) => JSON.parse(readFileSync(f, "utf8")).versions.map((v: { build: number }) => v.build);
      const bundles = () => readdirSync(join(dir, "kpsite")).filter((f) => f.endsWith(".swbn")).sort();

      // Without --keep nothing is pruned.
      for (const b of [1, 2, 3, 4, 5, 6]) await pub(b);
      expect(builds()).toEqual([6, 5, 4, 3, 2, 1]);
      // Build 2 is promoted to beta too: its bundle stays while beta lists it.
      await cli("promote", "kpsite", "--from", "stable", "--to", "beta", "--build", "2");

      const out = await pub(7, "--keep", "5");
      expect(out.stdout).toMatch(/updates\.json keeps 0\.0\.7 \(7\), .*0\.0\.3 \(3\); dropped 0\.0\.2 \(2\), 0\.0\.1 \(1\)/);
      expect(builds()).toEqual([7, 6, 5, 4, 3]);
      expect(bundles()).toEqual(["kp-0.0.2-2.swbn", "kp-0.0.3-3.swbn", "kp-0.0.4-4.swbn", "kp-0.0.5-5.swbn", "kp-0.0.6-6.swbn", "kp-0.0.7-7.swbn"]);

      // A pinned build is kept past the newest five, every time.
      const feed = JSON.parse(readFileSync(feedFile, "utf8"));
      feed.versions.find((v: { build: number }) => v.build === 3).pinned = true;
      writeFileSync(feedFile, JSON.stringify(feed));
      await pub(8, "--keep", "5");
      await pub(9, "--keep", "5");
      expect(builds()).toEqual([9, 8, 7, 6, 5, 3]);
      expect(bundles()).toEqual(["kp-0.0.2-2.swbn", "kp-0.0.3-3.swbn", "kp-0.0.5-5.swbn", "kp-0.0.6-6.swbn", "kp-0.0.7-7.swbn", "kp-0.0.8-8.swbn", "kp-0.0.9-9.swbn"]);

      // appos prune: every feed in the folder; beta drops build 2 and its bundle goes.
      await pub(10, "--channel", "beta");
      expect((await cli("prune", "kpsite", "--keep", "1")).stdout).toMatch(/Deleted 5 bundles/);
      expect(builds()).toEqual([9, 3]);
      expect(builds(join(dir, "kpsite/updates-beta.json"))).toEqual([10]);
      expect(bundles()).toEqual(["kp-0.0.10-10.swbn", "kp-0.0.3-3.swbn", "kp-0.0.9-9.swbn"]);
      expect((await cli("prune", "kpsite", "--keep", "1")).stdout).toMatch(/Nothing to delete/);
      await expect(cli("prune", "kpsite", "--keep", "0")).rejects.toThrow(/--keep must be a whole number from 1/);
      await expect(cli("prune", "kpsite")).rejects.toThrow(/needs --keep/);
    });

    it("prints its version", async () => {
      expect((await cli("--version")).stdout.trim()).toBe("0.0.1");
    });
  });
});

describe("appos dev", () => {
  it("pushes to a dev slot, opens it, and pushes again once per burst of source changes", async () => {
    const pushes: { slot: string | null; dev: string | null; body: Buffer }[] = [];
    const calls: { name: string; arguments: unknown }[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const url = new URL(req.url!, "http://x");
        const body = Buffer.concat(chunks);
        res.writeHead(200, { "content-type": "application/json" });
        if (url.pathname === "/__appos/mcp") {
          calls.push(JSON.parse(body.toString()).params);
          res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [], isError: false } }));
          return;
        }
        pushes.push({ slot: url.searchParams.get("slot"), dev: url.searchParams.get("dev"), body });
        res.end(JSON.stringify({ status: pushes.length === 1 ? "installed" : "updated", appId: "a1", name: "Watched" }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // A folder with a build step: src/msg.txt → dist/index.html; "BROKEN" fails it.
    const app = join(dir, "watched");
    mkdirSync(join(app, "src"), { recursive: true });
    mkdirSync(join(app, "node_modules"), { recursive: true });
    writeFileSync(join(app, "package.json"), JSON.stringify({ name: "watched", scripts: { build: "node build.mjs" } }));
    writeFileSync(
      join(app, "build.mjs"),
      `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const msg = readFileSync("src/msg.txt", "utf8");
if (msg.includes("BROKEN")) { console.error("build failed: BROKEN"); process.exit(1); }
mkdirSync("dist", { recursive: true });
writeFileSync("dist/index.html", "<!doctype html><title>Watched</title>" + msg);
`,
    );
    writeFileSync(join(app, "src/msg.txt"), "v1");

    let stderr = "";
    const child = spawn(process.execPath, [CLI, "dev", "watched", "--url", url, "--token", "t"], {
      cwd: dir,
      env: { ...env, APPOS_DEV_DEBOUNCE_MS: "100" },
    });
    child.stderr.on("data", (d) => (stderr += d));
    const settle = () => new Promise((r) => setTimeout(r, 800));
    const has = (i: number, text: string) => pushes[i]?.body.includes(text);
    try {
      await vi.waitFor(() => expect(calls.length).toBe(1), { timeout: 15_000 });
      await vi.waitFor(() => expect(stderr).toContain("Watching"), { timeout: 5_000 });
      expect(pushes).toHaveLength(1);
      expect(pushes[0]).toMatchObject({ slot: "watched-dev", dev: "1" });
      expect(has(0, "v1")).toBe(true);
      // The dev slot opens in the dashboard.
      expect(calls[0]).toEqual({ name: "open_app", arguments: { appId: "a1" } });
      // Signed with a dev key of its own, not the folder's push key.
      expect(readdirSync(join(dir, "keys")).some((f) => /^watched-dev-[0-9a-f]{12}\.pem$/.test(f))).toBe(true);

      // A burst of edits: one rebuild, with the last one.
      for (const v of ["v2", "v3", "v4"]) writeFileSync(join(app, "src/msg.txt"), v);
      await vi.waitFor(() => expect(pushes).toHaveLength(2), { timeout: 15_000 });
      await settle();
      expect(pushes).toHaveLength(2);
      expect(has(1, "v4")).toBe(true);

      // Output and dependency folders are not sources.
      writeFileSync(join(app, "dist/extra.txt"), "x");
      writeFileSync(join(app, "node_modules/dep.js"), "x");
      await settle();
      expect(pushes).toHaveLength(2);

      // A failing build is reported, nothing is pushed, and the watch goes on.
      writeFileSync(join(app, "src/msg.txt"), "BROKEN");
      await vi.waitFor(() => expect(stderr).toContain("keeps the last good version"), { timeout: 15_000 });
      expect(pushes).toHaveLength(2);
      writeFileSync(join(app, "src/msg.txt"), "v5");
      await vi.waitFor(() => expect(pushes).toHaveLength(3), { timeout: 15_000 });
      expect(has(2, "v5")).toBe(true);
      expect(child.exitCode).toBe(null);
      expect(calls).toHaveLength(1);
    } finally {
      child.kill();
      server.close();
    }
  }, 60_000);
});
