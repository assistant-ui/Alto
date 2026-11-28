/**
 * The board app loads CLI files as they are, under Node (apps/board/src/actor/cli.ts imports text.ts, args.ts and
 * protocol.ts; `board dev-server` and the app's scripts run it so), and Node finds a TypeScript file only by its own
 * name: a ".js" import there is a file that isn't (AUI-459). So every file here but the tests imports the others
 * by ".ts" (tsc writes ".js": tsconfig rewriteRelativeImportExtensions) and has only syntax Node can strip
 * (erasableSyntaxOnly: no parameter properties, enums or namespaces), and any of them can be shared with the app.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

/** The sources, beside the tests' build (dist/ -> src/). */
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [join(dir, e.name)] : []));
/** A relative import's specifier: `from "./x"`, `import "./x"`, `import("./x")`. */
const RELATIVE = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.\.?\/[^"']+)["']/g;

test("every CLI source imports the others by .ts, so Node loads any of them as the board app does", () => {
  const files = sources(SRC);
  assert.ok(files.length > 20, `${files.length} sources found in ${SRC}`);
  const wrong = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(RELATIVE)].filter((m) => !m[1]!.endsWith(".ts")).map((m) => `${relative(SRC, file)}: "${m[1]}" (write it with .ts)`));
  assert.deepEqual(wrong, []);
});

test("Node loads a CLI source that imports others, as it is: the board app could share it", async () => {
  // prompts.ts imports skill.ts, protocol.ts and text.ts, and text.ts args.ts.
  const prompts = (await import(pathToFileURL(join(SRC, "prompts.ts")).href)) as { NO_BOARD?: unknown };
  assert.equal(typeof prompts.NO_BOARD, "string");
  const address = (await import(pathToFileURL(join(SRC, "address.ts")).href)) as { pageCliUrl?: unknown };
  assert.equal(typeof address.pageCliUrl, "function");
});
