#!/usr/bin/env node
// mint: your own app store, from a terminal (apps/mint, workers/cloud/mint.ts).
//
//   mint login                         sign in to appOS (a device login: a link and a code to approve)
//   mint store [<name>]                your store; with a name, make it (one each; the name can't change later)
//   mint deploy [<dir|file>] [--app <name>] [--note "<text>"] [--store <name>]
//                                      deploy a build: a .wbn or .swbn, a folder's dist/app.wbn, or a built folder
//                                      (its dist/, else itself), packed here. Prints its link, which opens it in appOS.
//                                      --app defaults to the folder's package.json name; --store makes your store
//                                      on your first deploy.
//   mint apps                          your apps and what each runs in production
//   mint deploys <app>                 an app's deploys, newest first
//   mint promote <app> <deploy id>     put a deploy in production: everyone who has the app gets it on their next
//                                      update check. An older one is a rollback (Mint signs it again as a new build).
//   mint rollback <app>                production goes back to the build before
//   mint unlist <app>                  take it off your store's catalog and empty its feed: nobody new gets it, and
//                                      installed copies keep the build they run (its DID document stays)
//   mint relist <app>                  offer it again, at production
//   mint sign <file.wbn|dir> [--out <file.swbn>]
//                                      sign an app you hold a key for here, as it is: the app its manifest's appos.did
//                                      names. Writes the .swbn and prints the App Store upload's proof for it (5 minutes);
//                                      Mint doesn't publish it.
//   mint key add <did> --key <file.pem>
//                                      Mint holds the app's key (its DID document must list it); you're its owner
//   mint key create <did> --key <file.pem>
//                                      Mint makes a key for the app and holds it, the private half never leaving it; it
//                                      signs once the app's DID document lists the public half it prints. --key is a key
//                                      the DID lists now (the Mac's): it signs Mint's challenge here, to prove control,
//                                      and never leaves this machine
//   mint key remove <did>               Mint forgets it
//   mint key share|unshare <did> <@handle>
//                                      who else may sign with it (not manage it)
//
// Add --json to any of them for the cloud's answer as it is.
//
// The sign-in is the appOS CLI's (packages/appos-cli/src/auth.ts): a device login with appOS, kept in
// ~/.config/aui/credentials, so a machine whose Board CLI is signed in is signed in here too. Mint never hands out a
// signing key: it holds each app's and signs every build itself. MINT_HOST points it at another appOS (a dev server's); MINT_TOKEN, an accounts access token for it,
// stands in for the sign-in (a CI job's).
//
// Built into one file with `pnpm exec vite build -c apps/mint/cli/vite.config.ts`: dist/mint.mjs. The app publishes it beside its DID
// document (manifest appos.cli, scripts/app-publish.mjs), and its page shows the line that installs it.
import { createPrivateKey, sign as cryptoSign } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, join, relative, resolve } from "node:path";
import { deviceHeaders, signIn, SignedOut } from "../../../packages/appos-cli/src/auth.ts";
import { packFiles } from "../../../workers/dashboard/src/lib/pack.ts";
import { isBuildOutput, packPath, packWalk } from "../../../packages/appos-client/src/pack-walk.ts";
// @ts-expect-error: plain JS, no types
import { crashText, logFailure } from "../../../packages/appos-cli/bin/failure-log.js";

const HOST = process.env.MINT_HOST || "https://appos.assistant-ui.workers.dev";
const USAGE = `usage:
  mint login                         sign in to appOS
  mint store [<name>]                your store; with a name, make it
  mint deploy [<dir|file>] [--app <name>] [--note "<text>"] [--store <name>]
                                     deploy a build (.wbn/.swbn, dist/app.wbn, or a built folder)
  mint apps                          your apps and their production builds
  mint deploys <app>                 an app's deploys, newest first
  mint promote <app> <deploy id>     put a deploy in production (an older one is a rollback)
  mint rollback <app>                production goes back to the build before
  mint unlist <app>                  off your catalog, its feed empty; installed copies keep their build
  mint relist <app>                  offer it again
  mint sign <file.wbn|dir> [--out <file.swbn>]
                                     sign an app whose key Mint holds, as it is (its manifest's appos.did)
  mint key add <did> --key <file.pem>    Mint holds the app's key; you own it
  mint key create <did> --key <file.pem> Mint makes the app a key (--key, one the DID lists, proves control
                                         here and stays here); list it in the DID document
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

/** The sign-in's headers for one request: this machine's (DPoP-bound, deviceHeaders), or MINT_TOKEN's as a bearer. */
async function signedIn(method: string, to: string): Promise<Record<string, string>> {
  // An accounts access token from elsewhere (a CI job's), instead of this machine's sign-in.
  if (process.env.MINT_TOKEN) return { authorization: `Bearer ${process.env.MINT_TOKEN}` };
  try {
    return await deviceHeaders(HOST, method, to);
  } catch (e) {
    if (e instanceof SignedOut) die(`Not signed in to appOS. Run: mint login`, 2);
    throw e;
  }
}

async function cloud(path: string, init: RequestInit): Promise<any> {
  const headers = new Headers(init.headers);
  const to = `${HOST}/api/cloud/cli/mint/${path}`;
  for (const [k, v] of Object.entries(await signedIn(init.method ?? "GET", to))) headers.set(k, v);
  const res = await fetch(to, { ...init, headers });
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) die(body?.message ?? `appOS answered ${res.status}.`);
  return body;
}

const call = (op: string, input: Record<string, unknown> = {}) =>
  cloud("call", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, input }) });

/** The files under `dir` a pack takes, as packFiles takes them: packWalk's, so .env and other dot files stay out, as with appos pack. */
function filesIn(dir: string, built: boolean) {
  return packWalk(dir, built).map((p) => ({ path: packPath(dir, p), body: readFileSync(p) }));
}

/** The build to deploy, and the name it suggests for the app. */
function buildAt(target: string): { bytes: Uint8Array; from: string; folder: string } {
  const path = resolve(target);
  if (!existsSync(path)) die(`${target} isn't there.`);
  if (statSync(path).isFile()) return { bytes: readFileSync(path), from: path, folder: resolve(path, "..") };
  for (const packed of ["dist/app.wbn", "app.wbn"]) {
    if (existsSync(join(path, packed))) return { bytes: readFileSync(join(path, packed)), from: join(path, packed), folder: path };
  }
  for (const dir of [join(path, "dist"), path]) {
    if (existsSync(join(dir, "index.html"))) return { bytes: packFiles(filesIn(dir, isBuildOutput(dir, path))), from: `${dir} (packed here)`, folder: path };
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
      await signIn(HOST, say);
      return;
    case "store": {
      const answer = args[0] ? await call("create-store", { store: args[0] }) : await call("store");
      return out(answer, () => say(answer.store ? `Your store: ${answer.store.slug}. Its catalog: ${answer.store.catalog}` : "You have no store yet: mint store <name>, or mint deploy --store <name>."));
    }
    case "deploy": {
      const { bytes, from, folder } = buildAt(args[0] ?? ".");
      const app = typeof flags.app === "string" ? flags.app : appName(folder);
      if (!app) die("Name the app: mint deploy --app <name>.", 2);
      const q = new URLSearchParams({ app });
      if (typeof flags.note === "string") q.set("note", flags.note);
      if (typeof flags.store === "string") q.set("store", flags.store);
      const answer = await cloud(`deploy?${q}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes as BodyInit });
      const d = answer.deployment;
      return out(answer, () => {
        say(`Deployed ${app} ${built(d)} from ${from}: ${d.id}`);
        say(`Open it in appOS: ${d.links.open}`);
        if (answer.replacedDid) say(`Its manifest named ${answer.replacedDid}; Mint signs it as ${answer.did}.`);
        say(`Put it in production: mint promote ${app} ${d.id}`);
      });
    }
    case "apps": {
      const answer = await call("apps");
      return out(answer, () => {
        if (!answer.apps.length) say("No apps yet: mint deploy <your build>.");
        for (const a of answer.apps) say(`${a.slug}  ${a.name}  ${a.production ? `production ${built(a.production)}` : "not in production"}  ${a.deployments} deploys${a.unlisted ? "  unlisted" : ""}`);
      });
    }
    case "deploys": {
      if (!args[0]) die(USAGE, 2);
      const answer = await call("app", { app: args[0] });
      const production = answer.app.production?.id;
      return out(answer, () => {
        for (const d of answer.deployments) {
          say(`${d.id}  ${built(d)}${d.id === production ? "  production" : ""}  ${new Date(d.created).toISOString()}${d.note ? `  ${d.note}` : ""}`);
          say(`  ${d.links.open}`);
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
            : `${args[0]} production: ${built(p)}${answer.rollbackOf ? ` (a rollback: the contents of ${answer.rollbackOf}, signed again as build ${p.build})` : ""}. Installed copies take it on their next update check.`,
        ),
      );
    }
    case "unlist":
    case "relist": {
      if (!args[0]) die(USAGE, 2);
      const answer = await call(command, { app: args[0] });
      return out(answer, () =>
        say(
          command === "unlist"
            ? `${args[0]} is ${answer.unchanged ? "unlisted already" : "unlisted"}: your catalog doesn't offer it and its feed lists nothing. Installed copies keep the build they run. Offer it again: mint relist ${args[0]}`
            : `${args[0]} is ${answer.unchanged ? "listed already" : "listed again"}${answer.app.production ? `, at production ${built(answer.app.production)}` : ""}.`,
        ),
      );
    }
    case "sign": {
      const { bytes, from, folder } = buildAt(args[0] ?? ".");
      const to = `${HOST}/api/cloud/cli/mint/sign`;
      const res = await fetch(to, { method: "POST", headers: { ...(await signedIn("POST", to)), "content-type": "application/octet-stream" }, body: bytes as BodyInit });
      if (!res.ok) die(((await res.json().catch(() => null)) as any)?.message ?? `appOS answered ${res.status}.`);
      const swbn = new Uint8Array(await res.arrayBuffer());
      const plain = /\.s?wbn$/.test(from) ? from.replace(/\.s?wbn$/, ".swbn") : join(folder, "app.swbn");
      const file = resolve(typeof flags.out === "string" ? flags.out : plain === from ? from.replace(/\.swbn$/, ".mint.swbn") : plain);
      writeFileSync(file, swbn);
      const answer = { did: res.headers.get("x-appos-did"), file, hash: res.headers.get("x-appos-bundle-hash"), proof: res.headers.get("x-appos-upload-proof") };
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
        const signer = keyFile();
        // Proof of control: Mint's challenge for this DID and account, signed here; only the signature goes.
        const { challenge } = await call("key-challenge", { did });
        const sig = cryptoSign(null, Buffer.from(challenge), signer).toString("base64url");
        const answer = await call("key-create", { did, challenge, sig });
        return out(answer, () => {
          say(`Mint made a key for ${did}: ${answer.key}`);
          say(`It signs once ${did}'s DID document lists it, in verificationMethod and assertionMethod:`);
          say(JSON.stringify({ id: `${did}#mint`, type: "Multikey", controller: did, publicKeyMultibase: answer.key }, null, 2));
        });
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
