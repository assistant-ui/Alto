import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { coverage, differences, packageExports, usedNames } from "./coverage.ts";

const root = join(import.meta.dirname, "..");

test("an import of each kind uses its names; other packages don't count", () => {
  const text = `
    import { type EmbedError, loadBundle as load } from "@assistant-ui/appos-host";
    import type { ErrorReport } from "@assistant-ui/appos-host/server";
    import { appos } from "@assistant-ui/appos";
    import adapter from "@assistant-ui/appos/next";
    import { useState } from "react";
    export { pack } from "@assistant-ui/appos/pack";
  `;
  assert.deepEqual(usedNames("x.tsx", text), {
    "@assistant-ui/appos-host": ["EmbedError", "loadBundle"],
    "@assistant-ui/appos-host/server": ["ErrorReport"],
    "@assistant-ui/appos": ["appos"],
    "@assistant-ui/appos/next": ["default"],
    "@assistant-ui/appos/pack": ["pack"],
  });
});

test("naming an entry as a string, outside an import, uses its default export", () => {
  const text = `const config = { adapterPath: import.meta.resolve("@assistant-ui/appos/next") };`;
  assert.deepEqual(usedNames("next.config.ts", text), { "@assistant-ui/appos/next": ["default"] });
  assert.deepEqual(usedNames("x.ts", `const s = "@assistant-ui/appos-not-it";`), {});
});

test("a namespace import or export * fails: the names it uses can't be listed", () => {
  assert.throws(() => usedNames("x.ts", `import * as appos from "@assistant-ui/appos";`), /x\.ts: import \* from "@assistant-ui\/appos": import the names/);
  assert.throws(() => usedNames("x.ts", `export * from "@assistant-ui/appos/server";`), /x\.ts: export \* from "@assistant-ui\/appos\/server": name what/);
});

test("the packages list their entries and names", () => {
  const app = packageExports(join(root, "node_modules/@assistant-ui/appos"));
  assert.match(app.version, /^\d+\.\d+\.\d+/);
  assert.ok(app.exports["@assistant-ui/appos"].includes("LanguageModel"));
  assert.ok(app.exports["@assistant-ui/appos/next"].includes("default"));
  assert.ok(app.exports["@assistant-ui/appos/vite"].includes("appos"));
  const host = packageExports(join(root, "node_modules/@assistant-ui/appos-host"));
  assert.deepEqual(Object.keys(host.exports), ["@assistant-ui/appos-host", "@assistant-ui/appos-host/loader", "@assistant-ui/appos-host/react", "@assistant-ui/appos-host/server"]);
  assert.ok(host.exports["@assistant-ui/appos-host"].includes("embedApp"));
  assert.ok(host.exports["@assistant-ui/appos-host/react"].includes("AppOSApp"));
});

const HOST = "@assistant-ui/appos-host";
const PACK = "@assistant-ui/appos/pack";
const exports = { [HOST]: ["embedApp", "loadBundle"], [PACK]: ["pack"] };

test("coverage counts used names per entry and lists the rest", () => {
  const report = coverage(exports, [{ path: "a.tsx", text: `import { embedApp } from "@assistant-ui/appos-host";` }]);
  assert.deepEqual(report.covered, { [HOST]: ["embedApp"], [PACK]: [] });
  assert.deepEqual(report.missing, { [HOST]: ["loadBundle"], [PACK]: ["pack"] });
  assert.deepEqual(report.count, { covered: 1, total: 3 });
  assert.deepEqual(report.unknown, []);
});

test("a name the packages don't export is reported with its file", () => {
  const report = coverage(exports, [{ path: "a.ts", text: `import { Gone } from "@assistant-ui/appos-host";` }]);
  assert.deepEqual(report.unknown, [`${HOST} Gone (a.ts)`]);
});

test("a planted drop fails against the baseline, and so does a stale baseline", () => {
  const baseline = { [HOST]: ["embedApp", "loadBundle"] };
  const dropped = coverage(exports, [{ path: "a.tsx", text: `import { embedApp } from "@assistant-ui/appos-host";` }]);
  assert.deepEqual(differences(dropped, baseline), [`${HOST} loadBundle: no example uses it any more`]);
  const grown = coverage(exports, [
    { path: "a.tsx", text: `import { embedApp, loadBundle } from "@assistant-ui/appos-host"; import { pack } from "@assistant-ui/appos/pack";` },
  ]);
  assert.deepEqual(differences(grown, baseline), [`${PACK} pack: covered now, but coverage.json doesn't list it`]);
  assert.deepEqual(differences(grown, { [HOST]: ["embedApp", "loadBundle"], [PACK]: ["pack"] }), []);
});
