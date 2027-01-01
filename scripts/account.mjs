#!/usr/bin/env node
// Deletes one person's Alto account: workers/cloud/DELETING-ACCOUNTS.md says when and how.
//
//   node scripts/account.mjs plan <email | @handle | id> [--names]   what would be deleted, and what stays. Changes nothing
//   node scripts/account.mjs ask <who> --from=<email>               they asked, from that address: starts the 30 days
//                                                                  [--pass=<app DID>=@<handle>]… who gets a key Mint holds for them
//   node scripts/account.mjs cancel <who>
//   node scripts/account.mjs due                                    every account asked for, and when it is due
//   node scripts/account.mjs lock <who>                             after the 30 days: shuts the account out
//   node scripts/account.mjs delete <who> [--unlist] [--skip="<what failed>"]…                70 minutes later: shows the plan, asks, deletes
//                                                                  [--abuse] we close it ourselves: no file passes to somebody on it.
//                                                                  The account's record keeps it for every later run
//                                                                  --lines=<file> writes which shared file went to whom, and nothing
//                                                                  else, to a file of yours. Delete it once the deletion is verified,
//                                                                  30 days after it at most (step 6)
//   node scripts/account.mjs reopen <who>                           lets a deleted account in again, empty
//   node scripts/account.mjs wake <app DID>                         starts every file of an app once (onUpgrade runs)
//
// It talks to the cloud's Operator entrypoint with this machine's wrangler sign-in (operator.mjs), which also lists every
// object the cloud has (`all`), so no app that knows the person is missed. --local: to the cloud `pnpm dev` runs here instead.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { operator } from "./operator.mjs";
import { ALL as NAMING, GRACE_MS as GRACE } from "../workers/cloud/identity/accounts/operator-policy.ts";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const [command, who] = args.filter((a) => !a.startsWith("--"));
const COMMANDS = { plan: 1, ask: 1, cancel: 1, due: 0, lock: 1, delete: 1, reopen: 1, told: 1, wake: 1 };
const die = (text) => {
  console.error(text);
  process.exit(1);
};
if (!Object.hasOwn(COMMANDS, command ?? "") || (COMMANDS[command] && !who)) die("node scripts/account.mjs plan|ask|cancel|lock|delete|told|reopen <email | @handle | id>, due, or wake <app DID>. See workers/cloud/DELETING-ACCOUNTS.md.");
const from = [...flags].find((f) => f.startsWith("--from="))?.slice("--from=".length);
const given = (flag) => [...flags].filter((f) => f.startsWith(flag)).map((f) => f.slice(flag.length));
/** What failed for good, by the name the run gave it: left out, and written into the account's record. */
const skip = given("--skip=");
/** Where to write which shared file went to whom, on this machine alone: it is kept nowhere else. Nothing more goes in: the privacy policy says what it holds. */
const [lines] = given("--lines=");
const pass = Object.fromEntries(
  given("--pass=").map((p) => {
    const at = p.lastIndexOf("=");
    if (at < 1) die("--pass=<app DID>=@<handle>");
    return [p.slice(0, at), p.slice(at + 1)];
  }),
);
for (const f of flags) if (!["--names", "--unlist", "--local", "--gone", "--abuse"].includes(f) && !/^--(from|skip|pass|lines)=/.test(f)) die(`No such flag: ${f}`);
if (command === "ask" && !from) die("Say which address the request came from: --from=<email>.");

/** Who runs this, for the account's record. */
const by = (() => {
  try {
    return execFileSync("git", ["config", "user.email"], { cwd: join(import.meta.dirname, ".."), encoding: "utf8" }).trim();
  } catch {
    return "";
  }
})();
if (!by) die("Set git's user.email: the account's record says who ran this.");
const { call, ready, everyObject } = await operator({ local: flags.has("--local") });

const day = (t) => new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const n = (count, word) => count && `${count} ${word}${count === 1 ? "" : "s"}`;

/** What becomes of a handle, in words. */
const becomes = { "the app's": "stays: an app has its address, and it still leads there", "nobody's": "nobody can take it again, and only a hash of it stays" };

function show(p) {
  const { email, verified, at, since, handles } = p.about;
  const handle = handles.find((h) => h.now)?.handle;
  console.log(`\nAccount ${p.user}${handle ? ` (@${handle}${since ? `, since ${day(since)}` : ""})` : ""}${p.team ? "  ON THE TEAM: it can't be deleted this way" : ""}`);
  console.log(`  ${email ? `${email}, ${verified ? "confirmed" : "NOT CONFIRMED"}, as of ${day(at)}` : "no email kept"}`);
  if (p.closing) console.log(`Asked for ${day(p.closing.asked)}, due ${day(p.closing.asked + GRACE)}${p.closing.locked ? `, locked ${day(p.closing.locked)}` : ""}${p.closing.done ? `, DELETED ${day(p.closing.done)}` : ""} (by ${p.closing.by})`);
  if (p.closing?.skipped.length) console.log(`LEFT OUT, and may still name them:\n  ${p.closing.skipped.join("\n  ")}`);
  console.log("\nWould be deleted:");
  for (const a of p.apps) {
    if (a.files.length) console.log(`  ${a.app}: ${n(a.files.length, "file")}`);
    for (const f of a.files)
      console.log(`    ${f.className}/${f.name}${f.called ? `  "${f.called}"` : ""}${f.size ? `  ${Math.ceil(f.size / 1024)} KB` : ""}${f.deleted ? `  in Trash since ${day(f.deleted)}` : ""}${f.people ? `  USED BY ${n(f.people, "OTHER PERSON").replace("PERSONs", "PEOPLE")}` : ""}${f.handOver === "waits" ? "  WAITING TO BE HANDED OVER" : f.handOver === "accepted" ? "  ACCEPTED" : f.handOver ? "  DIDN'T SAY WHETHER IT WAITS TO BE HANDED OVER: plan again" : ""}${f.passes && !f.deleted ? (flags.has("--abuse") || p.closing?.abuse ? "  DELETED TOO (--abuse)" : `  NOT DELETED: GOES TO @${f.passes}${f.byLink ? ", WHO JOINED BY A LINK" : ""}`) : ""}${f.openWeb ? "  OPEN TO THE WEB" : ""}`);
  }
  const knowing = p.apps.filter((a) => !a.files.length && !a.shared);
  const more = [
    ...p.providers.map((id) => `the ${id} sign-in, ended there too when it answers`),
    n(p.connections, "server connection"), p.aiKey && "the AI key, and what each app may spend", n(p.sessions, "agent session"), n(p.hosts, "agent host"), n(p.relays, "webhook relay"),
    n(p.notices, "notice"), n(p.invites, "invite"), n(p.devices, "device with notifications"), p.signIn && "the name, picture and email Alto keeps", p.discord && "the Discord link",
    knowing.length && `what ${n(knowing.length, "more app")} know of them: ${knowing.map((a) => a.app).join(", ")}`,
  ].filter(Boolean);
  for (const m of more) console.log(`  ${m}`);
  if (p.empty) console.log("  nothing: the cloud holds nothing of this account");
  if (handles.length) console.log("\nTheir handles:");
  for (const h of handles) console.log(`  @${h.handle}${h.now ? "" : " (given up)"}: ${becomes[h.becomes]}`);
  if (p.keys.length) console.log("\nKeys Mint holds:");
  for (const k of p.keys) console.log(`  ${k.did}: ${!k.owner ? "someone else's; they no longer sign with it" : k.passes ? `PASSES to ${k.passes}, as they asked` : k.members.length ? `has NO OWNER then. ${k.members.join(", ")} still sign its builds; nobody can share, move or remove it. To pass it on: ask with --pass=${k.did}=@<one of them>` : "DELETED: nobody can publish this app as them again. Copies people have keep running"}`);
  const shared = p.apps.reduce((s, a) => s + a.shared, 0);
  if (shared) console.log(`\nThey leave ${n(shared, "file")} of other people. What they wrote there stays, without their name from Alto.`);
  if (p.published.length) console.log("\nTheir apps in the store alto.town stay, as other people's files may run on them:");
  for (const a of p.published) console.log(`  ${a.slug}: ${a.listed ? "listed, taken out of the store with --unlist. ASK THEM FIRST" : "out of the store already"}${a.offered ? "" : ", never in production"}`);
  console.log("\nNot here, see the runbook: the sign-in account, server logs (7 days), error reports, Cloudflare's recovery history (30 days), files on hosts of their own, link files with no owner.");
}
/** Sign-ins no provider said it ended, from the cloud's record: it has those of every run, and of one that stopped. */
const notEnded = (c) => {
  const left = Object.entries(c?.notEnded ?? {});
  if (left.length) console.log(`\nNOT ENDED THERE. Ask ${c.user} to remove Alto in these accounts themselves:`);
  for (const [place, why] of left) console.log(`  ${place}: ${why}`);
};
/** What has to be decided first: the cloud refuses it too, before anything is deleted. */
const undecided = (p) => p.published.some((a) => a.listed) && !flags.has("--unlist");

try {
  const { closings } = await ready();
  if (command === "due") {
    for (const c of closings) console.log(`${c.skipped.length ? `${c.skipped.length} LEFT OUT  ` : ""}${c.user}  asked ${day(c.asked)}  due ${day(c.asked + GRACE)}${c.locked ? `  locked ${day(c.locked)}` : ""}${c.done ? `  deleted ${day(c.done)}` : ""}`);
    for (const c of closings) notEnded(c);
    if (!closings.length) console.log("Nobody asked.");
  } else if (command === "wake") {
    let woke = 0, failed = 0;
    for (let after = 0; after !== null; ) {
      const r = await call({ op: "wake", app: who, after });
      (woke += r.woke), (failed += r.failed), (after = r.next);
    }
    console.log(`${woke} files started, ${failed} failed.`);
    if (failed) process.exitCode = 1;
  } else {
    const { user } = await call({ op: "find", ...(who.startsWith("@") ? { handle: who } : who.includes("@") ? { email: who } : { user: who }) });
    if (!user) throw new Error(`Nobody here by ${who}. Only a confirmed address finds someone, and one that two accounts used finds neither: use the id, from the accounts dashboard.`);
    const all = ["plan", "ask", "delete"].includes(command) ? await everyObject(NAMING) : undefined;
    const plan = () => call({ op: "plan", user, all, skip, names: flags.has("--names") });
    if (command === "plan") show(await plan());
    else if (command === "ask") {
      show(await plan());
      const { closing } = await call({ op: "ask", user, all, from, by, pass });
      console.log(`\nAsked. Nothing changes until ${day(closing.asked + GRACE)}. To stop it: node scripts/account.mjs cancel ${user}`);
    } else if (command === "cancel") {
      await call({ op: "cancel", user });
      console.log("Cancelled.");
    } else if (command === "lock") {
      await call({ op: "lock", user, by });
      console.log("Locked: they can't use Alto now. Delete from 70 minutes on.");
    } else if (command === "told") {
      await call({ op: "told", user, gone: flags.has("--gone") });
      console.log("The list of what wasn't ended is gone from the record.");
    } else if (command === "reopen") {
      await call({ op: "reopen", user, by });
      console.log("Open again: whoever signs in to it starts with an empty account.");
    } else {
      const p = await plan();
      show(p);
      if (undecided(p)) throw new Error("Nothing was deleted. Ask them about the listed apps above, then run it with --unlist.");
      for (const s of skip) console.log(`LEFT OUT: ${s}. It may go on naming them, and the record says so.`);
      const { email } = p.about;
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const typed = await rl.question(`\nThis can't be undone. Type the address the request came from${email ? "" : " (none is kept: type the id)"}: `);
      rl.close();
      if (typed.trim().toLowerCase() !== (email ?? user).toLowerCase()) throw new Error("That isn't this account's: nothing was deleted.");
      // A file that can't be written stops it here, before anything is deleted.
      if (lines) appendFileSync(lines, "", { mode: 0o600 });
      for (let at = undefined; at !== null; ) {
        const r = await call({ op: "run", user, all, by, at, skip, unlist: flags.has("--unlist"), abuse: flags.has("--abuse") });
        for (const d of r.did) console.log(`  ${d}`);
        for (const f of r.failed) console.log(`  FAILED: ${f}`);
        if (lines) for (const p of r.passed) appendFileSync(lines, `${p.file} went to ${p.to}\n`, { mode: 0o600 });
        at = r.next;
      }
      console.log(`\nDeleted from the cloud, and every app's store asked again: nothing is left${skip.length ? `, but for the ${skip.length} left out` : ""}. The account stays shut out. Now the sign-in account and the rest of the runbook.`);
      notEnded((await call({ op: "due" })).closings.find((c) => c.user === user));
    }
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  process.exit();
}
