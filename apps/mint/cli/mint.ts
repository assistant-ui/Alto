#!/usr/bin/env node
// mint: your own app store, from a terminal (apps/mint, workers/cloud/apps/publishing/mint.ts).
//
//   mint login                         sign in to Alto (a device login: a link and a code to approve)
//   mint store [<name>]                your store; with a name, make it. The name is your Alto handle, and your page is
//                                      <name>.alto.town: a new name changes your handle, at most once in 30 days
//   mint deploy [<dir|file>] [--app <name>] [--note "<text>"] [--store <name>]
//                                      deploy a build: a .wbn, a folder's dist/app.wbn, or a built folder
//                                      (its dist/, else itself), packed here. Prints its link, which opens it in Alto.
//                                      --app defaults to the folder's package.json name; --store makes your store
//                                      on your first deploy.
//   mint apps                          your apps and what each runs in production
//   mint deploys <app>                 an app's deploys, newest first
//   mint promote <app> <deploy id>     put a deploy in production: everyone who has the app gets it on their next
//                                      update check. An older one is a rollback (Mint signs it again as a new build).
//   mint rollback <app>                production goes back to the build before. If the outcome is unclear, check
//                                      mint deploys <app> first. A second rollback can undo the first.
//   mint unlist <app>                  take it off your store's page and empty its feed: nobody new gets it, and
//                                      installed copies keep the build they run (its DID document stays)
//   mint relist <app>                  offer it again, at production
//   mint takedown|restore <name>[/<app>]
//                                      Alto's team only: take a person's name or app (or a DID) off alto.town, or put it
//                                      back. Its DID document goes too, so installed copies stop within minutes
//   mint sign <file.wbn|dir> [--out <file.wbn>]
//                                      sign an app you hold a key for here, as it is: the app its manifest's alto.did
//                                      names. Writes the signed .wbn (<name>.signed.wbn) and prints the App Store upload's proof for it (5 minutes);
//                                      Mint doesn't publish it. A build over 30 MB goes in parts (signWithMint).
//   mint key add <did> --key <file.pem>
//                                      Mint holds the app's key (its DID document must list it); you're its owner
//   mint key create <did> [--key <file.pem>]
//                                      Mint makes a key for the app and holds it, the private half never leaving it; it
//                                      signs once the app's DID document lists the public half it prints. --key is a key
//                                      the DID lists now: it signs Mint's challenge here, to prove control, and never
//                                      leaves this machine. A DID with no document yet (a new app: pnpm app:new) needs none
//   mint key carry <old did> <new did>  the key Mint holds for an app's old DID, held for the DID it moves to as well: the
//                                      new DID's document names the old one (AltoMovedFrom) and lists the key
//   mint key sign-move <old did> <new did>
//                                      the old DID's proof for its move (scripts/did-move-proof.mjs signs one with a key file);
//                                      for a did:key, the move op it moves by (identity.ts MoveOp)
//   mint key rotate <did>               a new P-384 key beside the one Mint holds, the private half never leaving it: list
//                                      it in the DID document beside the old one, and Mint signs with it from then on
//   mint key remove <did>               Mint forgets it
//   mint key share|unshare <did> <@handle>
//                                      who else may sign with it (not manage it)
//
// Add --json to any of them for the cloud's answer as it is.
//
// The sign-in is the Alto CLI's (packages/cli/src/auth.ts): a device login with Alto, kept in
// ~/.config/aui/credentials, so a machine whose Board CLI is signed in is signed in here too. Mint never hands out a
// signing key: it holds each app's and signs every build itself. MINT_HOST points it at another Alto (a dev server's); MINT_TOKEN, an accounts access token for it,
// stands in for the sign-in (a CI job's).
//
// Built into one file with `pnpm exec vite build -c apps/mint/cli/vite.config.ts`: dist/mint.mjs. The app publishes it beside its DID
// document (manifest alto.cli, scripts/app-publish.mjs), and its page shows the line that installs it.
import { createPrivateKey, sign as cryptoSign } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, join, relative, resolve } from "node:path";
import { signIn, SignedOut } from "../../../packages/cli/src/auth.ts";
import { fetchMessage, saidLine } from "../../../packages/cli/src/printable.ts";
import { shellWord } from "../../../packages/cli/src/shell.ts";
import { DEFAULT_SITE } from "../../../packages/cli/src/site.ts";
import { MINT_HOST as HOST, MintRefused, MintUnreachable, mintHeaders, signWithMint, type MintSigned } from "../../../packages/cli/dev/mint-client.ts";
import { packFiles } from "../../../packages/app-bundle/src/pack.ts";
import { innerBundle } from "../../../packages/app-bundle/src/swbn/integrity.ts";
import { bundleMcpListingError } from "../../../packages/app-bundle/src/swbn/mcp-listing.ts";
import { isBuildOutput, packedFolder, packNotes } from "../../../packages/app-bundle/src/pack-walk.ts";
import { brokeOff } from "../../../packages/protocol/src/cloud-answer.ts";
// @ts-expect-error: plain JS, no types
import { crashText, logFailure } from "../../../packages/cli/bin/failure-log.js";

const USAGE = `usage:
  mint login                         sign in to Alto
  mint store [<name>]                your store; with a name, make it
  mint deploy [<dir|file>] [--app <name>] [--note "<text>"] [--store <name>]
                                     deploy a build (a .wbn, dist/app.wbn, or a built folder)
  mint apps                          your apps and their production builds
  mint deploys <app>                 an app's deploys, newest first
  mint promote <app> <deploy id>     put a deploy in production (an older one is a rollback)
  mint rollback <app>                production goes back to the build before
  mint unlist <app>                  off your page, its feed empty; installed copies keep their build
  mint relist <app>                  offer it again
  mint takedown|restore <name>[/<app>]   Alto's team only: a name or an app off alto.town, or back
  mint sign <file.wbn|dir> [--out <file.wbn>]
                                     sign an app whose key Mint holds, as it is (its manifest's alto.did)
  mint key add <did> --key <file.pem>    Mint holds the app's key; you own it
  mint key create <did> [--key <file.pem>]
                                         Mint makes the app a key (--key, one the DID lists, proves control
                                         here and stays here; none for a DID with no document yet); list it in
                                         the DID document
  mint key carry <old did> <new did>    the old DID's key, for the DID it moves to
  mint key sign-move <old did> <new did> the old DID's move proof, signed with the key Mint holds
  mint key rotate <did>                  a new key beside the one Mint holds: list it in the DID document, and
                                         Mint signs with it from then on
  mint key remove <did>
  mint key share|unshare <did> <@handle> who else may sign with it
add --json for the cloud's answer as it is`;

/**
 * Mint's own code, for a crash's line (failure-log.js crashText): from the repository (mint.ts run as it is), the
 * repository, whose files it imports; installed, the one bundled file it is (dist/mint.mjs, wherever it was put).
 */
function ownCode(): string {
  const self = fileURLToPath(import.meta.url);
  return self.endsWith("/apps/mint/cli/mint.ts") ? self.slice(0, -"/apps/mint/cli/mint.ts".length) : self;
}

/** What runs this command: the installed one's name, or from the repository, this file. */
function mintCommand(): string {
  const self = fileURLToPath(import.meta.url);
  return self.endsWith(".ts") ? `node ${shellWord(relative(process.cwd(), self))}` : "mint";
}

function die(message: string, code = 1): never {
  process.stderr.write(`${message}\n`);
  // A failed command (1) goes in the machine's failure log (failure-log.js), by its name only; the caller's mistake (2) doesn't.
  if (code === 1) logFailure("mint", process.argv.slice(2), "exit 1");
  process.exit(code);
}

const say = (line: string) => process.stdout.write(`${line}\n`);

/** The flags that take a value; --json is the one other. */
const VALUED = ["app", "note", "store", "key", "out"];

function parse(argv: string[]) {
  const flags: Record<string, string | true> = {};
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--json") flags.json = true;
    else if (a.startsWith("--")) {
      if (!VALUED.includes(a.slice(2))) die(`mint doesn't take ${a}.\n${USAGE}`, 2);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) die(`${a} needs a value.\n${USAGE}`, 2);
      flags[a.slice(2)] = v;
      i++;
    } else args.push(a);
  }
  return { flags, args };
}

/**
 * The sign-in's headers for one request: this machine's (DPoP-bound, deviceHeaders), or MINT_TOKEN's as a bearer.
 * A lost renewal leaves the command safe to run again because cloud() waits for these headers before sending it.
 */
async function signedIn(method: string, to: string): Promise<Record<string, string>> {
  // An accounts access token from elsewhere (a CI job's), instead of this machine's sign-in.
  try {
    return await mintHeaders(HOST, method, to);
  } catch (e) {
    if (e instanceof SignedOut) die(`Not signed in to Alto. Sign in first: ${mintCommand()} login`, 2);
    let reason: string;
    if (e instanceof TypeError && e.message === "fetch failed")
      reason = saidLine(fetchMessage(e), 100);
    else if (e instanceof TypeError && e.message === "terminated")
      reason = "connection closed during the reply";
    else if (e instanceof DOMException && e.name === "TimeoutError") reason = "timed out";
    else throw e;
    die(
      `Alto didn't answer while renewing your sign-in (${reason}). The command wasn't sent. It's safe to run it again.`,
    );
  }
}

/** What a change that got no answer says. It isn't sent again: it may be done all the same. */
const UNSURE = " It isn't clear whether this went through: look before you run it again.";

/** `unsure`: added when Alto's answer doesn't come, for a call that changes something. */
async function cloud(path: string, init: RequestInit, unsure = ""): Promise<any> {
  const headers = new Headers(init.headers);
  const to = `${HOST}/api/cloud/cli/mint/${path}`;
  for (const [k, v] of Object.entries(await signedIn(init.method ?? "GET", to))) headers.set(k, v);
  const res = await fetch(to, { ...init, headers }).catch((e: unknown) => die(`Alto didn't answer (${fetchMessage(e)}).${unsure}`));
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    // The cloud can say "Try again" after a change has already gone through.
    if (body?.message && !brokeOff(res.status, body)) die(body.message);
    die(`Alto answered ${res.status}.${res.status >= 500 || res.status === 408 ? unsure : ""}`);
  }
  if (!body) die(`Alto's answer didn't arrive whole.${unsure}`);
  return body;
}

const READS = ["store", "apps", "app", "key-challenge"];

function call(op: string, input: Record<string, unknown> = {}) {
  // The cloud's rollback goes to the build listed before the current one, so a second puts back the one just left.
  const unsure = READS.includes(op) ? "" : op === "rollback" ? `${UNSURE} mint deploys ${shellWord(String(input.app))} says what is in production now: another rollback would put back the build you left.` : UNSURE;
  return cloud("call", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, input }) }, unsure);
}

/** The build to deploy, and the name it suggests for the app. Dies for one whose alto.mcpListing won't do. */
function buildAt(target: string): { bytes: Uint8Array; from: string; folder: string } {
  const build = findBuild(target);
  let listing: string | undefined;
  try {
    listing = bundleMcpListingError(innerBundle(build.bytes));
  } catch {
    // Not a bundle: Mint says so.
  }
  if (listing) die(listing);
  return build;
}

function findBuild(target: string): { bytes: Uint8Array; from: string; folder: string } {
  const path = resolve(target);
  if (!existsSync(path)) die(`${target} isn't there.`);
  if (statSync(path).isFile()) return { bytes: readFileSync(path), from: path, folder: resolve(path, "..") };
  for (const packed of ["dist/app.wbn", "app.wbn"]) {
    if (existsSync(join(path, packed))) return { bytes: readFileSync(join(path, packed)), from: join(path, packed), folder: path };
  }
  for (const dir of [join(path, "dist"), path]) {
    if (existsSync(join(dir, "index.html"))) {
      const packed = packedFolder(dir, isBuildOutput(dir, path), undefined, dir === path);
      const notes = packNotes(packed);
      for (const line of notes.lines) console.error(line);
      if (notes.error) die(notes.error);
      return { bytes: packFiles(packed.files), from: `${dir} (packed here)`, folder: path };
    }
  }
  return die(`${target} has no build: no .wbn, no dist/app.wbn, and no index.html in it or its dist/. Build your app first.`);
}

/** A name for the app from its folder: package.json's name, else the folder's, made a Mint name. */
function appName(folder: string): string | undefined {
  let name = basename(folder);
  for (const dir of [folder, resolve(folder, "..")]) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: unknown };
      if (typeof pkg.name === "string") {
        name = pkg.name;
        break;
      }
    } catch {
      // None here.
    }
  }
  const slug = name.replace(/^@[^/]+\//, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 32);
  return slug || undefined;
}

const built = (d: { version: string; build: number }) => `${d.version} (${d.build})`;

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "-h" || command === "--help" || command === "help") return say(USAGE);
  const { flags, args } = parse(rest);
  const out = (answer: unknown, lines: () => void) => (flags.json ? say(JSON.stringify(answer, null, 2)) : lines());
  switch (command) {
    case "login":
      // A new sign-in goes to alto-os.com, also where only the older address is signed in (ownSite).
      await signIn(process.env.MINT_HOST || DEFAULT_SITE, say);
      return;
    case "store": {
      const answer = args[0] ? await call("create-store", { store: args[0] }) : await call("store");
      return out(answer, () => say(answer.store ? `Your store: ${answer.store.slug}. What it offers, once an app is live: ${answer.store.catalog}` : "You have no store yet: mint store <name>, or mint deploy --store <name>."));
    }
    case "deploy": {
      const { bytes, from, folder } = buildAt(args[0] ?? ".");
      const app = typeof flags.app === "string" ? flags.app : appName(folder);
      if (!app) die("Name the app: mint deploy --app <name>.", 2);
      const q = new URLSearchParams({ app });
      if (typeof flags.note === "string") q.set("note", flags.note);
      if (typeof flags.store === "string") q.set("store", flags.store);
      const answer = await cloud(`deploy?${q}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes as BodyInit }, UNSURE);
      const d = answer.deployment;
      return out(answer, () => {
        say(`Deployed ${app} ${built(d)} from ${from}: ${d.id}`);
        say(`Open it in Alto: ${d.links.open}`);
        if (answer.replacedDid) say(`Its manifest named ${answer.replacedDid}; Mint signs it as ${answer.did}.`);
        say(`Put it in production: mint promote ${shellWord(app)} ${shellWord(d.id)}`);
      });
    }
    case "apps": {
      const answer = await call("apps");
      return out(answer, () => {
        if (!answer.apps.length) say("No apps yet: mint deploy <your build>.");
        for (const a of answer.apps) say(`${a.slug}  ${a.name}  ${a.down ? "taken down by Alto" : a.production ? `production ${built(a.production)}` : "not in production"}  ${a.deployments} deploys${a.unlisted ? "  unlisted" : ""}`);
      });
    }
    case "deploys": {
      if (!args[0]) die(USAGE, 2);
      const answer = await call("app", { app: args[0] });
      const { down } = answer.app;
      const production = down ? undefined : answer.app.production?.id;
      return out(answer, () => {
        if (down) say(`Alto took down ${args[0]}: its builds can't be opened or promoted. Write to contact@assistant-ui.com if that is a mistake.`);
        for (const d of answer.deployments) {
          say(`${d.id}  ${built(d)}${d.id === production ? "  production" : ""}  ${new Date(d.created).toISOString()}${d.note ? `  ${d.note}` : ""}`);
          if (!down) say(`  ${d.links.open}`);
        }
      });
    }
    case "promote":
    case "rollback": {
      if (!args[0] || (command === "promote" && !args[1])) die(USAGE, 2);
      const answer = command === "promote" ? await call("promote", { app: args[0], deployment: args[1] }) : await call("rollback", { app: args[0] });
      const p = answer.production;
      return out(answer, () =>
        say(
          answer.unchanged
            ? `${args[0]} runs ${built(p)} in production already.`
            : `${args[0]} production: ${built(p)}${answer.rollbackOf ? ` (a rollback: the contents of ${answer.rollbackOf}, signed again as build ${p.build})` : ""}. ${answer.unlisted ? `It is unlisted, so nobody gets it until you list it again: mint relist ${shellWord(args[0])}` : "Installed copies take it on their next update check."}`,
        ),
      );
    }
    case "unlist":
    case "relist": {
      if (!args[0]) die(USAGE, 2);
      const answer = await call(command, { app: args[0] });
      return out(answer, () =>
        say(
          command === "relist"
            ? `${args[0]} is ${answer.unchanged ? "listed already" : "listed again"}${answer.app.production ? `, at production ${built(answer.app.production)}` : ""}.`
            : answer.app.down
              ? `${args[0]} is ${answer.unchanged ? "unlisted already" : "unlisted"}. Alto took it down, so nobody gets it, listed or not.`
              : `${args[0]} is ${answer.unchanged ? "unlisted already" : "unlisted"}: your page doesn't offer it and its feed lists nothing. Installed copies keep the build they run. Offer it again: mint relist ${shellWord(args[0])}`,
        ),
      );
    }
    case "takedown":
    case "restore": {
      if (!args[0]) die(USAGE, 2);
      const answer = await call(command, { what: args[0] });
      return out(answer, () => say(answer.down ? `${args[0]} is down: its pages, DID documents and feeds are gone within a minute, and nothing new is published there. Put it back: mint restore ${shellWord(args[0])}` : `${args[0]} is back.`));
    }
    case "sign": {
      const { bytes, from, folder } = buildAt(args[0] ?? ".");
      let signed: MintSigned;
      try {
        signed = await signWithMint(bytes, HOST);
      } catch (e) {
        if (e instanceof SignedOut) die(`Not signed in to Alto. Sign in first: ${mintCommand()} login`, 2);
        if (e instanceof MintRefused || e instanceof MintUnreachable) die(e.message);
        throw e;
      }
      const file = resolve(typeof flags.out === "string" ? flags.out : /\.wbn$/.test(from) ? from.replace(/\.wbn$/, ".signed.wbn") : join(folder, "app.signed.wbn"));
      writeFileSync(file, signed.bundle);
      const answer = { did: signed.did, file, hash: signed.hash, proof: signed.proof };
      return out(answer, () => {
        say(`Signed as ${answer.did}: ${relative(process.cwd(), file) || file}`);
        say(`Its hash: ${answer.hash}`);
        say(`The App Store upload's proof (5 minutes): ${answer.proof}`);
      });
    }
    case "key": {
      const [sub, did, member] = args;
      if (!did) die(USAGE, 2);
      /** The private key at --key, read here. */
      const keyFile = () => {
        if (typeof flags.key !== "string") die(`Name the key: mint key ${sub} <did> --key <file.pem>.`, 2);
        try {
          return createPrivateKey(readFileSync(resolve(flags.key as string)));
        } catch {
          return die(`${flags.key} isn't a private key file (PEM).`);
        }
      };
      if (sub === "add") {
        const key = keyFile().export({ type: "pkcs8", format: "der" }).toString("base64url");
        const answer = await call("key-add", { did, key });
        return out(answer, () => say(`Mint ${answer.replaced ? "holds your new key" : "holds the key"} for ${did} (${answer.key}). Sign with: mint sign <file.wbn>`));
      }
      if (sub === "create") {
        /** Proof of control: Mint's challenge for this DID and account, signed here; only the signature goes. */
        const proof = async () => {
          const signer = keyFile();
          const isP384 = signer.asymmetricKeyType === "ec" && signer.asymmetricKeyDetails?.namedCurve === "secp384r1";
          if (!isP384 && signer.asymmetricKeyType !== "ed25519") die(`${flags.key} isn't a P-384 or Ed25519 private key.`);
          const { challenge } = await call("key-challenge", { did });
          const sig = (
            isP384
              ? cryptoSign("sha384", Buffer.from(challenge), { key: signer, dsaEncoding: "ieee-p1363" })
              : cryptoSign(null, Buffer.from(challenge), signer)
          ).toString("base64url");
          return { challenge, sig };
        };
        // No --key: a DID with no document yet, which needs no proof.
        const answer = await call("key-create", { did, ...(flags.key === undefined ? {} : await proof()) });
        return out(answer, () => {
          say(`Mint made a key for ${did}: ${answer.key}`);
          say(`It signs once ${did}'s DID document lists it, in verificationMethod and assertionMethod:`);
          say(JSON.stringify({ id: `${did}#mint`, type: "Multikey", controller: did, publicKeyMultibase: answer.key }, null, 2));
        });
      }
      if (sub === "rotate") {
        const answer = await call("key-rotate", { did });
        return out(answer, () => {
          say(`Mint's new key for ${did}: ${answer.key}`);
          say("Add it to the DID document, in verificationMethod and assertionMethod, beside the old one: Mint signs with it from then on.");
        });
      }
      if (sub === "carry") {
        // mint key carry <old DID> <new DID>: `did` is the old one here, `member` the new.
        if (!member) die(USAGE, 2);
        const answer = await call("key-carry", { from: did, did: member });
        return out(answer, () => say(`Mint holds the key it held for ${did} for ${member} too (${answer.key}).`));
      }
      if (sub === "sign-move") {
        // mint key sign-move <old DID> <new DID>: the old DID's proof for its AltoMovedTo entry; for a did:key, the op
        // it moves by (identity.ts MoveOp). An older Mint answers no op.
        if (!member) die(USAGE, 2);
        const answer = await call("key-sign-move", { did, to: member });
        return out(answer, () => say(did.startsWith("did:key:") && answer.op ? JSON.stringify(answer.op) : answer.proof));
      }
      if (sub === "remove") {
        const answer = await call("key-remove", { did });
        return out(answer, () => say(`Mint no longer holds a key for ${did}.`));
      }
      if (sub === "share" || sub === "unshare") {
        if (!member) die(USAGE, 2);
        const answer = await call(`key-${sub}`, { did, member });
        return out(answer, () => say(`${member} ${sub === "share" ? "may sign" : "no longer signs"} as ${did} (${answer.members} besides you).`));
      }
      return die(USAGE, 2);
    }
    default:
      die(USAGE, command ? 2 : 0);
  }
}

await main().catch((error: unknown) => {
  logFailure("mint", process.argv.slice(2), crashText(error, ownCode()));
  throw error;
});
