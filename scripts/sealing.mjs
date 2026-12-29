#!/usr/bin/env node
// Which secret seals what Alto Cloud keeps sealed. workers/cloud/SECRETS.md is the runbook: read it first.
//   node scripts/sealing.mjs count   how many values name each secret. Changes nothing, opens nothing
//   node scripts/sealing.mjs move    asks, then seals again whatever the current secret didn't. Safe to stop and start over
//
// It talks to the cloud's Operator entrypoint with this machine's wrangler sign-in (operator.mjs). It sees counts and
// objects' ids, never a value or a secret. --local: to the cloud `pnpm dev` runs here instead.
import { createInterface } from "node:readline/promises";
import { operator } from "./operator.mjs";

const [what, ...flags] = process.argv.slice(2);
if (!["count", "move"].includes(what) || flags.some((f) => f !== "--local")) {
  console.error("usage: sealing.mjs count|move [--local]");
  process.exit(2);
}
const local = flags.includes("--local");
if (what === "move" && !local) {
  if (!process.stdin.isTTY) {
    console.error("Run this in a terminal: a person confirms it.");
    process.exit(2);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question("This seals stored credentials again, in the deployed cloud. Type move to go ahead: ");
  rl.close();
  if (answer.trim() !== "move") {
    console.error("Not confirmed: nothing was changed.");
    process.exit(1);
  }
}

/** operator.ts SEALING. */
const SEALING = ["AiAccount", "GithubAccount", "AppStore", "MintStore", "RecoveryLog"];
/** Objects asked in one call. */
const PART = 100;

try {
  const { call, ready, everyObject } = await operator({ local });
  await ready();
  const all = await everyObject(SEALING);
  const total = {};
  const failed = [];
  let current;
  for (const of of SEALING) {
    const by = {};
    for (let i = 0; i < all[of].length; i += PART) {
      const r = await call({ op: "sealed", of, ids: all[of].slice(i, i + PART), move: what === "move" });
      if (current && r.current !== current) throw new Error("The cloud's current secret changed meanwhile: run this again once it is the same everywhere.");
      current = r.current;
      failed.push(...r.failed);
      for (const [k, count] of Object.entries(r.by)) (by[k] = (by[k] ?? 0) + count), (total[k] = (total[k] ?? 0) + count);
    }
    console.log(`${of}: ${all[of].length} objects${Object.entries(by).map(([k, count]) => `, ${count} by ${k}`).join("")}`);
  }
  for (const f of failed) console.log(`FAILED: ${f}`);
  const { [current]: done = 0, ...others } = total;
  const left = Object.values(others).reduce((a, b) => a + b, 0);
  console.log(`\nThe current secret is ${current ?? "not known (nothing to ask)"}. It sealed ${done} values; ${left} name another or none${failed.length ? `. ${failed.length} objects failed, named above` : ""}.`);
  if (failed.length) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  process.exit();
}
