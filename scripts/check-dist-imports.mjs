#!/usr/bin/env node
// A built package's entries load in plain Node: each publishConfig.exports entry is imported from dist, and anything
// that throws fails. The bundler can turn source that works into dist that doesn't (Vite inlined
// `new URL("..", import.meta.url)` as a data: URL, and 0.0.33's ./next threw on import), so npm-publish.yml runs
// this after the build, before packing.
//
//   node scripts/check-dist-imports.mjs packages/appos-client
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dir = resolve(process.argv[2] ?? "");
const { name, publishConfig } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const entries = Object.entries(publishConfig?.exports ?? {});
if (!entries.length) throw new Error(`${dir}: no publishConfig.exports to check`);

let failed = 0;
for (const [entry, target] of entries) {
  const file = typeof target === "string" ? target : target.default;
  const what = `${name}${entry.slice(1)} (${file})`;
  try {
    await import(pathToFileURL(join(dir, file)).href);
    console.log(`ok: ${what}`);
  } catch (error) {
    failed++;
    console.error(`::error::${what} throws in plain Node: ${error?.stack ?? error}`);
  }
}
if (failed) process.exit(1);
