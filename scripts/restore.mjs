#!/usr/bin/env node
// Takes one file of Alto Cloud back to an earlier moment. workers/cloud/RESTORE.md is the runbook: read it first.
//   node scripts/restore.mjs find   <address>                    the app DID and file id of the file at /<handle>/<folders>/<name>
//   node scripts/restore.mjs run    <app DID> <file id> <time>   shows what it would do, asks, then restores
//   node scripts/restore.mjs undo   <restore id>                 asks, then takes a restore back
//   node scripts/restore.mjs finish <restore id>                 goes on with one that broke off
//   node scripts/restore.mjs cancel <restore id>                 gives up one that broke off before the rewind
// <file id>: cloud-<Class>-<key>. <time>: with its zone, 2026-12-20T17:30:00Z.
//
// It calls RestoreEntry through a remote service binding, with CLOUDFLARE_API_TOKEN, a token that may deploy
// Alto's Workers. --local reaches a `cf dev` of the cloud Worker instead, where Cloudflare has no history to restore from.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { getPlatformProxy } from "wrangler";
import cloud from "../workers/cloud/cloudflare.config.ts";

const local = process.argv.includes("--local");
const [what, ...args] = process.argv.slice(2).filter((a) => a !== "--local");
if (args.length !== { find: 1, run: 3, undo: 1, finish: 1, cancel: 1 }[what]) {
  console.error("usage: restore.mjs find <address>, run <app DID> <file id> <time>, or undo|finish|cancel <restore id>");
  process.exit(2);
}
if (!local && !process.env.CLOUDFLARE_API_TOKEN) {
  console.error("Set CLOUDFLARE_API_TOKEN to a Cloudflare token that may deploy Alto's Workers: nothing was done.");
  process.exit(2);
}
// As a link from Share has it: did%3Aweb%3A….
if (what === "run" && /^did%3A/i.test(args[0])) args[0] = decodeURIComponent(args[0]);
if (what === "run" && !args[0].startsWith("did:")) {
  console.error("Give the app's DID, such as did:web:alto-os.com:apps:stickies.");
  process.exit(2);
}
const at = what === "run" ? Date.parse(args[2]) : undefined;
if (what === "run" && (!/(Z|[+-]\d\d:\d\d)$/.test(args[2]) || Number.isNaN(at))) {
  console.error("Give the time with its zone, such as 2026-12-20T17:30:00Z.");
  process.exit(2);
}
/** A person types `phrase`, or nothing happens. */
const confirm = async (phrase) => {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal: a person confirms it.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Type this to go ahead:\n  ${phrase}\n> `);
  rl.close();
  if (answer.trim() !== phrase) throw new Error("Not confirmed: nothing was changed.");
};
const print = (o) => console.log(JSON.stringify(o, null, 2));

const dir = mkdtempSync(join(tmpdir(), "alto-restore-"));
const configPath = join(dir, "wrangler.json");
const service = { binding: "RESTORE", service: cloud.worker.name, entrypoint: "RestoreEntry", ...(local ? {} : { remote: true }) };
writeFileSync(configPath, JSON.stringify({ name: "alto-restore", compatibility_date: cloud.worker.compatibilityDate, account_id: cloud.accountId, services: [service] }));
let proxy;
try {
  proxy = await getPlatformProxy({ configPath, persist: false, remoteBindings: !local });
  const { RESTORE } = proxy.env;
  const by = userInfo().username;
  const finish = async (id) => {
    console.log(`Restore ${id}. The file is shut until this is done, a few seconds. If this breaks off: node scripts/restore.mjs finish ${id}`);
    const done = await RESTORE.finish(id);
    print(done);
    if (done.failed) throw new Error(`Nothing was changed: ${done.failed}`);
  };
  if (what === "find") print(await RESTORE.find(args[0]));
  else if (what === "run") {
    print(await RESTORE.look(args[0], args[1], at));
    console.log("\nEverything written to this file since then goes.");
    await confirm(`${args[1]} ${new Date(at).toISOString()}`);
    await finish(await RESTORE.start(args[0], args[1], at, by));
  } else if (what === "undo") {
    console.log("Everything written to this file since that restore goes.");
    await confirm(args[0]);
    await finish(await RESTORE.undo(args[0], by));
  } else if (what === "finish") await finish(args[0]);
  else {
    await RESTORE.cancel(args[0]);
    console.log("Cancelled. The file is as it was.");
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  await proxy?.dispose();
  rmSync(dir, { recursive: true, force: true });
}
