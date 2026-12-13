#!/usr/bin/env node
// Before a deploy (deploy.mjs build): the modules every app backend loads (workers/cloud/runtime.ts backendModules:
// appos.js, appos-prims.js and the app's own app.js) are module source held in strings, which neither TypeScript nor
// the Worker's build reads. Here they load in workerd itself (Miniflare, wrangler's own copy), with the runtime's
// compatibility date and flags, the way the Worker Loader loads them: an import with no matching export ("does not
// provide an export named …", as 35858664 shipped), a module that throws while it loads, or one that does what Workers
// refuses at load (a fetch, a timer) fails the deploy instead of every app backend. Then appos.js must export the app's
// class, wrapped.
import { createRequire } from "node:module";
import { build } from "esbuild-wasm";

const bundled = (
  await build({
    entryPoints: ["workers/cloud/runtime.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    external: ["cloudflare:*", "node:*"],
    logLevel: "error",
  })
).outputFiles[0].text;
const { backendModules, COMPATIBILITY_DATE, COMPATIBILITY_FLAGS } = await import(`data:text/javascript;base64,${Buffer.from(bundled).toString("base64")}`);

// An app as a deploy stores it: one Durable Object class, which appos.js wraps and re-exports.
const app = `import { DurableObject } from "cloudflare:workers";\nexport class App extends DurableObject {}\n`;
const sources = backendModules(app, ["App"], { attachFirst: true, storageBytes: 1 });
// The check's own entry: it loads appos.js and answers what it exports, and whether each of appos-prims.js's exports
// is defined (one that is there but undefined links and still breaks appos.js; a missing one fails the link).
const entry = `import * as appos from "./appos.js";
import * as app from "./app.js";
import * as prims from "./appos-prims.js";
export default {
  fetch() {
    const failures = [];
    for (const [name, value] of Object.entries(prims)) if (value === undefined) failures.push("appos-prims.js's " + name + " is undefined");
    if (typeof appos.App !== "function") failures.push("appos.js doesn't export the app's class App");
    else if (appos.App === app.App) failures.push("appos.js exports the app's class App unwrapped");
    return Response.json({ failures, exports: Object.keys(appos) });
  },
};`;

const { Miniflare } = await import(createRequire(createRequire(import.meta.url).resolve("wrangler/package.json")).resolve("miniflare"));
const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "runtime-check",
        compatibilityDate: COMPATIBILITY_DATE,
        compatibilityFlags: [...COMPATIBILITY_FLAGS],
        manifest: {
          mainModule: "check.js",
          modules: Object.fromEntries([["check.js", entry], ...Object.entries(sources).map(([path, { js }]) => [path, js])].map(([path, contents]) => [path, { type: "esm", contents }])),
        },
      },
    },
  ],
});
let failures;
let exports = [];
try {
  const res = await mf.dispatchFetch("http://check/");
  const text = await res.text();
  try {
    ({ failures, exports } = JSON.parse(text));
  } catch {
    failures = [`the modules didn't load: ${text.slice(0, 500)}`];
  }
} catch (e) {
  failures = [`the modules didn't load: ${e instanceof Error ? e.message : String(e)}`];
} finally {
  await mf.dispose().catch(() => {});
}
if (failures.length) {
  console.error(`The runtime's modules don't load in workerd:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`runtime modules load in workerd (${COMPATIBILITY_DATE}): ${Object.keys(sources).join(", ")}; appos.js exports ${exports.join(", ")}`);
