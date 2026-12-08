#!/usr/bin/env node
// pnpm app:new <name> [<Title>]: a new appOS app, apps/<name>, as a copy of the baseline app (apps/baseline), which
// has every feature apps share and nothing else: auto updates from its own feed, a Statewire host for the page's live
// state, an MCP server for agents (which the appOS CLI reaches with `appos attach`), and appos-ui's look.
//
//   - Copies apps/baseline to apps/<name>, with Baseline and baseline, as whole words, renamed to <Title> and <name>,
//     and a dev port of its own. The baseline's atproto spaces pilot stays behind: backend/src/space.ts, its lexicons,
//     appos.atproto in its manifest and every line marked "pilot:spaces".
//   - Makes its signing key, ~/.config/appos/keys/appos-<name>.pem (or --key <file>), with `appos keygen`, and its
//     identity, public/apps/<name>/did.json: did:web:appos.assistant-ui.workers.dev:apps:<name>, which lists its feed.
//   - Adds `pnpm <name>:dev` and `pnpm <name>:publish` to package.json. Its backend is a workspace package already
//     (pnpm-workspace.yaml: apps/*/backend).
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
const SKIP = new Set(["node_modules", "dist", "space.ts", "lexicons"]);
/** A line of the baseline's that only its spaces pilot needs (backend/src/space.ts): a new app is made without it. */
const PILOT_LINE = /^.*pilot:spaces.*\n/gm;

/** apps/<name> in `repo`, from its apps/baseline; its key at `key`. Answers what it made. */
export function newApp({ repo, name, title = name[0].toUpperCase() + name.slice(1), key = join(homedir(), `.config/appos/keys/appos-${name}.pem`) }) {
  if (!NAME.test(name ?? "")) throw new Error(`app:new: a name is 1 to 16 lowercase letters or digits, starting with a letter (notes, todo2), not ${JSON.stringify(name)}.`);
  if (!/^[A-Z][A-Za-z0-9 ]{0,39}$/.test(title)) throw new Error(`app:new: a title is up to 40 letters, digits or spaces, starting with a capital (Notes, Todo List), not ${JSON.stringify(title)}.`);
  const app = join(repo, "apps", name);
  const feed = join(repo, "public/apps", name);
  for (const taken of [app, feed]) if (existsSync(taken)) throw new Error(`app:new: ${taken} exists already.`);
  if (existsSync(key)) throw new Error(`app:new: a key exists at ${key} already; pick another name, or another --key.`);
  const scripts = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts ?? {};
  for (const s of [`${name}:dev`, `${name}:publish`]) if (scripts[s]) throw new Error(`app:new: package.json has a ${s} script already.`);

  cpSync(join(repo, "apps/baseline"), app, { recursive: true, filter: (src) => !SKIP.has(src.split("/").pop()) && !src.split("/").pop().startsWith(".aui-build-") });
  // Not after a hyphen: a class name such as items-baseline is CSS, not the app.
  const rename = (text) => text.replace(/(?<!-)\bBaseline\b/g, title).replace(/(?<!-)\bbaseline\b/g, name);
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else writeFileSync(path, rename(readFileSync(path, "utf8").replace(PILOT_LINE, "")));
    }
  };
  walk(app);
  const manifestFile = join(app, "manifest.json");
  writeFileSync(manifestFile, readFileSync(manifestFile, "utf8").replace(/^\s*"atproto": .*\n/m, ""));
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

  const pkgFile = join(repo, "package.json");
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
  const entries = Object.entries(pkg.scripts);
  const after = entries.findIndex(([s]) => s === "baseline:dev") + 1 || entries.length;
  entries.splice(after, 0, [`${name}:dev`, `vite -c apps/${name}/vite.config.ts`], [`${name}:publish`, `node scripts/app-publish.mjs ${name}`]);
  pkg.scripts = Object.fromEntries(entries);
  writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
  return { app, did, key };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--key");
  const key = at >= 0 ? resolve(args.splice(at, 2)[1] ?? "") : undefined;
  const [name, ...words] = args;
  try {
    const made = newApp({ repo: resolve(import.meta.dirname, ".."), name, ...(words.length && { title: words.join(" ") }), ...(key && { key }) });
    console.log(`${made.app}: ${made.did}, signed with ${made.key}.
Next: pnpm install, then pnpm ${name}:dev to see it (or pnpm app:stub ${name}), and pnpm ${name}:publish to release it.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
