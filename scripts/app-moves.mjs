#!/usr/bin/env node
// The first-party apps' move to alto-os.com (AUI-1063, workers/dashboard/app-moves.ts): every app whose DID is
// did:web:appos.assistant-ui.workers.dev:apps:<app> (a did.json in workers/dashboard/public/apps/<app>/) moves to
// did:web:alto-os.com:apps:<app>, which the same Worker serves on alto-os.com with the key Mint holds and the old DID named in it.
//
//   node scripts/app-moves.mjs keys      Mint makes the P-384 key of each new DID that has no document yet, into
//                                        workers/dashboard/app-new-keys.json: once landed and deployed, alto-os.com
//                                        serves its document, naming the old DID. Harmless: the old one says nothing yet
//   node scripts/app-moves.mjs prove     signs the proof of each app's move that has none yet with the key Mint holds
//                                        for the old DID (once the new document is live), into
//                                        workers/dashboard/app-moves.json, checked against the old document's keys; the
//                                        proofs there already stay as they are. ALTO_APPS_MOVED is "1" in
//                                        workers/dashboard/wrangler.jsonc, so LANDING A PROOF STARTS THAT APP'S MOVE: its
//                                        old document says AltoMovedTo once deployed. Simon's to approve. An app with
//                                        a set time (workers/cloud/identity/did/move-times.ts) then MOVES FOR GOOD at the host's first
//                                        check: taking its proof out again cancels nothing. Any other is held 72 hours,
//                                        and taking the proof out while the move is pending cancels it
//   node scripts/app-moves.mjs dry-run   what landing the proofs here changes, read live: per app, the entry its old
//                                        document gains, whether the move would hold (proof, new document, a build on its
//                                        feed no older than the old DID's newest), and whether it commits at once or after 72 hours. Exits 1 when an app with
//                                        a proof here isn't ready, one the host committed would lose its proof, or a live
//                                        alto-os.com document would go or list fewer keys
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FROM_MINT, keyedDid, movedToEntry, newDid, newDocument, newFeedPath, NEW_HOST, NEW_KEYS, MOVED_FIRST, oldApp, oldDid, oldDocument, OLD_HOST, servedOnNew } from "../workers/dashboard/app-moves.ts";
import { checkMove, keysFromDidDocument, movedFromDidDocument, movedToFromDidDocument, parseDid, readDidDocument, verifyMoveProof } from "../packages/app-bundle/src/swbn/identity.ts";
import { fetchDidDocument } from "../packages/app-bundle/src/swbn/did-fetch.ts";
import { verifyBundle } from "../packages/app-bundle/src/swbn/verify.ts";
import { MOVE_HOLD_HOURS, MOVE_HOLD_MS, SET_TIMES } from "../workers/cloud/identity/did/move-times.ts";
import { committedApps, logEntries } from "./release/committed-apps.mjs";
import { newestBuild } from "./release/app-store.mjs";
import { MINT_HOST, mintHeaders } from "../apps/mint/cli/sign-client.ts";

const repo = resolve(import.meta.dirname, "..");
const dir = join(repo, "workers/dashboard/public/apps");
const proofsFile = join(repo, "workers/dashboard/app-moves.json");
const keysFile = join(repo, "workers/dashboard/app-new-keys.json");
const wrangler = join(repo, "workers/dashboard/wrangler.jsonc");

/** Every first-party app with a DID document here, by folder, with its document. */
const apps = readdirSync(dir)
  .filter((a) => existsSync(join(dir, a, "did.json")))
  .map((app) => ({ app, doc: JSON.parse(readFileSync(join(dir, app, "did.json"), "utf8")) }))
  // Only apps this repo publishes (apps/<app>): a DID document alone has no build to move to.
  .filter(({ app, doc }) => oldApp(doc.id) === app && existsSync(join(repo, "apps", app, "manifest.json")));

/** DID documents as Alto reads them: straight from their hosts, no redirects. */
const fetcher = (u) => fetchDidDocument(new URL(u, "https://cli.invalid"));

const [command] = process.argv.slice(2);

if (command === "keys") {
  const keys = JSON.parse(readFileSync(keysFile, "utf8"));
  for (const { app } of apps) {
    if (keys[app] || MOVED_FIRST.has(app)) continue;
    // Mint says why it refused (not signed in: mint login) on stderr. A DID with no document yet needs no proof.
    const out = execFileSync(process.execPath, [join(repo, "apps/mint/cli/mint.ts"), "key", "create", newDid(app), "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    const key = JSON.parse(out).key;
    if (typeof key !== "string" || parseDid(`did:key:${key}`)?.key.type !== "p384") throw new Error(`${app}: Mint didn't answer a P-384 key for ${newDid(app)}.`);
    keys[app] = key;
    // Kept as each is made: Mint makes a DID's key once.
    writeFileSync(keysFile, `${JSON.stringify(keys, null, 2)}\n`);
    console.log(`${app}: Mint holds ${newDid(app)}'s key ${key}.`);
  }
} else if (command === "prove") {
  // A proof there already stays: re-signing one would change a move that may be under way.
  const proofs = JSON.parse(readFileSync(proofsFile, "utf8"));
  const missing = [];
  let signed = 0;
  for (const { app, doc } of apps) {
    if (proofs[app]) continue;
    const from = oldDid(app);
    const proof = await mintProof(from, newDid(app)).catch((e) => console.error(`${app}: Mint: ${e.message}`));
    // The proof counts only if a key the old document lists signed it.
    if (!proof || !(await verifyMoveProof(from, newDid(app), proof, keysFromDidDocument(doc, from)))) {
      if (proof) console.error(`${app}: Mint's key isn't one ${from}'s document lists. Left out.`);
      missing.push(app);
      continue;
    }
    proofs[app] = proof;
    signed++;
  }
  writeFileSync(proofsFile, `${JSON.stringify(proofs, null, 2)}\n`);
  console.log(`Signed ${signed} new moves into ${proofsFile} (${Object.keys(proofs).length} of ${apps.length} have one).`);
  if (missing.length) console.log(`No proof from Mint for: ${missing.join(", ")}.`);
} else if (command === "dry-run") {
  const live = /"ALTO_APPS_MOVED":\s*"1"/.test(readFileSync(wrangler, "utf8"));
  console.log(`ALTO_APPS_MOVED is ${live ? "set: a proof landed here starts its app's move" : "unset: no old document says it moved"}.\n`);
  // Moved for good: their new DIDs are live, so their documents must stay, and their proofs with them (each install that
  // comes back later checks its move by it).
  const entries = await logEntries();
  const committed = await committedApps(entries);
  // The log sets a time only on an app's first entry: one it knows already waits the whole 72 hours.
  const known = new Set(entries.map((e) => oldApp(e.from)));
  const atOnce = (app) => !known.has(app) && Object.hasOwn(SET_TIMES, app) && Date.now() >= Date.parse(SET_TIMES[app]) + MOVE_HOLD_MS;
  const when = (app) =>
    committed.has(app) ? "committed already: it moved for good" : !movedToEntry(app) ? undefined : atOnce(app) ? "commits AT ONCE, for good, at the host's first check: taking the proof out cancels nothing" : `commits after ${MOVE_HOLD_HOURS} hours: taking the proof out before then cancels it`;
  // A did:key's move needs no proof here; Alto examples' is in app-moves.ts.
  const lost = [...committed].filter((app) => !movedToEntry(app) && (app === FROM_MINT.app ? !FROM_MINT.proof : !keyedDid(app)));
  const gone = await documentsLost(committed);
  const notReady = [];
  const broken = [];
  let ready = 0;
  for (const a of apps) {
    const { ok, text } = await readiness(a);
    if (ok) ready++;
    else if (committed.has(a.app)) broken.push(a.app);
    else if (movedToEntry(a.app)) notReady.push(a.app);
    console.log(when(a.app) ? `${text}  move: ${when(a.app)}\n` : text);
  }
  console.log(`${ready} of ${apps.length} ready. Not moved here: a DID document with no app here, did:key apps, other hosts' did:web, Mint's did:web:${OLD_HOST}:mint:… apps.`);
  if (lost.length) console.error(`app-moves: moved for good, and this checkout drops their proof: ${lost.join(", ")}. Put it back.`);
  if (gone.length) console.error(`app-moves: builds signed as these verify against their live alto-os.com documents, which this checkout would break:\n  ${gone.join("\n  ")}`);
  if (broken.length) console.error(`app-moves: moved for good, and something above is wrong: ${broken.join(", ")}. Run it again, then fix that; their proofs and documents stay.`);
  if (notReady.length) console.error(`app-moves: not moved yet, and not ready: ${notReady.join(", ")}. Make them ready before landing, or take their proofs out of ${proofsFile} (${notReady.filter(atOnce).length ? `before landing only: ${notReady.filter(atOnce).join(", ")} would move for good at the host's first check` : "while a move is pending, that cancels it"}).`);
  if (lost.length || gone.length || broken.length || notReady.length) process.exitCode = 1;
} else {
  console.error("usage: node scripts/app-moves.mjs keys | prove | dry-run");
  process.exit(1);
}

/**
 * What this checkout would take from the alto-os.com documents live now, whoever's app and moved or not: a document that
 * would go, or a key one lists that it would no longer. The folders are origin/main's too, and the apps the host
 * committed (`committed`), whose documents must be there whatever the folders say.
 */
async function documentsLost(committed) {
  const main = execFileSync("git", ["ls-tree", "-d", "--name-only", "origin/main:workers/dashboard/public/apps"], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean);
  const found = await Promise.all(
    [...new Set([...committed, ...main, ...readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [e.name] : []))])].map(async (app) => {
      const did = newDid(app);
      const { reached, doc: live } = await readDidDocument(did, fetcher);
      if (!reached) return [`${app}: couldn't read its live document: run it again`];
      const file = join(dir, app, "did.json");
      const doc = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
      const next = servedOnNew(app, doc);
      if (!live) return committed.has(app) ? [`${app}: moved for good, and alto-os.com serves no document for it${next ? " (landing this checkout brings it back)" : ""}`] : [];
      if (!next) return [`${app}: its document would go`];
      const missing = keysFromDidDocument(live, did).filter((k) => !keysFromDidDocument(next, did).includes(k));
      return missing.length ? [`${app}: its document would no longer list ${missing.join(", ")}`] : [];
    }),
  );
  return found.flat();
}

/** The proof signed by the key Mint holds for `from` (mint key sign-move): `to`'s live document must name `from` back. */
async function mintProof(from, to) {
  const url = `${MINT_HOST}/api/cloud/cli/mint/call`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await mintHeaders(MINT_HOST, "POST", url)) },
    body: JSON.stringify({ op: "key-sign-move", input: { did: from, to } }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message ?? `answered ${res.status}`);
  return body.proof;
}

async function readDoc(did) {
  const res = await fetcher(`/__alto/did?id=${encodeURIComponent(did)}`);
  return res.ok ? res.json() : undefined;
}

/** The newest build the new DID's feed lists, checked as signed by the new DID; or why not. */
async function newestOnFeed(app, did) {
  const res = await fetch(`https://${NEW_HOST}${newFeedPath(app)}`).catch(() => undefined);
  if (!res?.ok) return `none (${res ? res.status : "unreachable"})`;
  const newest = (await res.json()).versions?.[0];
  if (!newest) return "none";
  // Whoever moves gets this one: older than what they run, it would take them back.
  const old = await newestBuild(oldDid(app));
  if (old && newest.build < old.build) return `OLDER: build ${newest.build}, and the old DID's newest is ${old.build} (pnpm app publish ${app} --did ${did})`;
  const bytes = new Uint8Array(await (await fetch(newest.src)).arrayBuffer());
  try {
    const v = await verifyBundle(bytes, { fetcher });
    return v.identity?.id === did ? `build ${newest.build}, signed as ${did} by ${v.identity.signers.map((s) => s.slice(0, 16)).join(", ")}…` : `build ${newest.build} is signed as ${v.identity?.id}`;
  } catch (e) {
    return `build ${newest.build} DOESN'T verify: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** Whether `app`'s move would hold once its old document says it moved, read live, with what was found, for the dry-run. */
async function readiness({ app, doc }) {
  const [from, to] = [oldDid(app), newDid(app)];
  const lines = [];
  const old = await readDoc(from);
  const next = await readDoc(to);
  const entry = movedToEntry(app);
  if (!old) lines.push(`old document: couldn't read it`);
  else if (movedToFromDidDocument(old, from)) lines.push(`old document: says AltoMovedTo ${movedToFromDidDocument(old, from).to} already`);
  else lines.push(`old document: no AltoMovedTo (as it should be until its proof lands)`);
  if (!entry) lines.push(`landing adds: nothing (no proof: run prove with its key)`);
  else lines.push(`landing adds to ${from}'s service: ${JSON.stringify(entry)}`);
  // The document as the old host will serve it, checked as the host checks a move.
  const after = old && entry ? oldDocument(old, true) : undefined;
  const proofOk = !!after && (await verifyMoveProof(from, to, entry.proof, keysFromDidDocument(old, from)));
  if (entry) lines.push(`proof: ${proofOk ? "verifies against the old document's keys" : "DOESN'T verify"}`);
  // The new document lists the key Mint made for it (for the apps that moved first, before the old one's of Mint), or
  // the old one's keys less those kept as files (newDocument).
  const listed = next ? keysFromDidDocument(next, to) : [];
  const made = NEW_KEYS[app] && keysFromDidDocument(newDocument(doc), to);
  const keysOk = made ? listed.join() === made.join() && listed[0].startsWith("p384:") : !!old && listed.length > 0 && listed.every((k) => keysFromDidDocument(old, from).includes(k));
  const backed = !!next && movedFromDidDocument(next, to).includes(from);
  const expected = JSON.stringify(newDocument(doc)) === JSON.stringify(next);
  lines.push(`new document (https://${NEW_HOST}/apps/${app}/did.json): ${next ? `${!keysOk ? "OTHER KEYS" : made ? `the P-384 key Mint made, ${made.length > 1 ? "and the one before it" : "alone"}` : "the old document's keys"}, ${backed ? "names the old DID" : "DOESN'T NAME the old DID"}${expected ? "" : ", not what this checkout makes"}` : "couldn't read it"}`);
  const build = await newestOnFeed(app, to);
  lines.push(`new feed (https://${NEW_HOST}${newFeedPath(app)}): ${build}`);
  // A copy held on the old DID refuses the new one's builds, so its feed never lists one.
  const feed = await fetch(`https://${OLD_HOST}/apps/${app}/updates.json`).then((r) => (r.ok ? r.json() : undefined), () => undefined);
  const strays = (feed?.versions ?? []).filter((v) => !v.src.includes(encodeURIComponent(from)));
  lines.push(`old feed: ${!feed ? "couldn't read it" : strays.length ? `LISTS builds of another DID: ${strays.map((v) => v.build).join(", ")}` : `${feed.versions.length} build(s), all the old DID's`}`);
  // What the host would find once the old document says it moved: the documents pointing at each other.
  const check = after ? await checkMove(from, to, async (u) => (new URL(u, "https://x").searchParams.get("id") === from ? Response.json(after) : fetcher(u))) : undefined;
  const ok = !!check?.ok && proofOk && keysOk && backed && expected && build.startsWith("build ") && !!feed && !strays.length;
  if (check && !check.ok) lines.push(`host check: ${check.why}`);
  lines.push(`=> ${ok ? "ready" : "NOT ready"}`);
  return { ok, text: `${app}  ${from} -> ${to}\n  ${lines.join("\n  ")}\n` };
}
