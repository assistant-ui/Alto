// node --test workers/dashboard/src/lib/fork.test.ts
// Fork (fork-bundle.ts): the same build under a new key is another app. Its manifest names nobody else's DID or feed,
// its heritage is credit only, and nothing kept under the original's DID (origin, DBAT, sealing key, vault) is its.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BundleBuilder } from "wbn";
import { forkWbn } from "./fork-bundle.ts";
import { packFiles } from "./pack.ts";
import { didKeyFor, labelForId, labelInChain, chainOf, provesOrigin } from "./swbn/identity.ts";
import { signBundle, webCryptoSigner } from "./swbn/integrity.ts";
import { heritageLine, parseHeritage, readManifest } from "./swbn/manifest.ts";
import { readWbn } from "./swbn/wbn.ts";
import { verifyBundle } from "./swbn/verify.ts";
import { appSealKey } from "../../../cloud/seal-key.ts";
import { Vault } from "../../../../apps/shared/google/vault.ts";

const ORIGINAL = "did:web:example.com:apps:mail";
const SANDBOX = "https://{key}.apps.example.test";

function mail(): Uint8Array {
  const manifest = {
    name: "Mail",
    version: "2.3.1",
    start_url: "/",
    appos: { did: ORIGINAL, build: 42, update: "https://example.com/mail/updates.json", channels: { beta: "https://example.com/mail/beta.json" }, network: ["gmail.googleapis.com"] },
  };
  return packFiles([
    { path: "/index.html", body: `<!doctype html><link rel="manifest" href="/manifest.webmanifest"><script type="module" src="/main.js"></script>` },
    { path: "/manifest.webmanifest", body: JSON.stringify(manifest) },
    { path: "/main.js", body: "console.log('mail')" },
  ]);
}

/** Signs `wbn` with a new key, as the shell does for a fork: its did:key and the signed bundle. */
async function signAsNewKey(wbn: Uint8Array) {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const did = didKeyFor(raw);
  return { did, swbn: await signBundle(wbn, did, [webCryptoSigner(pair.privateKey, raw)]) };
}

test("a fork's manifest drops the publisher's DID and feeds and names where it came from", () => {
  const original = mail();
  const fork = forkWbn(original, { did: ORIGINAL, name: "Mail", version: "2.3.1", build: 42 }, new Date("2026-12-14T10:00:00Z"))!;
  const m = readManifest(fork);
  assert.equal(m.did, undefined);
  assert.equal(m.update, undefined);
  assert.equal(m.channels, undefined);
  assert.deepEqual(m.heritage, [{ did: ORIGINAL, name: "Mail", version: "2.3.1", build: 42, forked: "2026-12-14" }]);
  // What the app is stays: its build, what it may reach, its code.
  assert.equal(m.build, 42);
  assert.deepEqual(m.network, ["gmail.googleapis.com"]);
  const file = (wbn: Uint8Array, path: string) => new TextDecoder().decode(readWbn(wbn).byPath.get(path)!.body);
  assert.equal(file(fork, "/main.js"), file(original, "/main.js"));
  assert.equal(file(fork, "/index.html"), file(original, "/index.html"));
});

test("a fork of a fork appends, oldest first", async () => {
  const first = forkWbn(mail(), { did: ORIGINAL, name: "Mail", build: 42 }, new Date("2026-12-14T10:00:00Z"))!;
  const { did } = await signAsNewKey(first);
  const second = forkWbn(first, { did, name: "Mail", build: 43 }, new Date("2026-12-20T10:00:00Z"))!;
  assert.deepEqual(readManifest(second).heritage?.map((h) => [h.did, h.forked]), [[ORIGINAL, "2026-12-14"], [did, "2026-12-20"]]);
});

test("a bundle appOS's packer didn't write can't be forked", () => {
  // Another packer's layout (no "/" alias of index.html): rewriting it would change more than the manifest.
  const builder = new BundleBuilder("b2");
  builder.addExchange("/index.html", 200, { "content-type": "text/html" }, `<link rel="manifest" href="/m.json">`);
  builder.addExchange("/m.json", 200, { "content-type": "application/json" }, JSON.stringify({ name: "Other", appos: { did: ORIGINAL } }));
  builder.setPrimaryURL("/index.html");
  assert.equal(forkWbn(builder.createBundle(), { did: ORIGINAL }), undefined);
});

test("heritage gives no trust: the fork is its signing key's app, whatever its heritage names", async () => {
  const { did, swbn } = await signAsNewKey(forkWbn(mail(), { did: ORIGINAL, name: "Mail", build: 42 })!);
  // No publisher is asked: a fetch of any DID document would throw here.
  const verified = await verifyBundle(swbn, { fetcher: async () => { throw new Error("heritage must not be looked up"); } });
  assert.equal(verified.identity.id, did);
  assert.equal(verified.identity.method, "key");
  assert.notEqual(verified.identity.id, ORIGINAL);
  // Anyone can write any heritage, so its line never carries the check mark a verified publisher gets.
  const line = heritageLine(verified.manifest.heritage)!;
  assert.equal(line, "Forked from Mail by example.com");
  assert.ok(!line.includes("✓"));
  // Signed as the original instead, the same bytes are refused: the manifest no longer says it is that app, and the
  // key isn't the publisher's.
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const forged = await signBundle(forkWbn(mail(), { did: ORIGINAL })!, ORIGINAL, [webCryptoSigner(pair.privateKey, raw)]);
  await assert.rejects(verifyBundle(forged, { fetcher: async () => new Response("{}", { status: 404 }) }));
});

test("malformed heritage is dropped, entry by entry", () => {
  assert.equal(parseHeritage("did:web:example.com"), undefined);
  assert.equal(parseHeritage([{ name: "no did" }, 7, null]), undefined);
  assert.deepEqual(parseHeritage([{ did: ORIGINAL, build: -1, forked: "yesterday", name: 5 }]), [{ did: ORIGINAL }]);
});

test("a fork can't reach the original's origin storage or its DBAT tokens", async () => {
  const { did } = await signAsNewKey(forkWbn(mail(), { did: ORIGINAL })!);
  // Another origin: browser storage is per origin.
  assert.notEqual(await labelForId(did), await labelForId(ORIGINAL));
  // Hosts hand a token for (DID, chain) only to the origin that proves it (workers/dashboard/dbat.ts): the fork's
  // origin proves the fork's DID, never the original's.
  const chain = await chainOf("https://appos.example.test", "copy-key");
  const forkOrigin = SANDBOX.replace("{key}", await labelInChain(did, chain));
  assert.equal(await provesOrigin(forkOrigin, { did, chain }, [SANDBOX]), true);
  assert.equal(await provesOrigin(forkOrigin, { did: ORIGINAL, chain }, [SANDBOX]), false);
});

test("a fork can't open what the original sealed in its vault", async () => {
  const master = crypto.getRandomValues(new Uint8Array(32));
  const owner = "user_1";
  const { did } = await signAsNewKey(forkWbn(mail(), { did: ORIGINAL })!);
  const hostFor = (app: string) => ({ sealKey: () => appSealKey(master, app, owner) });
  assert.notEqual(await appSealKey(master, did, owner), await appSealKey(master, ORIGINAL, owner));
  const FILE = "Mail:home:u1";
  const SALT = "appos-mail-vault-v1";
  const sealed = await (await Vault.forApp(undefined, hostFor(ORIGINAL), FILE, SALT))!.seal("google:tokens", "refresh-token");
  assert.equal(await (await Vault.forApp(undefined, hostFor(ORIGINAL), FILE, SALT))!.open("google:tokens", sealed), "refresh-token");
  // The same bytes, copied into a file of the fork: nothing opens them.
  assert.equal(await (await Vault.forApp(undefined, hostFor(did), FILE, SALT))!.open("google:tokens", sealed), undefined);
});
