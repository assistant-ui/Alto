#!/usr/bin/env node
// pnpm app:new <name> [<Title>] [--single] [--description <text>]: a new appOS app, apps/<name>, as a copy of the baseline app (apps/baseline), which
// has every feature apps share and nothing else: auto updates from its own feed, a Statewire host for the page's live
// state, an MCP server for agents (which the appOS CLI reaches with `appos attach`), and appos-ui's look.
//
//   - Copies apps/baseline to apps/<name>, with Baseline and baseline, as whole words, renamed to <Title> and <name>,
//     and a dev port of its own. Its manifest's description is --description, or empty: the baseline's is about the
//     baseline, and the App Store shows it.
//   - Makes its signing key, ~/.config/appos/keys/appos-<name>.pem (or --key <file>), with `appos keygen`, and its
//     identity, workers/dashboard/public/apps/<name>/did.json: did:web:appos.assistant-ui.workers.dev:apps:<name>, which lists its feed.
//   - `--single`: an app that isn't about files (Mint): each person has its one home file, and opening the app goes
//     straight there. The copy drops the baseline's appos.extension, which makes an app file-based, opening on a
//     start page with New file.
//   - `pnpm app dev <name>` runs it and `pnpm app publish <name>` releases it (scripts/app.mjs). Its backend is a
//     workspace package already (pnpm-workspace.yaml: apps/*/backend).
//
// Everything else it uses is shared and stays shared: appos-client, appos-statewire, appos-ui, appos-cli, and the
// build and publish scripts (apps/static-app.vite.ts, scripts/app-publish.mjs). A change to those reaches the app on
// its next publish. <name> is 1 to 16 lowercase letters or digits, starting with a letter: the app's folder, its file
// extension, its DID's last part and its feed's folder.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const NAME = /^[a-z][a-z0-9]{0,15}$/;
const SKIP = new Set(["node_modules", "dist"]);

/** apps/<name> in `repo`, from its apps/baseline; its key at `key`. Answers what it made. */
function newApp({ repo, name, title, key, single = false, description = "" }) {
  if (!NAME.test(name ?? "")) throw new Error(`app:new: a name is 1 to 16 lowercase letters or digits, starting with a letter (notes, todo2), not ${JSON.stringify(name)}.`);
  title ??= name[0].toUpperCase() + name.slice(1);
  key ??= join(homedir(), `.config/appos/keys/appos-${name}.pem`);
  if (!/^[A-Z][A-Za-z0-9 ]{0,39}$/.test(title)) throw new Error(`app:new: a title is up to 40 letters, digits or spaces, starting with a capital (Notes, Todo List), not ${JSON.stringify(title)}.`);
  const app = join(repo, "apps", name);
  const feed = join(repo, "workers/dashboard/public/apps", name);
  for (const taken of [app, feed]) if (existsSync(taken)) throw new Error(`app:new: ${taken} exists already.`);
  if (existsSync(key)) throw new Error(`app:new: a key exists at ${key} already; pick another name, or another --key.`);

  cpSync(join(repo, "apps/baseline"), app, { recursive: true, filter: (src) => !SKIP.has(src.split("/").pop()) });
  // Not after a hyphen: a class name such as items-baseline is CSS, not the app.
  const rename = (text) => text.replace(/(?<!-)\bBaseline\b/g, title).replace(/(?<!-)\bbaseline\b/g, name);
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else writeFileSync(path, rename(readFileSync(path, "utf8")));
    }
  };
  walk(app);
  const manifestFile = join(app, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  manifest.description = description;
  if (single) delete manifest.appos.extension;
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  // A dev port of its own: the highest free one below the baseline's.
  const config = join(app, "vite.config.ts");
  const taken = new Set(readdirSync(join(repo, "apps")).flatMap((dir) => {
    try {
      return [...readFileSync(join(repo, "apps", dir, "vite.config.ts"), "utf8").matchAll(/\b(10\d{3})\b/g)].map((m) => Number(m[1]));
    } catch {
      return [];
    }
  }));
  const base = Number(/staticApp\([^)]*?(\d{5})/.exec(readFileSync(config, "utf8"))?.[1]);
  let port = base - 1;
  while (taken.has(port)) port--;
  writeFileSync(config, readFileSync(config, "utf8").replace(String(base), String(port)));

  const did = `did:web:appos.assistant-ui.workers.dev:apps:${name}`;
  mkdirSync(resolve(key, ".."), { recursive: true });
  const made = execFileSync(process.execPath, [join(import.meta.dirname, "appos.mjs"), "keygen", key, "--did", did], { encoding: "utf8" });
  const multikey = /^Multikey:\s+(\S+)$/m.exec(made)?.[1];
  if (!multikey) throw new Error("app:new: appos keygen didn't print the key's Multikey.");
  mkdirSync(feed, { recursive: true });
  const vm = `${did}#appos`;
  const document = {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: did,
    verificationMethod: [{ id: vm, type: "Multikey", controller: did, publicKeyMultibase: multikey }],
    assertionMethod: [vm],
    service: [{ id: `${did}#updates`, type: "AppOSUpdates", serviceEndpoint: `https://appos.assistant-ui.workers.dev/apps/${name}/updates.json` }],
  };
  writeFileSync(join(feed, "did.json"), `${JSON.stringify(document, null, 2)}\n`);
  return { app, did, key };
}

const args = process.argv.slice(2);
const at = args.indexOf("--key");
const key = at >= 0 ? resolve(args.splice(at, 2)[1] ?? "") : undefined;
const s = args.indexOf("--single");
const single = s >= 0 && !!args.splice(s, 1);
const d = args.indexOf("--description");
const description = d >= 0 ? args.splice(d, 2)[1] ?? "" : undefined;
const [name, ...words] = args;
try {
  const made = newApp({ repo: resolve(import.meta.dirname, ".."), name, ...(words.length && { title: words.join(" ") }), ...(key && { key }), single, ...(description !== undefined && { description }) });
  console.log(`${made.app}: ${made.did}, signed with ${made.key}.
Next: pnpm install, then pnpm app dev ${name} to see it (or pnpm app:stub ${name}), and pnpm app publish ${name} to release it.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
