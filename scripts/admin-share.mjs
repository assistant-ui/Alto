#!/usr/bin/env node
// For Alto's admins: prepares a change of who somebody's file, or a key Mint holds for an app, is shared with. It changes
// nothing itself: it prints a link, good once and for 15 minutes, where the admin reads the change and confirms it with
// their passkey. So an agent on the admin's sign-in may run it. workers/cloud/identity/accounts/admin-changes.ts has the rules.
//
//   node scripts/admin-share.mjs add <app DID> @handle --reason "…"                         may sign for the app
//   node scripts/admin-share.mjs add <file's address> @handle --as viewer|editor --reason "…"
//   node scripts/admin-share.mjs remove <app DID | file's address> @handle --reason "…"
//   node scripts/admin-share.mjs log [--before <n>]                                          what admins changed, newest first
//
// One file or app, and one person, a link. The owner reads the reason, and the log keeps it for good:
// name nobody in it. Every ask is in the log, at most 30 an hour.
// The sign-in is the CLIs' (node apps/mint/cli/mint.ts login); MINT_HOST points it at another Alto, a dev server's.
import { parseArgs } from "node:util";
import { mintHeaders, MINT_HOST } from "../packages/cli/dev/mint-client.ts";
import { fetchMessage, saidLine } from "../packages/cli/src/printable.ts";

const die = (text) => {
  console.error(text);
  process.exit(1);
};
const USAGE = 'node scripts/admin-share.mjs add|remove <app DID | file\'s address> @handle [--as viewer|editor] --reason "…", or log [--before <n>]';

async function cloud(path, body) {
  const url = `${MINT_HOST}/api/cloud/cli/admin/${path}`;
  const method = body ? "POST" : "GET";
  const auth = await mintHeaders(MINT_HOST, method, url).catch((error) => die(error.message));
  const headers = { ...auth, ...(body ? { "content-type": "application/json" } : {}) };
  const res = await fetch(url, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).catch((error) => {
    // Node puts connection errors in the cause. An error without one can quote MINT_HOST, a password in it included.
    if (!error.cause) die("Couldn't send the request to Alto. Check MINT_HOST and your sign-in.");
    return die(`Alto didn't answer (${saidLine(fetchMessage(error))}).`);
  });
  const answer = await res.json().catch(() => null);
  if (!res.ok) die(answer?.message ?? `Alto answered ${res.status}.`);
  return answer ?? die("Alto's answer didn't arrive whole.");
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { as: { type: "string" }, reason: { type: "string" }, before: { type: "string" } } });
const [command, ...rest] = positionals;
if (command === "log") {
  const { entries, handles } = await cloud(`log${values.before ? `?before=${encodeURIComponent(values.before)}` : ""}`);
  for (const [id, handle] of Object.entries(handles)) console.log(`@${handle} is ${id} now`);
  for (const e of entries) console.log(JSON.stringify({ ...e, at: new Date(e.at).toISOString() }));
} else if (command === "add" || command === "remove") {
  const [what, person, more] = rest;
  if (!what || !person?.startsWith("@") || more || !values.reason) die(USAGE);
  const key = what.startsWith("did:");
  if (command === "add" && !key && !values.as) die("Say as what: --as viewer or --as editor.");
  const role = command === "remove" ? null : key ? "signer" : values.as;
  const { path, expires } = await cloud("changes", { what, person, role, reason: values.reason });
  // The shell's own address: the CLIs' host sends its pages there.
  const page = new URL(path, MINT_HOST === "https://appos.assistant-ui.workers.dev" ? "https://alto-os.com" : MINT_HOST);
  console.log(`Nothing is changed yet. An admin confirms it here, until ${new Date(expires).toLocaleTimeString()}:\n${page}`);
} else die(USAGE);
