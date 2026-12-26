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
//   node scripts/account.mjs reopen <who>                           lets a deleted account in again, empty
//   node scripts/account.mjs wake <app DID>                         starts every file of an app once (onUpgrade runs)
//
// It talks to the cloud's Operator entrypoint (workers/cloud/operator.ts), which has no address: this starts a Worker on
// this machine (wrangler dev, at a random port, for this run's key only) bound to the deployed one, so it takes a wrangler
// sign-in that may deploy to the account. The same sign-in lists every object the cloud has (`all`), so no app that knows
// the person is missed. --local: to the cloud `pnpm dev` runs here instead.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { readJsonc } from "./jsonc.mjs";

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
const pass = Object.fromEntries(
  given("--pass=").map((p) => {
    const at = p.lastIndexOf("=");
    if (at < 1) die("--pass=<app DID>=@<handle>");
    return [p.slice(0, at), p.slice(at + 1)];
  }),
);
for (const f of flags) if (!["--names", "--unlist", "--local"].includes(f) && !/^--(from|skip|pass)=/.test(f)) die(`No such flag: ${f}`);
if (command === "ask" && !from) die("Say which address the request came from: --from=<email>.");

const root = join(import.meta.dirname, "..");
const cloud = readJsonc(readFileSync(join(root, "workers/cloud/wrangler.jsonc"), "utf8"));
const port = await new Promise((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const key = randomBytes(24).toString("hex");
const dir = mkdtempSync(join(tmpdir(), "alto-account-"));
writeFileSync(join(dir, "bridge.js"), `export default { fetch: (r, env) => (r.headers.get("x-key") === env.KEY ? env.OPERATOR.fetch(new Request("https://operator.internal/", { method: "POST", body: r.body, headers: { "content-type": "application/json" } })) : new Response(null, { status: 404 })) };\n`);
writeFileSync(
  join(dir, "wrangler.json"),
  JSON.stringify({
    name: "alto-operator-bridge",
    main: "bridge.js",
    compatibility_date: cloud.compatibility_date,
    account_id: cloud.account_id,
    vars: { KEY: key },
    services: [{ binding: "OPERATOR", service: cloud.name, entrypoint: "Operator", ...(flags.has("--local") ? {} : { remote: true }) }],
  }),
  { mode: 0o600 },
);
const wrangler = join(dirname(createRequire(import.meta.url).resolve("wrangler/package.json")), "bin/wrangler.js");
const child = spawn(process.execPath, [wrangler, "dev", "-c", join(dir, "wrangler.json"), "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0", "--show-interactive-dev-session=false"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
/** Who runs this, for the account's record. */
const by = (() => {
  try {
    return execFileSync("git", ["config", "user.email"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
})();
if (!by) die("Set git's user.email: the account's record says who ran this.");
let said = "";
for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (said = (said + d).slice(-4000)));
const stop = () => {
  child.kill();
  rmSync(dir, { recursive: true, force: true });
};
process.on("exit", stop);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));

async function call(body) {
  const res = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", headers: { "x-key": key }, body: JSON.stringify(body) });
  const answer = await res.json().catch(() => ({ message: `The cloud answered ${res.status}, and no JSON.` }));
  if (!res.ok) throw new Error(answer.message ?? `The cloud answered ${res.status}.`);
  return answer;
}
async function ready() {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) break;
    try {
      return await call({ op: "due" });
    } catch (e) {
      if (i > 60 && !/ECONNREFUSED|fetch failed/.test(`${e.message} ${e.cause?.code}`)) throw e;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Couldn't reach the cloud's operator.\n${said}`);
}

/** Every object there is of the classes that may name a person (operator.ts ALL): as Cloudflare lists them, or, --local, by their files. */
async function everyObject() {
  const all = { AppStore: [], MintStore: [], HookRelay: [], Inbox: [] };
  if (flags.has("--local")) {
    for (const of of Object.keys(all)) {
      const at = join(root, "workers/cloud/.wrangler/state/v3/do", `${cloud.name}-${of}`);
      if (existsSync(at)) all[of] = readdirSync(at).flatMap((f) => /^([0-9a-f]{64})\.sqlite$/.exec(f)?.[1] ?? []);
    }
    return all;
  }
  const token = execFileSync(process.execPath, [wrangler, "auth", "token"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").at(-1).trim();
  const get = async (path) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cloud.account_id}/workers/durable_objects/namespaces${path}`, { headers: { authorization: `Bearer ${token}` } });
    const answer = await res.json().catch(() => null);
    if (!answer?.success) throw new Error(`Cloudflare didn't list the cloud's objects (${res.status}): sign in again with wrangler login.`);
    return answer;
  };
  const classes = [];
  for (let page = 1; ; page++) {
    const { result } = await get(`?per_page=100&page=${page}`);
    classes.push(...result);
    if (result.length < 100) break;
  }
  for (const of of Object.keys(all)) {
    const one = classes.find((c) => c.script === cloud.name && c.class === of) ?? die(`Cloudflare lists no ${of}.`);
    for (let cursor = ""; ; ) {
      const { result, result_info } = await get(`/${one.id}/objects?limit=1000${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
      if (result.some((o) => typeof o.hasStoredData !== "boolean" || !/^[0-9a-f]{64}$/.test(o.id))) throw new Error("Cloudflare lists the cloud's objects in another way than this script knows: nothing was done.");
      all[of].push(...result.filter((o) => o.hasStoredData).map((o) => o.id));
      if (!(cursor = result_info?.cursor)) break;
    }
  }
  return all;
}

const day = (t) => new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const GRACE = 30 * 86_400_000;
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
      console.log(`    ${f.className}/${f.name}${f.called ? `  "${f.called}"` : ""}${f.size ? `  ${Math.ceil(f.size / 1024)} KB` : ""}${f.deleted ? `  in Trash since ${day(f.deleted)}` : ""}${f.people ? `  USED BY ${n(f.people, "OTHER PERSON").replace("PERSONs", "PEOPLE")}` : ""}${f.openWeb ? "  OPEN TO THE WEB" : ""}`);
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
  for (const { store, apps } of p.published) {
    console.log(`\nTheir apps in the store ${store} stay, as other people's files may run on them:`);
    for (const a of apps) console.log(`  ${a.slug}: ${a.listed ? "listed, taken out of the store with --unlist. ASK THEM FIRST" : "out of the store already"}${a.offered ? "" : ", never in production"}`);
  }
  console.log("\nNot here, see the runbook: the sign-in account, server logs (7 days), error reports, Cloudflare's recovery history (30 days), files on hosts of their own, link files with no owner.");
}
/** Sign-ins no provider said it ended, from the cloud's record: it has those of every run, and of one that stopped. */
const notEnded = (c) => {
  const left = Object.entries(c?.notEnded ?? {});
  if (left.length) console.log(`\nNOT ENDED THERE. Ask ${c.user} to remove Alto in these accounts themselves:`);
  for (const [place, why] of left) console.log(`  ${place}: ${why}`);
};
/** What has to be decided first: the cloud refuses it too, before anything is deleted. */
const undecided = (p) => p.published.some((s) => s.apps.some((a) => a.listed)) && !flags.has("--unlist");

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
    const all = ["plan", "ask", "delete"].includes(command) ? await everyObject() : undefined;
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
      await call({ op: "told", user });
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
      for (let at = undefined; at !== null; ) {
        const r = await call({ op: "run", user, all, by, at, skip, unlist: flags.has("--unlist") });
        for (const d of r.did) console.log(`  ${d}`);
        for (const f of r.failed) console.log(`  FAILED: ${f}`);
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
