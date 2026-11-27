// An npm package tarball, read and given one more file (src/lib/npm-tarball.ts, docs/cli.md), checked against the
// system's own tar.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TarballError, gunzip, gzip, readPackage, withFile } from "../../src/lib/npm-tarball";

const work = mkdtempSync(join(tmpdir(), "npm-tarball-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A package folder packed by the system's tar, as `tar -czf` makes it. */
function pack(name: string, files: Record<string, string>, top = "package"): Uint8Array {
  const dir = join(work, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, top, path, ".."), { recursive: true });
    writeFileSync(join(dir, top, path), text);
  }
  const out = join(work, `${name}.tgz`);
  execFileSync("tar", ["-czf", out, "-C", dir, top], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return new Uint8Array(readFileSync(out));
}

/** What the system's tar unpacks from `tgz`: each file's text by path. */
function unpack(name: string, tgz: Uint8Array): (path: string) => string {
  const dir = join(work, `${name}-out`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "in.tgz"), tgz);
  execFileSync("tar", ["-xzf", "in.tgz"], { cwd: dir });
  return (path) => readFileSync(join(dir, path), "utf8");
}

const pkg = (extra: Record<string, unknown> = {}) => JSON.stringify({ name: "@acme/tool", version: "1.2.3", bin: { tool: "bin/tool.js" }, ...extra });

describe("npm package tarballs", () => {
  it("reads the package's name, version and commands", async () => {
    const tar = await gunzip(pack("plain", { "package.json": pkg(), "bin/tool.js": "#!/usr/bin/env node\n" }));
    expect(readPackage(tar)).toEqual({ top: "package", name: "@acme/tool", version: "1.2.3", bin: ["tool"] });
  });

  it("takes a string bin as the unscoped name, and any top folder", async () => {
    const tar = await gunzip(pack("string-bin", { "package.json": pkg({ bin: "bin/tool.js" }) }, "acme-tool"));
    expect(readPackage(tar)).toMatchObject({ top: "acme-tool", bin: ["tool"] });
  });

  it("refuses what isn't a CLI package", async () => {
    await expect(gunzip(new TextEncoder().encode("not gzip"))).rejects.toThrow(TarballError);
    const noJson = await gunzip(pack("no-json", { "index.js": "" }));
    expect(() => readPackage(noJson)).toThrow(/no package.json/);
    const noBin = await gunzip(pack("no-bin", { "package.json": pkg({ bin: undefined }) }));
    expect(() => readPackage(noBin)).toThrow(/no bin/);
    const badVersion = await gunzip(pack("bad-version", { "package.json": pkg({ version: "latest" }) }));
    expect(() => readPackage(badVersion)).toThrow(/version/);
  });

  it("adds a file the system's tar unpacks, keeping every other file", async () => {
    const long = `lib/${"deep/".repeat(25)}file.js`;
    const tgz = pack("added", { "package.json": pkg(), "bin/tool.js": "#!/usr/bin/env node\n", [long]: "long path\n" });
    const out = await gzip(withFile(await gunzip(tgz), "package", "appos-file.json", new TextEncoder().encode('{"address":"x"}\n')));
    const read = unpack("added", out);
    expect(read("package/appos-file.json")).toBe('{"address":"x"}\n');
    expect(read("package/package.json")).toBe(pkg());
    expect(read(`package/${long}`)).toBe("long path\n");
    expect(readPackage(await gunzip(out)).name).toBe("@acme/tool");
  });

  it("replaces a file of that name the package already has", async () => {
    const tgz = pack("replaced", { "package.json": pkg(), "appos-file.json": '{"address":"the publisher\'s"}\n' });
    const once = withFile(await gunzip(tgz), "package", "appos-file.json", new TextEncoder().encode('{"address":"appOS"}\n'));
    const twice = withFile(once, "package", "appos-file.json", new TextEncoder().encode('{"address":"appOS again"}\n'));
    expect(unpack("replaced", await gzip(twice))("package/appos-file.json")).toBe('{"address":"appOS again"}\n');
    const listed = execFileSync("tar", ["-tzf", join(work, "replaced-out", "in.tgz")], { encoding: "utf8" });
    expect(listed.split("\n").filter((l) => l.endsWith("appos-file.json"))).toHaveLength(1);
  });
});
