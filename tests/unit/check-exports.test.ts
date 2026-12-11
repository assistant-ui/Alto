// scripts/check-exports.mjs: the names each published package's exports entries give, read from source, and how they
// differ from the approved list in its public-exports.json.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { APPROVED, differences, moduleNames, pendingNames, publishedExports } from "../../scripts/check-exports.mjs";

const ROOT = join(import.meta.dirname, "../..");
const PKG = "packages/appos-client";
const ADAPTER = `${PKG}/src/next/adapter.ts`;

/** The working tree's files, with `changed` in place of theirs. */
const reader = (changed: Record<string, string> = {}) => (path: string) =>
  changed[path] ?? (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), "utf8") : undefined);

const pkgEntries = (changed?: Record<string, string>) => publishedExports(reader(changed), [PKG, "packages/appos-ui"]);

describe("moduleNames", () => {
  const files: Record<string, string> = {
    "a.ts": [
      "export function f() {}",
      "export const { b, c: [d], ...e } = {} as any;",
      "export class K {}",
      "export interface I {}",
      "export type T = 1;",
      "export enum E { A }",
      "const x = 1;",
      "export { x as y, type I as J };",
      'export * from "./b";',
      'export * as ns from "./c.ts";',
      "export default 1;",
    ].join("\n"),
    "b.ts": 'export const fromB = 1;\nexport default 2;\nexport * from "./a.ts";',
    "c.ts": "export const notListed = 1;",
  };
  const read = (path: string) => files[path];

  it("lists each export form, following export * but for its default", () => {
    expect([...moduleNames("a.ts", read)].sort()).toEqual(["E", "I", "J", "K", "T", "b", "d", "default", "e", "f", "fromB", "ns", "y"]);
    expect([...moduleNames("b.ts", read)].sort()).toContain("f");
  });

  it("refuses what it can't list", () => {
    expect(() => moduleNames("p.ts", (p: string) => (p === "p.ts" ? 'export * from "react";' : undefined))).toThrow('re-exports a package, whose names can\'t be listed here');
    expect(() => moduleNames("p.ts", (p: string) => (p === "p.ts" ? 'export * from "./gone";' : undefined))).toThrow('resolves to no file');
  });
});

describe("publishedExports", () => {
  it("reads every exports entry (publishConfig's) of the published package from its source, and skips private packages", () => {
    const [pkg, ...others] = pkgEntries();
    expect(others).toEqual([]);
    expect(pkg.name).toBe("@assistant-ui/appos");
    const manifest = JSON.parse(readFileSync(join(ROOT, PKG, "package.json"), "utf8"));
    expect(Object.keys(pkg.entries)).toEqual(Object.keys(manifest.publishConfig.exports));
    expect(pkg.entries["./next"]).toContain("writeApp");
  });

  it("finds a helper re-exported for tests, a name a star re-export brings and a name that's gone", () => {
    const approved = JSON.parse(readFileSync(join(ROOT, PKG, APPROVED), "utf8"));
    const before = differences(pkgEntries()[0].entries, approved);
    const adapter = readFileSync(join(ROOT, ADAPTER), "utf8");
    const changed = (text: string) => differences(pkgEntries({ [ADAPTER]: text })[0].entries, approved).filter((d: string) => !before.includes(d));

    expect(changed(`${adapter}\nexport { skippedTransforms } from "./config.ts";\n`)).toEqual(["./next added: skippedTransforms"]);
    expect(changed(`${adapter}\nexport * from "./config.ts";\n`)).toEqual(["./next added: NextConfig", "./next added: definedValues", "./next added: skippedTransforms"]);
    expect(changed(adapter.replace("export async function writeApp(", "async function writeApp("))).toEqual(["./next removed: writeApp"]);
  });

  it("passes a pending name and lists it, and fails a pending name nothing exports", () => {
    const entries = { ".": ["a", "b"] };
    const names = { approved: { ".": ["a"] }, pending: { ".": { b: "AUI-1 step 2" } } };
    expect(differences(entries, names)).toEqual([]);
    expect(pendingNames(names)).toEqual([". b (AUI-1 step 2)"]);
    expect(differences({ ".": ["a"] }, names)).toEqual([". pending, not exported: b"]);
    expect(differences(entries, { approved: { ".": ["a"] } })).toEqual([". added: b"]);
  });
});
