#!/usr/bin/env node
// pnpm app:new <name> [<Title>] [--single] [--description <text>]: a new Alto app, apps/<name>, as a copy of the baseline app (apps/baseline), which
// has every feature apps share and nothing else: auto updates from its own feed, a Statewire host for the page's live
// state, an MCP server for agents (which the Alto CLI reaches with `alto attach`), and the kit's look (alto-ui/kit).
//
//   - Copies apps/baseline to apps/<name>, with Baseline and baseline, as whole words, renamed to <Title> and <name>,
//     and a dev port of its own. Where Baseline is code (its LiveWorker class, alto.actors, a files kind) it becomes
//     the title as a class name instead: Kit Check is KitCheck, Café & Co is CafeCo, 3D viewer is App3DViewer. Its manifest's description is --description, or empty: the baseline's is about the
//     baseline, and the App Store shows it.
//   - Has Mint make its signing key and hold it (mint key create, signed in with mint login): no key file is made
//     anywhere. Its identity, workers/dashboard/public/apps/<name>/did.json, is did:web:alto-os.com:apps:<name>,
//     which lists that key and its feed (alto-os.com/apps/<name>/feed.json). Mint signs its builds once that lands. Its name goes into
//     workers/dashboard/own-apps.json, the list of our own apps.
//   - `--single`: an app that isn't about files (Mint): each person has its one home file, and opening the app goes
//     straight there. The copy has alto.home instead of the baseline's alto.extension, which makes an app file-based:
//     it opens on a start page, and New opens a blank draft at once.
//   - `pnpm app:stub <name>` runs it and, once it has landed, `pnpm app publish <name> --first` releases it. Its backend is a
//     workspace package already (pnpm-workspace.yaml: apps/*/backend).
//
// Everything else it uses is shared and stays shared: @alto-os/sdk (and its /statewire), alto-ui, the CLI (alto), and the
// build and publish scripts. A change to those reaches the app on
// its next publish. <name> is 1 to 16 lowercase letters or digits, starting with a letter: the app's folder, its file
// extension, its DID's last part and its feed's folder.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeAppTemplate } from "./apps/app-template.mjs";
import { NEW_HOST, newDid, newFeedPath } from "../workers/dashboard/app-moves.ts";

const NAME = /^[a-z][a-z0-9]{0,15}$/;
// Letters in any script, digits, spaces and punctuation that is plain text in every file the title lands in (JSON and
// JS strings, comments, JSX text, HTML): no quotes, backslashes, braces, angle brackets, stars or semicolons.
const TITLE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.,!?+:()#@/-]{0,39}$/u;

/** The public half of a key Mint makes and holds for `did` (a DID with no document yet). */
function mintKey(repo, did) {
  let out;
  try {
    // Mint says why it refused on stderr.
    out = execFileSync(process.execPath, [join(repo, "apps/mint/cli/mint.ts"), "key", "create", did, "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  } catch (e) {
    // Not signed in (Mint's CLI exits with 2): its line says what to do, and is all there is to say.
    if (e.status === 2) process.exit(1);
    throw new Error(`app:new: Mint didn't make a key for ${did} (above). Nothing was made here.`);
  }
  const key = JSON.parse(out).key;
  if (typeof key !== "string") throw new Error("app:new: Mint didn't answer the key it made.");
  return key;
}

/** apps/<name> in `repo`, from its apps/baseline, signed by a key Mint makes and holds. Answers what it made. */
function newApp({ repo, name, title, single = false, description = "" }) {
  if (!NAME.test(name ?? "")) throw new Error(`app:new: a name is 1 to 16 lowercase letters or digits, starting with a letter (notes, todo2), not ${JSON.stringify(name)}.`);
  title ??= name[0].toUpperCase() + name.slice(1);
  if (!TITLE.test(title)) throw new Error(`app:new: a title is up to 40 letters, digits, spaces or plain punctuation (& ' . , ! ? + : ( ) # @ / -), starting with a letter or digit (Notes, Kit Check, Café & Co), not ${JSON.stringify(title)}.`);
  const app = join(repo, "apps", name);
  const feed = join(repo, "workers/dashboard/public/apps", name);
  for (const taken of [app, feed]) if (existsSync(taken)) throw new Error(`app:new: ${taken} exists already.`);
  const did = newDid(name);
  const multikey = mintKey(repo, did);

  writeAppTemplate({ repo, app, name, title, single, description });

  mkdirSync(feed, { recursive: true });
  const vm = `${did}#mint`;
  const document = {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: did,
    verificationMethod: [{ id: vm, type: "Multikey", controller: did, publicKeyMultibase: multikey }],
    assertionMethod: [vm],
    service: [{ id: `${did}#updates`, type: "AltoUpdates", serviceEndpoint: `https://${NEW_HOST}${newFeedPath(name)}` }],
  };
  writeFileSync(join(feed, "did.json"), `${JSON.stringify(document, null, 2)}\n`);
  const own = join(repo, "workers/dashboard/own-apps.json");
  writeFileSync(own, `${JSON.stringify([...JSON.parse(readFileSync(own, "utf8")), name].sort(), null, 2)}\n`);
  return { app, did, multikey };
}

const args = process.argv.slice(2);
const s = args.indexOf("--single");
const single = s >= 0 && !!args.splice(s, 1);
const d = args.indexOf("--description");
const description = d >= 0 ? args.splice(d, 2)[1] ?? "" : undefined;
const [name, ...words] = args;
try {
  const made = newApp({ repo: resolve(import.meta.dirname, ".."), name, ...(words.length && { title: words.join(" ") }), single, ...(description !== undefined && { description }) });
  console.log(`${made.app}: ${made.did}, signed by the key Mint holds for it (${made.multikey}).
Next: pnpm install, then pnpm app:stub ${name} to see it. To release it, land it (alto-os.com then serves its DID document) and run pnpm app publish ${name} --first.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
