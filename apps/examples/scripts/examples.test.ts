import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { apiRouteName, apiRoutes } from "./examples.ts";
import { listExamples } from "./list-examples.ts";

const examples = resolve(import.meta.dirname, "../examples");

test("each /api/<route> is one example's api/<route>.ts", () => {
  const routes = apiRoutes(["04-ai/02-ai-gateway/host/api/ai.ts", "02-embedding/03-error-reports/host/api/reports.ts", "02-embedding/03-error-reports/app/main.tsx"]);
  assert.deepEqual([...routes], [
    ["ai", "04-ai/02-ai-gateway/host/api/ai.ts"],
    ["reports", "02-embedding/03-error-reports/host/api/reports.ts"],
  ]);
  assert.equal(apiRouteName("/api/ai"), "ai");
  assert.equal(apiRouteName("/api/ai/more"), undefined);
  assert.equal(apiRouteName("/apps/ai.wbn"), undefined);
});

test("two examples with one route name fail, since the gallery serves them on one origin", () => {
  assert.throws(
    () => apiRoutes(["04-ai/02-ai-gateway/host/api/ai.ts", "06-other/01-other/host/api/ai.ts"]),
    { message: "/api/ai is both examples/04-ai/02-ai-gateway/host/api/ai.ts and examples/06-other/01-other/host/api/ai.ts: rename one, since the gallery serves them on one origin" },
  );
});

// An example whose README says its app is another's, unchanged, holds a copy of it, so it runs on its own. Only the
// package's name differs.
const COPIES: Record<string, string> = {
  "05-permissions-and-spend/01-permissions": "04-ai/01-ai",
  "05-permissions-and-spend/02-permission-dialog": "04-ai/01-ai",
  "05-permissions-and-spend/03-spend-limit": "04-ai/01-ai",
  "04-ai/03-ai-errors": "04-ai/01-ai",
  "03-look-and-feel/02-frame": "02-embedding/02-inspect",
};

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !/(^|\/)(dist|node_modules)(\/|$)/.test(relative(dir, e.parentPath)) && !e.name.endsWith(".wbn"))
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort();
}

test("a copied app is its original, unchanged", () => {
  for (const [copy, original] of Object.entries(COPIES)) {
    const [a, b] = [join(examples, copy, "app"), join(examples, original, "app")];
    assert.deepEqual(files(a), files(b), `${copy}/app has other files than ${original}/app`);
    for (const f of files(a)) {
      const name = (folder: string) => `appos-example-${folder.split("/")[1].slice(3)}-app`;
      const text = readFileSync(join(a, f), "utf8").replaceAll(name(copy), name(original));
      assert.equal(text, readFileSync(join(b, f), "utf8"), `${copy}/app/${f} differs from ${original}/app/${f}`);
    }
  }
});

test("the stand-in model is the same in every example that has one", () => {
  const copies = listExamples(examples)
    .map((e) => e.folder)
    .filter((e) => files(join(examples, e)).includes("host/src/echo-model.ts"));
  assert.deepEqual(copies, ["04-ai/01-ai", "04-ai/03-ai-errors", "05-permissions-and-spend/01-permissions", "05-permissions-and-spend/02-permission-dialog", "05-permissions-and-spend/03-spend-limit"]);
  const [first, ...rest] = copies.map((e) => readFileSync(join(examples, e, "host/src/echo-model.ts"), "utf8"));
  for (const [i, text] of rest.entries()) assert.equal(text, first, `${copies[i + 1]}/host/src/echo-model.ts differs from ${copies[0]}'s`);
});

// An example is its app alone (app/) or a host page and an app (host/ and app/): two packages, neither importing the
// other, so either runs or ships without the other's code.
test("examples/ holds feature areas, each a README.md and its examples, with a slug each other example doesn't have", () => {
  const areas = readdirSync(examples).filter((n) => n !== ".DS_Store");
  for (const area of areas) {
    assert.match(area, /^\d\d-[a-z0-9-]+$/, `examples/${area} isn't an area folder`);
    const own = readdirSync(join(examples, area)).filter((n) => n !== ".DS_Store");
    assert.ok(own.includes("README.md"), `examples/${area} has no README.md`);
    for (const n of own) if (n !== "README.md") assert.match(n, /^\d\d-[a-z0-9-]+$/, `examples/${area}/${n} isn't an example folder`);
  }
  const slugs = listExamples(examples).map((e) => e.slug);
  assert.deepEqual(slugs, [...new Set(slugs)]);
});

test("each example is app/, or host/ and app/, each a package importing only its own files", () => {
  for (const { folder: example } of listExamples(examples)) {
    const own = readdirSync(join(examples, example)).filter((n) => n !== "node_modules" && n !== ".DS_Store").sort();
    assert.ok(["README.md,app", "README.md,app,host"].includes(own.join()), `examples/${example} holds ${own.join(", ")}`);
    for (const codebase of own.filter((n) => n !== "README.md")) {
      const dir = join(examples, example, codebase);
      assert.ok(files(dir).includes("package.json"), `examples/${example}/${codebase} has no package.json`);
      for (const f of files(dir).filter((f) => /\.(ts|tsx|mts)$/.test(f))) {
        for (const [, spec] of readFileSync(join(dir, f), "utf8").matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]*)"/g)) {
          const target = relative(dir, resolve(dir, f, "..", spec));
          assert.ok(!target.startsWith(".."), `examples/${example}/${codebase}/${f} imports ${spec}, outside its package`);
        }
      }
    }
  }
});
