import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { parseDid } from "../../app-bundle/src/swbn/identity.ts";
import { MINT_HOST, MintRefused, signSecretsWithMint } from "./mint-client.ts";
import { SignedOut, loginCommand } from "../src/auth.ts";
import { causeMessage } from "../src/printable.ts";
import { shellWord } from "../src/shell.ts";
import { DEFAULT_SITE, OLD_SITE, signedInSite } from "../src/site.ts";
import { die, misuse, pathArg, serverLine } from "./arguments.mjs";
import { findBuilt, pack } from "./build-output.mjs";
import { readKey, resolveDid } from "./keys.mjs";
import { declaredDid, wbnManifest } from "./releases.mjs";

// --- Server secrets

/**
 * The server env of a Next.js app's .env files (all but NEXT_PUBLIC_*), read with the app's own @next/env, the loader
 * `next build` reads them with: the same files, lines and values (the shell's value for a name they hold wins, as in
 * Next). `file`: only that file.
 */
function serverEnv(dir, file) {
  let nextEnv;
  try {
    const require = createRequire(join(dir, "package.json"));
    nextEnv = createRequire(require.resolve("next/package.json"))("@next/env");
  } catch {
    // Not a Next app: its .env file (or `file`), read as dotenv lines.
    return dotenv(file ?? join(dir, ".env"));
  }
  // @next/env parses nothing in a process whose env a Next already loaded.
  delete process.env.__NEXT_PROCESSED_ENV;
  let files;
  if (file) {
    if (!existsSync(file)) die(`No such file: ${file}`);
    files = [{ path: file, contents: readFileSync(file, "utf8"), env: {} }];
    nextEnv.processEnv(files, dir, console, true);
  } else files = nextEnv.loadEnvConfig(dir, false).loadedEnvFiles;
  // Highest priority first, as Next applies them.
  const values = {};
  for (const { env } of files) {
    for (const [k, v] of Object.entries(env)) if (!k.startsWith("NEXT_PUBLIC_") && !(k in values)) values[k] = v;
  }
  return values;
}

/**
 * A .env file's values, for an app without Next.js: NAME=value lines, `export ` before the name allowed, a value in
 * single or double quotes as written (double quotes read \n as a newline), # comments and blank lines skipped.
 */
function dotenv(file) {
  if (!existsSync(file)) die(`No such file: ${file}. alto secrets reads the app's .env, or the file --env names.`);
  const values = {};
  for (const [i, raw] of readFileSync(file, "utf8").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(?:\s+#.*|\s*(.*))$/.exec(line);
    if (!m) die(`${file}:${i + 1}: not NAME=value.`);
    let value = m[2] ?? "";
    // A # after a closing quote starts a comment; one inside the quotes is the value's own.
    value = value.replace(/^("(?:\\.|[^"\\])*"|'[^']*')\s*#.*$/, "$1");
    if (/^"(.*)"$/.test(value)) value = value.slice(1, -1).replace(/\\n/g, "\n");
    else if (/^'(.*)'$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    if (!m[1].startsWith("NEXT_PUBLIC_")) values[m[1]] = value;
  }
  return values;
}

/**
 * Uploads the app server's env as JSON and a payload naming its SHA-256 signed with the app's key.
 * Uses --key or the key Mint holds for the app (it sees the digest, never a value), signed in as for `pnpm app
 * publish` (alto login, or MINT_TOKEN). That Mint is --mint's, else the cloud's own when they go to the Alto cloud;
 * for any other host (a personal one) name it. The cloud replaces what it had and answers which names that removed.
 * An env with no secret in it (a wrong file, only NEXT_PUBLIC_* names) is refused: --clear empties the set.
 */
export async function secrets(target, opts) {
  const dir = pathArg(target);
  if (opts.clear && opts.env) misuse("--clear sends no secret, so it takes no --env.", "secrets");
  const values = opts.clear ? {} : serverEnv(dir, opts.env && resolve(dir, opts.env));
  const key = opts.key && readKey(pathArg(opts.key));
  if (key && opts.mint) die("alto secrets signs with --key or through --mint, not both.");
  // The secrets are for the app's DID, its manifest's: never the key's by default when there is no build to read it from.
  const built = findBuilt(dir);
  if (!built && !(opts.did)) die(`alto secrets found no build of ${dir} to read the app's DID from its manifest: build it (alto pack ${shellWord(target)}), or name the DID with --did.`);
  const declared = built ? declaredDid(wbnManifest(pack(built, true).bytes)) : undefined;
  if (!key && opts.did && declared && opts.did !== declared) die(`The manifest's alto.did is ${declared} but --did is ${opts.did}.`);
  const did = key ? resolveDid(opts.did, key, declared) : (opts.did ?? declared);
  if (!key && !parseDid(did)) die(`"${did}" is not a supported DID.`);
  const cloud = (opts.cloud ?? signedInSite()).replace(/\/+$/, "");
  const names = Object.keys(values);
  if (!names.length && !opts.clear) {
    die(`No secret to send for ${did}: ${opts.env ?? "the app's .env"} names none (NEXT_PUBLIC_* ones are public, so they are never sent). Each upload replaces the whole set, so this would remove every secret the app has at ${cloud}. Nothing was changed. To remove them all, pass --clear.`);
  }
  const mint = key ? undefined : mintFor(opts.mint, cloud);
  const b64 = (b) => Buffer.from(b).toString("base64url");
  const text = Buffer.from(JSON.stringify(values));
  const payload = Buffer.from(JSON.stringify({ type: "appos-secrets", did, iat: Date.now(), sha256: crypto.createHash("sha256").update(text).digest("hex") }));
  const sig = key
    ? b64(key.asymmetricKeyType === "ec" ? crypto.sign("sha384", payload, { key, dsaEncoding: "ieee-p1363" }) : crypto.sign(null, payload, key))
    : await mintSecretsSig(payload, mint);
  const res = await fetch(`${cloud}/api/cloud/secrets/${encodeURIComponent(did)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: b64(payload), sig, values: b64(text) }),
  }).catch((e) => die(`Could not reach ${cloud}: ${causeMessage(e.cause, e.message)}`));
  const answer = (await res.json().catch(() => null)) ?? {};
  if (!res.ok) die(`The cloud refused the secrets: ${res.status} ${answer.message ?? answer.error ?? ""}`);
  serverLine(`${did}: ${names.length ? names.join(", ") : "no secrets"} set (revision ${answer.rev}).`);
  if (!Array.isArray(answer.removed)) console.log(`${cloud} doesn't say which secrets this removed: any it had that isn't set above is gone.`);
  else if (answer.removed.length) serverLine(`Removed: ${answer.removed.join(", ")}.`);
}

/** The Alto cloud's two addresses. */
const ALTO_CLOUD = [DEFAULT_SITE, OLD_SITE];

/**
 * The Mint that signs: --mint (https, or http on this machine), else the Alto cloud's own when the secrets go there.
 * Never one inferred from another host: the sign-in goes to it.
 */
function mintFor(flag, cloud) {
  if (flag) {
    const u = URL.parse(flag);
    if (!u || !(u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))) die(`--mint is an https origin, not ${flag}.`);
    return u.origin;
  }
  const origin = URL.parse(cloud)?.origin;
  if (ALTO_CLOUD.includes(origin)) {
    // MINT_TOKEN goes to MINT_HOST alone (mintHeaders), the same Mint at either address.
    const token = process.env.MINT_TOKEN && URL.parse(MINT_HOST)?.origin;
    return ALTO_CLOUD.includes(token) ? token : origin;
  }
  die(`alto secrets without --key: name the Mint that holds the app's key with --mint <origin> (the Alto cloud's is ${DEFAULT_SITE}).`);
}

/** The secrets' signature from the Mint at `mint`, with the key it holds for the app (signSecretsWithMint). */
async function mintSecretsSig(payload, mint) {
  try {
    return await signSecretsWithMint(payload, mint);
  } catch (e) {
    if (e instanceof SignedOut) die(`alto secrets without --key signs through Mint at ${mint}: sign in there first (${loginCommand(mint)}), or pass --key.`);
    if (e instanceof MintRefused && e.code === "not-held") die(`${e.message} Pass --key <keyfile> to sign with your own.`);
    die(`Mint at ${mint} didn't sign the secrets: ${e.message}`);
  }
}
